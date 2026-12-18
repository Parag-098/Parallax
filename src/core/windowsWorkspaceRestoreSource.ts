// Loaded only by the Windows workspace restore controller.
export const windowsWorkspaceRestoreSource = String.raw`
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

public sealed class ParallaxWorkspaceRestore : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct UnicodeString { public ushort Length, MaximumLength; public IntPtr Buffer; }
    [StructLayout(LayoutKind.Sequential)] struct ObjectAttributes { public int Length; public IntPtr RootDirectory, ObjectName; public uint Attributes; public IntPtr SecurityDescriptor, SecurityQualityOfService; }
    [StructLayout(LayoutKind.Sequential)] struct FileInfo { public uint Attributes, CreationLow,CreationHigh,AccessLow,AccessHigh,WriteLow,WriteHigh,Volume,SizeHigh,SizeLow,Links,IndexHigh,IndexLow; }
    [StructLayout(LayoutKind.Sequential)] struct RenameInfo { public byte Replace; public IntPtr Root; public uint Length; public char Name; }
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafeFileHandle CreateFileW(string path,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetFileInformationByHandle(SafeFileHandle handle,out FileInfo info);
    [DllImport("ntdll.dll")] static extern int NtCreateFile(out SafeFileHandle handle,uint access,ref ObjectAttributes attributes,IntPtr io,IntPtr allocation,uint fileAttributes,uint share,uint disposition,uint options,IntPtr ea,uint eaLength);
    [DllImport("ntdll.dll")] static extern int NtSetInformationFile(SafeFileHandle handle,IntPtr io,IntPtr info,uint length,int infoClass);
    [DllImport("ntdll.dll")] static extern int NtQueryDirectoryFile(SafeFileHandle handle,IntPtr ev,IntPtr apc,IntPtr context,IntPtr io,IntPtr buffer,uint length,int infoClass,bool single,IntPtr name,bool restart);
    [DllImport("ntdll.dll")] static extern uint RtlNtStatusToDosError(int status);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(SafeFileHandle handle,uint milliseconds);
    const uint Read=0x80000000, Write=0x40000000, Delete=0x10000, Sync=0x100000, Attributes=0x80;
    const uint Directory=1, NonDirectory=0x40, OpenReparse=0x200000, Synchronous=0x20;
    const int MaxBytes=10*1024*1024;
    readonly List<SafeFileHandle> dirs=new List<SafeFileHandle>();
    bool missingParent;
    SafeFileHandle Parent { get {return dirs[dirs.Count-1];} }
    static ulong Complete(int status,SafeFileHandle h,IntPtr io) {
        if(status==0x103) {
            if(h==null||h.IsInvalid||WaitForSingleObject(h,30000)!=0)Environment.Exit(125);
            status=unchecked((int)Marshal.ReadIntPtr(io).ToInt64());
        }
        if(status<0)throw new Win32Exception((int)RtlNtStatusToDosError(status));
        return unchecked((ulong)Marshal.ReadIntPtr(io,IntPtr.Size).ToInt64());
    }
    static FileInfo Info(SafeFileHandle h) {
        FileInfo info;if(!GetFileInformationByHandle(h,out info))throw new Win32Exception(Marshal.GetLastWin32Error());return info;
    }
    static void Name(string name) {
        if(String.IsNullOrEmpty(name)||name.Length>255||name=="."||name==".."||name.EndsWith(".")||name.EndsWith(" ")||
           Regex.IsMatch(name,@"[\x00-\x1f\\/:*?""<>|]")||
           Regex.IsMatch(name,@"\A(CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(\.|\z)",RegexOptions.IgnoreCase))
            throw new InvalidDataException("Invalid workspace component");
    }
    static SafeFileHandle Relative(SafeFileHandle root,string name,uint access,uint share,uint disposition,bool directory) {
        Name(name);
        IntPtr chars=Marshal.StringToHGlobalUni(name),u=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(UnicodeString))),io=Marshal.AllocHGlobal(IntPtr.Size*2);
        try {
            UnicodeString text=new UnicodeString();text.Length=(ushort)(name.Length*2);text.MaximumLength=(ushort)(text.Length+2);text.Buffer=chars;Marshal.StructureToPtr(text,u,false);
            ObjectAttributes oa=new ObjectAttributes();oa.Length=Marshal.SizeOf(typeof(ObjectAttributes));oa.RootDirectory=root.DangerousGetHandle();oa.ObjectName=u;oa.Attributes=0x40|0x1000;
            for(int i=0;i<IntPtr.Size*2;i++)Marshal.WriteByte(io,i,0);
            SafeFileHandle h;int status=NtCreateFile(out h,access|Sync,ref oa,io,IntPtr.Zero,directory?0x10u:0x80u,share,disposition,
                (directory?Directory:NonDirectory|OpenReparse)|Synchronous,IntPtr.Zero,0);
            try {
                ulong action=Complete(status,h,io);
                if(h==null||h.IsInvalid||action!=(disposition==2?2u:1u))throw new InvalidDataException("Unexpected native open");
                FileInfo info=Info(h);
                if((info.Attributes&0x400)!=0||((info.Attributes&0x10)!=0)!=directory||(!directory&&info.Links!=1))
                    throw new InvalidDataException("Reparse, hardlink or unsupported entry");
                return h;
            } catch {if(h!=null)h.Dispose();throw;}
        } finally {Marshal.FreeHGlobal(io);Marshal.FreeHGlobal(u);Marshal.FreeHGlobal(chars);}
    }
    static bool Missing(Win32Exception ex) {return ex.NativeErrorCode==2||ex.NativeErrorCode==3;}
    static void Rename(SafeFileHandle file,SafeFileHandle parent,string name) {
        Name(name);byte[] text=Encoding.Unicode.GetBytes(name);
        int off=(int)Marshal.OffsetOf(typeof(RenameInfo),"Name"),root=(int)Marshal.OffsetOf(typeof(RenameInfo),"Root"),len=(int)Marshal.OffsetOf(typeof(RenameInfo),"Length");
        // Windows requires at least sizeof(FILE_RENAME_INFORMATION), even
        // when the UTF-16 destination name contains only one character.
        int size=Math.Max(Marshal.SizeOf(typeof(RenameInfo)),off+text.Length);
        IntPtr buffer=Marshal.AllocHGlobal(size),io=Marshal.AllocHGlobal(IntPtr.Size*2);
        try {
            for(int i=0;i<size;i++)Marshal.WriteByte(buffer,i,0);
            Marshal.WriteIntPtr(buffer,root,parent.DangerousGetHandle());Marshal.WriteInt32(buffer,len,text.Length);Marshal.Copy(text,0,IntPtr.Add(buffer,off),text.Length);
            for(int i=0;i<IntPtr.Size*2;i++)Marshal.WriteByte(io,i,0);
            Complete(NtSetInformationFile(file,io,buffer,(uint)size,10),file,io);
        } finally {Marshal.FreeHGlobal(io);Marshal.FreeHGlobal(buffer);}
    }
    static void DeleteHandle(SafeFileHandle file) {
        IntPtr data=Marshal.AllocHGlobal(1),io=Marshal.AllocHGlobal(IntPtr.Size*2);
        try {for(int i=0;i<IntPtr.Size*2;i++)Marshal.WriteByte(io,i,0);Marshal.WriteByte(data,1);Complete(NtSetInformationFile(file,io,data,1,13),file,io);}
        finally {Marshal.FreeHGlobal(io);Marshal.FreeHGlobal(data);}
    }
    // NTFS may retain a delete-pending child while another reader closes its
    // handle. Retry only the already-pinned directory's deletion, never the write.
    static void DeleteEmptyDirectory(SafeFileHandle directory) {
        for(int attempt=0;;attempt++) {
            try {DeleteHandle(directory);return;}
            catch(Win32Exception ex) {
                if((ex.NativeErrorCode!=145&&ex.NativeErrorCode!=32)||attempt>=20)throw;
                System.Threading.Thread.Sleep(50);
            }
        }
    }
    static byte[] Bytes(SafeFileHandle file) {
        FileInfo before=Info(file);ulong length=((ulong)before.SizeHigh<<32)|before.SizeLow;
        if(length>MaxBytes)throw new InvalidDataException("Workspace file exceeds its size limit");
        if(before.Links!=1||(before.Attributes&(0x400|0x10))!=0)throw new InvalidDataException("Unsupported workspace file");
        byte[] bytes=new byte[(int)length];
        using(var borrowed=new SafeFileHandle(file.DangerousGetHandle(),false))using(var stream=new FileStream(borrowed,FileAccess.Read)) {
            stream.Position=0;
            int offset=0;while(offset<bytes.Length){int n=stream.Read(bytes,offset,bytes.Length-offset);if(n==0)throw new IOException("File changed");offset+=n;}
            if(stream.ReadByte()!=-1)throw new IOException("File changed");
        }
        FileInfo after=Info(file);
        if(after.Links!=1||before.SizeHigh!=after.SizeHigh||before.SizeLow!=after.SizeLow||before.WriteHigh!=after.WriteHigh||before.WriteLow!=after.WriteLow)
            throw new IOException("File changed");
        return bytes;
    }
    static string Hash(byte[] bytes) {using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();}
    static int BackupEntries(SafeFileHandle directory) {
        const int capacity=65536;IntPtr data=Marshal.AllocHGlobal(capacity),io=Marshal.AllocHGlobal(IntPtr.Size*2);
        try {
            bool restart=true;int entries=0;
            while(true) {
                for(int i=0;i<IntPtr.Size*2;i++)Marshal.WriteByte(io,i,0);
                int status=NtQueryDirectoryFile(directory,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,io,data,capacity,12,false,IntPtr.Zero,restart);
                if(unchecked((uint)status)==0x80000006u)break; // STATUS_NO_MORE_FILES
                ulong used=Complete(status,directory,io);restart=false;
                if(used<12||used>capacity)throw new InvalidDataException("Invalid backup directory");
                int offset=0;
                while(true) {
                    if(offset+12>(int)used)throw new InvalidDataException("Invalid backup directory entry");
                    int next=Marshal.ReadInt32(data,offset),length=Marshal.ReadInt32(data,offset+8);
                    if(length<0||(length&1)!=0||offset+12+length>(int)used)throw new InvalidDataException("Invalid backup directory name");
                    string name=Marshal.PtrToStringUni(IntPtr.Add(data,offset+12),length/2);
                    if(name!="."&&name!="..") {
                        int bit=name=="file"?1:name=="new"?2:0;
                        if(bit==0||(entries&bit)!=0)throw new InvalidDataException("Unexpected backup directory contents");entries|=bit;
                    }
                    if(next==0)break;if(next<12||offset+next<=offset)throw new InvalidDataException("Invalid backup directory offset");offset+=next;
                }
            }
            return entries;
        } finally {Marshal.FreeHGlobal(io);Marshal.FreeHGlobal(data);}
    }
    static void Verify(SafeFileHandle file,string expected) {
        if(!Regex.IsMatch(expected,@"\A[a-f0-9]{64}\z")||Hash(Bytes(file))!=expected)throw new InvalidDataException("Workspace file changed");
    }
    SafeFileHandle OpenFile(string name,bool writable) {
        return Relative(Parent,name,Read|(writable?Delete:0u),1,1,false);
    }
    public ParallaxWorkspaceRestore(string root,string dev,string ino,string relative,bool createParents) {
        string full=Path.GetFullPath(root),volume=Path.GetPathRoot(full);
        DriveInfo drive=new DriveInfo(volume);
        if(!String.Equals(full,root,StringComparison.OrdinalIgnoreCase)||!Regex.IsMatch(volume,@"\A[A-Za-z]:\\\z")||
           drive.DriveType!=DriveType.Fixed||!String.Equals(drive.DriveFormat,"NTFS",StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Local fixed NTFS workspace required");
        string[] parts=relative.Split('/');if(parts.Length>256)throw new InvalidDataException("Path too deep");foreach(string part in parts)Name(part);
        try {
            SafeFileHandle first=CreateFileW(volume,Attributes|Sync,3,IntPtr.Zero,3,0x02200000,IntPtr.Zero);
            if(first.IsInvalid)throw new Win32Exception(Marshal.GetLastWin32Error());dirs.Add(first);
            if((Info(first).Attributes&0x410)!=0x10)throw new InvalidDataException("Unsafe volume");
            foreach(string part in full.Substring(volume.Length).Split(new char[]{'\\'},StringSplitOptions.RemoveEmptyEntries))
                dirs.Add(Relative(Parent,part,Attributes,3,1,true));
            FileInfo info=Info(Parent);ulong index=((ulong)info.IndexHigh<<32)|info.IndexLow;
            if(info.Volume.ToString()!=dev||index.ToString()!=ino)throw new InvalidDataException("Workspace root changed");
            for(int i=0;i<parts.Length-1;i++) {
                SafeFileHandle child;
                try {child=Relative(Parent,parts[i],Attributes,3,1,true);}
                catch(Win32Exception ex) {
                    if(!Missing(ex))throw;
                    if(!createParents){missingParent=true;return;}
                    try {child=Relative(Parent,parts[i],Attributes,3,2,true);}
                    catch(Win32Exception collision) {
                        if(collision.NativeErrorCode!=80&&collision.NativeErrorCode!=183)throw;
                        child=Relative(Parent,parts[i],Attributes,3,1,true);
                    }
                }
                dirs.Add(child);
            }
        } catch {Dispose();throw;}
    }
    public byte[] ReadFile(string name) {
        if(missingParent)return null;
        SafeFileHandle h;try {h=OpenFile(name,false);}catch(Win32Exception ex){if(Missing(ex))return null;throw;}
        using(h)return Bytes(h);
    }
    public void Remove(string name,string expected) {
        if(missingParent)return;
        SafeFileHandle h;try{h=OpenFile(name,true);}catch(Win32Exception ex){if(Missing(ex))return;throw;}
        using(h){Verify(h,expected);DeleteHandle(h);}
    }
    public void RemoveBackup(string stage,string[] allowed) {
        if(missingParent)return;
        Name(stage);SafeFileHandle backup;
        try {backup=Relative(Parent,stage+".original",Delete|Attributes|1,3,1,true);}
        catch(Win32Exception ex){if(Missing(ex))return;throw;}
        using(backup) {
            int entries=BackupEntries(backup);
            // The directory itself is pinned and deletion only succeeds if it is
            // still empty. No child is removed without a matching hash.
            if(entries==0){DeleteHandle(backup);return;}
            SafeFileHandle original=null,staged=null;
            try {
                if((entries&1)!=0) {original=Relative(backup,"file",Read|Delete,1,1,false);CheckAllowed(Bytes(original),allowed);}
                if((entries&2)!=0) {staged=Relative(backup,"new",Read|Delete,1,1,false);CheckAllowed(Bytes(staged),allowed);}
                if(original!=null){DeleteHandle(original);original.Dispose();original=null;}
                if(staged!=null){DeleteHandle(staged);staged.Dispose();staged=null;}
                DeleteHandle(backup);
            } finally {if(original!=null)original.Dispose();if(staged!=null)staged.Dispose();}
        }
    }
    static void CheckAllowed(byte[] bytes,string[] allowed) {
        string actual=Hash(bytes);
        foreach(string hash in allowed)if(Regex.IsMatch(hash,@"\A[a-f0-9]{64}\z")&&actual==hash)return;
        throw new InvalidDataException("Backup changed");
    }
    static string ReadBackupEntry(SafeFileHandle backup,string name) {
        using(SafeFileHandle file=Relative(backup,name,Read,1,1,false))return Convert.ToBase64String(Bytes(file));
    }
    public string InspectBackup(string stage) {
        if(missingParent)return "~";
        SafeFileHandle backup;try {backup=Relative(Parent,stage+".original",Attributes|1,3,1,true);}
        catch(Win32Exception ex){if(Missing(ex))return "~";throw;}
        using(backup) {
            int entries=BackupEntries(backup);
            return ((entries&1)!=0?ReadBackupEntry(backup,"file"):"~")+"|"+((entries&2)!=0?ReadBackupEntry(backup,"new"):"~");
        }
    }
    static void WriteFile(SafeFileHandle file,byte[] desired) {
        using(var borrowed=new SafeFileHandle(file.DangerousGetHandle(),false))using(var stream=new FileStream(borrowed,FileAccess.ReadWrite)) {
            stream.Write(desired,0,desired.Length);stream.Flush(true);
        }
        Verify(file,Hash(desired));
    }
    void RecoverAbsent(string name,string stage,byte[] desired,string[] allowed) {
        SafeFileHandle backup=null,oldStage=null,original=null,newFile=null;bool createdDir=false,createdFile=false,published=false;
        try {
            try {oldStage=OpenFile(stage,false);}catch(Win32Exception ex){if(!Missing(ex))throw;}
            if(oldStage!=null)CheckAllowed(Bytes(oldStage),allowed);
            try {backup=Relative(Parent,stage+".original",Attributes|1,3,1,true);}
            catch(Win32Exception ex){if(!Missing(ex))throw;}
            int entries=backup==null?0:BackupEntries(backup);
            // A crash can occur after the exclusive directory creation and
            // before its first file. Reuse only a verified empty directory;
            // unexpected entries are rejected by BackupEntries.
            if((entries&1)!=0) {original=Relative(backup,"file",Read,1,1,false);CheckAllowed(Bytes(original),allowed);}
            if((entries&2)!=0) {newFile=Relative(backup,"new",Read|Delete,1,1,false);CheckAllowed(Bytes(newFile),allowed);}
            if(desired==null)return;
            CheckAllowed(desired,allowed);
            if(backup==null) {backup=Relative(Parent,stage+".original",Attributes|Delete|1,3,2,true);createdDir=true;}
            if(newFile!=null) {Verify(newFile,Hash(desired));}
            else {newFile=Relative(backup,"new",Read|Write|Delete,1,2,false);createdFile=true;WriteFile(newFile,desired);}
            Rename(newFile,Parent,name);published=true;
            if(createdDir) {DeleteHandle(backup);}
        } catch(Exception ex) {
            if(createdFile&&!published&&newFile!=null){try{DeleteHandle(newFile);}catch{throw new IOException("Recovery required: new staging retained",ex);}}
            if(createdDir&&!published&&backup!=null){try{DeleteHandle(backup);}catch{throw new IOException("Recovery required: backup directory retained",ex);}}
            if(published)throw new IOException("Recovery required: publication completed but cleanup failed",ex);
            throw;
        } finally {
            if(newFile!=null)newFile.Dispose();if(original!=null)original.Dispose();if(oldStage!=null)oldStage.Dispose();if(backup!=null)backup.Dispose();
        }
    }
    public void Apply(string name,string expected,byte[] desired,string stage,string backup,string[] allowed) {
        if(expected=="~")expected=null;
        if(missingParent) {
            if(expected==null&&desired==null)return;
            throw new InvalidDataException("Workspace parent missing");
        }
        Name(name);Name(stage);Name(backup);
        if(String.Equals(name,stage,StringComparison.OrdinalIgnoreCase)||String.Equals(name,backup,StringComparison.OrdinalIgnoreCase)||
           String.Equals(stage,backup,StringComparison.OrdinalIgnoreCase)||desired!=null&&desired.Length>MaxBytes)
            throw new InvalidDataException("Invalid restore endpoints");
        if(backup!=stage+".original")throw new InvalidDataException("Invalid backup path");
        SafeFileHandle original=null,temporary=null,backupDir=null;bool moved=false,published=false,committed=false;
        try {
            try {original=OpenFile(name,true);}catch(Win32Exception ex){if(!Missing(ex))throw;}
            if(expected==null) {if(original!=null)throw new InvalidDataException("Workspace file appeared");}
            else {if(original==null)throw new InvalidDataException("Workspace file disappeared");Verify(original,expected);}
            if(expected==null&&allowed!=null&&allowed.Length>0) {RecoverAbsent(name,stage,desired,allowed);return;}
            if(desired!=null) {
                temporary=Relative(Parent,stage,Read|Write|Delete,1,2,false);
                WriteFile(temporary,desired);
            }
            if(original!=null) {
                backupDir=Relative(Parent,backup,Delete|Attributes|1,3,2,true);
                Rename(original,backupDir,"file");moved=true;
            }
            if(temporary!=null) {Rename(temporary,Parent,name);published=true;}
            if(original!=null) {DeleteHandle(original);original.Dispose();original=null;moved=false;committed=true;}
            if(backupDir!=null) {DeleteEmptyDirectory(backupDir);backupDir.Dispose();backupDir=null;}
        } catch(Exception ex) {
            // Never replace a competing file during compensation. Preserve named
            // evidence when a rollback cannot be completed without clobbering.
            if(moved&&!published) {
                try {Rename(original,Parent,name);moved=false;}catch {}
            }
            if(temporary!=null&&!published&&!moved) {try {DeleteHandle(temporary);}catch {throw new IOException("Recovery required: staging cleanup failed",ex);}}
            if(moved)throw new IOException("Recovery required: original retained at backup",ex);
            if(backupDir!=null) {try {DeleteHandle(backupDir);}catch {throw new IOException("Recovery required: backup directory retained",ex);}}
            if(published||committed)throw new IOException("Recovery required: workspace changed before cleanup failed",ex);
            throw;
        } finally {if(temporary!=null)temporary.Dispose();if(original!=null)original.Dispose();if(backupDir!=null)backupDir.Dispose();}
    }
    public void Dispose() {for(int i=dirs.Count-1;i>=0;i--)dirs[i].Dispose();dirs.Clear();}
}
`;
