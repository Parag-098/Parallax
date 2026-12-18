// Embedded for the Windows maintenance controller.
export const windowsMaintenanceNativeSource = String.raw`// Windows-only maintenance primitives. Descendants are opened relative to pinned handles.
// Every descendant is opened relative to a pinned, non-reparse directory handle.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Security.AccessControl;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

public sealed class ParallaxWindowsMaintenance : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct UnicodeString { public ushort Length, MaximumLength; public IntPtr Buffer; }
    [StructLayout(LayoutKind.Sequential)] struct ObjectAttributes { public int Length; public IntPtr RootDirectory, ObjectName; public uint Attributes; public IntPtr SecurityDescriptor, SecurityQualityOfService; }
    [StructLayout(LayoutKind.Sequential)] struct FileInfo { public uint Attributes, CreationLow,CreationHigh,AccessLow,AccessHigh,WriteLow,WriteHigh,Volume,SizeHigh,SizeLow,Links,IndexHigh,IndexLow; }
    [StructLayout(LayoutKind.Sequential)] struct RenameInfo { public byte Replace; public IntPtr Root; public uint Length; public char Name; }
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafeFileHandle CreateFileW(string path,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetFileInformationByHandle(SafeFileHandle handle,out FileInfo info);
    [DllImport("ntdll.dll")] static extern int NtCreateFile(out SafeFileHandle handle,uint access,ref ObjectAttributes attributes,IntPtr io,IntPtr allocation,uint fileAttributes,uint share,uint disposition,uint options,IntPtr ea,uint eaLength);
    [DllImport("ntdll.dll")] static extern int NtSetInformationFile(SafeFileHandle handle,IntPtr io,IntPtr info,uint length,int infoClass);
    [DllImport("ntdll.dll")] static extern uint RtlNtStatusToDosError(int status);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(SafeFileHandle handle,uint milliseconds);
    [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetKernelObjectSecurity(SafeFileHandle handle,uint information,byte[] descriptor,uint length,out uint required);
    [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string text,uint revision,out IntPtr descriptor,IntPtr size);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
    const uint ReadData=1, ReadAttributes=0x80, Synchronize=0x100000, DeleteAccess=0x10000, GenericRead=0x80000000, GenericWrite=0x40000000;
    const uint OpenReparse=0x00200000, DirectoryFile=1, NonDirectoryFile=0x40, Synchronous=0x20;
    readonly List<SafeFileHandle> handles=new List<SafeFileHandle>();
    SafeFileHandle DirectoryHandle { get { return handles[handles.Count-1]; } }
    static void Status(int status) { if(status<0)throw new Win32Exception((int)RtlNtStatusToDosError(status)); }
    static ulong Complete(int status,SafeFileHandle handle,IntPtr io) {
        if(status==0x103) {
            // A pending operation owns the IO_STATUS_BLOCK until completion.
            // Terminate the helper on timeout instead of freeing live memory.
            if(handle==null||handle.IsInvalid||WaitForSingleObject(handle,30000)!=0)Environment.Exit(125);
            status=unchecked((int)Marshal.ReadIntPtr(io).ToInt64());
        }
        Status(status);return unchecked((ulong)Marshal.ReadIntPtr(io,IntPtr.Size).ToInt64());
    }
    static FileInfo Info(SafeFileHandle h) { FileInfo info;if(!GetFileInformationByHandle(h,out info))throw new Win32Exception(Marshal.GetLastWin32Error());return info; }
    static void Name(string s,bool directory=false) {
        if(String.IsNullOrEmpty(s)||s.Length>255||s=="."||s==".."||s.EndsWith(".")||s.EndsWith(" ")||
             (directory?Regex.IsMatch(s,@"[\x00-\x1f\\/:*?""<>|]"):!Regex.IsMatch(s,@"\A[A-Za-z0-9._-]{1,255}\z"))||
           Regex.IsMatch(s,@"\A(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(\.|\z)",RegexOptions.IgnoreCase))throw new InvalidDataException("Invalid leaf name");
    }
    static SafeFileHandle Relative(SafeFileHandle root,string name,uint access,uint share,uint disposition,uint options,IntPtr security) {
        Name(name,options==DirectoryFile);IntPtr chars=Marshal.StringToHGlobalUni(name),u=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(UnicodeString))),io=Marshal.AllocHGlobal(IntPtr.Size*2);
        try {
            UnicodeString text=new UnicodeString();text.Length=(ushort)(name.Length*2);text.MaximumLength=(ushort)(text.Length+2);text.Buffer=chars;Marshal.StructureToPtr(text,u,false);
            ObjectAttributes oa=new ObjectAttributes();oa.Length=Marshal.SizeOf(typeof(ObjectAttributes));oa.RootDirectory=root.DangerousGetHandle();oa.ObjectName=u;oa.Attributes=0x40|0x1000;oa.SecurityDescriptor=security; // case insensitive, do not reparse
            for(int i=0;i<IntPtr.Size*2;i++)Marshal.WriteByte(io,i,0);
            SafeFileHandle result;
            int status=NtCreateFile(out result,access,ref oa,io,IntPtr.Zero,options==DirectoryFile?0x10u:0x80u,share,disposition,options|(options==DirectoryFile?0u:OpenReparse)|Synchronous,IntPtr.Zero,0);
            try {
                ulong action=Complete(status,result,io);
                if(result==null||result.IsInvalid||action!=(disposition==2?2u:1u))throw new InvalidDataException("Unexpected native open result");
                return result;
            } catch {if(result!=null)result.Dispose();throw;}
        } finally { Marshal.FreeHGlobal(io);Marshal.FreeHGlobal(u);Marshal.FreeHGlobal(chars); }
    }
    static void DirectoryInfo(SafeFileHandle h) { FileInfo info=Info(h);if((info.Attributes&0x400)!=0||(info.Attributes&0x10)==0)throw new InvalidDataException("Reparse or non-directory"); }
    static IntPtr PrivateDescriptor() {
        IntPtr descriptor;string sid=WindowsIdentity.GetCurrent().User.Value;
        if(!ConvertStringSecurityDescriptorToSecurityDescriptorW("D:P(A;;FA;;;"+sid+")(A;;FA;;;SY)",1,out descriptor,IntPtr.Zero))throw new Win32Exception(Marshal.GetLastWin32Error());
        return descriptor;
    }
      static void TrustedDirectory(SafeFileHandle handle,bool ancestor) {
        uint required;GetKernelObjectSecurity(handle,5,null,0,out required); // owner and DACL
        if(required<20||required>65536)throw new InvalidDataException("Cannot inspect directory security");
        byte[] data=new byte[required];
        if(!GetKernelObjectSecurity(handle,5,data,required,out required))throw new Win32Exception(Marshal.GetLastWin32Error());
        RawSecurityDescriptor sd=new RawSecurityDescriptor(data,0);
        string user=WindowsIdentity.GetCurrent().User.Value;
          Func<string,bool> trusted=delegate(string sid){return sid==user||sid=="S-1-5-18"||sid=="S-1-5-32-544"||sid=="S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";};
        if(sd.Owner==null||!trusted(sd.Owner.Value)||sd.DiscretionaryAcl==null)throw new InvalidDataException("Untrusted directory owner or ACL");
          // Ancestors must not permit replacement of an existing child or
          // changes to namespace security. Adding a new child alone cannot
          // replace the pinned existing component. The final directory also
          // rejects inherited mutation grants on future children.
          uint mutation=0x10000000u|0x40000000u|0x000d0000u|(ancestor?0x150u:0x156u);
        foreach(GenericAce ace in sd.DiscretionaryAcl) {
              if(ancestor&&(ace.AceFlags&AceFlags.InheritOnly)!=0)continue;
            QualifiedAce q=ace as QualifiedAce;if(q==null)throw new InvalidDataException("Unknown directory ACL");
            if(q.AceQualifier==AceQualifier.AccessDenied)continue;
            if(q.AceQualifier!=AceQualifier.AccessAllowed)throw new InvalidDataException("Unknown directory ACL");
            if((unchecked((uint)q.AccessMask)&mutation)!=0&&!trusted(q.SecurityIdentifier.Value))throw new InvalidDataException("Directory grants untrusted write access");
        }
    }
    static void DeleteHandle(SafeFileHandle file) {
        IntPtr disposition=Marshal.AllocHGlobal(1),io=Marshal.AllocHGlobal(IntPtr.Size*2);
        try {for(int i=0;i<IntPtr.Size*2;i++)Marshal.WriteByte(io,i,0);Marshal.WriteByte(disposition,1);Complete(NtSetInformationFile(file,io,disposition,1,13),file,io);}
        finally {Marshal.FreeHGlobal(io);Marshal.FreeHGlobal(disposition);}
    }
    public ParallaxWindowsMaintenance(string directory,string expectedDev,string expectedIno):this(directory,expectedDev,expectedIno,false) {}
    public ParallaxWindowsMaintenance(string directory,string expectedDev,string expectedIno,bool guard) {
        string full=Path.GetFullPath(directory),root=Path.GetPathRoot(full);
        DriveInfo drive=new DriveInfo(root);
        if(!String.Equals(full,directory,StringComparison.OrdinalIgnoreCase)||!Regex.IsMatch(root,@"\A[A-Za-z]:\\\z")||drive.DriveType!=DriveType.Fixed||!String.Equals(drive.DriveFormat,"NTFS",StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("Local fixed NTFS drive required");
        try {
              // Permit trusted writes needed for handle-relative publication,
              // while denying delete sharing on every namespace component.
              uint share=3u, access=ReadData|ReadAttributes|Synchronize|0x20000u;
            SafeFileHandle first=CreateFileW(root,access,share,IntPtr.Zero,3,0x02200000,IntPtr.Zero);
              if(first.IsInvalid)throw new Win32Exception(Marshal.GetLastWin32Error());handles.Add(first);DirectoryInfo(first);
                TrustedDirectory(first,!String.Equals(full,root,StringComparison.OrdinalIgnoreCase));
              string[] parts=full.Substring(root.Length).Split(new char[]{'\\'},StringSplitOptions.RemoveEmptyEntries);
              for(int partIndex=0;partIndex<parts.Length;partIndex++) {
                  string part=parts[partIndex];
                SafeFileHandle child;
                try {child=Relative(DirectoryHandle,part,access,share,1,DirectoryFile,IntPtr.Zero);}
                catch(Exception ex){throw new IOException("Cannot pin directory component: "+part,ex);}
                  handles.Add(child);DirectoryInfo(child);
                    TrustedDirectory(child,partIndex<parts.Length-1);
            }
            FileInfo final=Info(DirectoryHandle);ulong index=((ulong)final.IndexHigh<<32)|final.IndexLow;
            if(final.Volume.ToString()!=expectedDev||index.ToString()!=expectedIno)throw new InvalidDataException("Directory identity changed");
        } catch { Dispose();throw; }
    }
    public string MakeDirectory(string name) {
        Name(name,true);IntPtr descriptor=PrivateDescriptor();
        try {
            using(SafeFileHandle child=Relative(DirectoryHandle,name,ReadData|ReadAttributes|Synchronize,3,2,DirectoryFile,descriptor)) {
                DirectoryInfo(child);FileInfo info=Info(child);ulong index=((ulong)info.IndexHigh<<32)|info.IndexLow;
                return info.Volume.ToString()+","+index.ToString();
            }
        } finally {LocalFree(descriptor);}
    }
    public void Publish(string temporary,string destination,byte[] bytes) {
        Name(temporary);Name(destination);if(String.Equals(temporary,destination,StringComparison.OrdinalIgnoreCase)||bytes==null||bytes.Length>32*1024*1024)throw new InvalidDataException("Invalid publication size");
        IntPtr descriptor=PrivateDescriptor();SafeFileHandle file;
        try {file=Relative(DirectoryHandle,temporary,GenericRead|GenericWrite|DeleteAccess|Synchronize,1,2,NonDirectoryFile,descriptor);}
        finally {LocalFree(descriptor);}
        using(file) {
            FileInfo info=Info(file);if((info.Attributes&(0x400|0x10))!=0||info.Links!=1)throw new InvalidDataException("Unsafe temporary file");
            try {
            using(var borrowed=new SafeFileHandle(file.DangerousGetHandle(),false))using(var stream=new FileStream(borrowed,FileAccess.ReadWrite)) {stream.Write(bytes,0,bytes.Length);stream.Flush(true);}
            byte[] text=Encoding.Unicode.GetBytes(destination);int off=(int)Marshal.OffsetOf(typeof(RenameInfo),"Name"),root=(int)Marshal.OffsetOf(typeof(RenameInfo),"Root"),len=(int)Marshal.OffsetOf(typeof(RenameInfo),"Length");
            IntPtr buffer=Marshal.AllocHGlobal(off+text.Length),io=Marshal.AllocHGlobal(IntPtr.Size*2);
            try {
                for(int i=0;i<off+text.Length;i++)Marshal.WriteByte(buffer,i,0);
                Marshal.WriteIntPtr(buffer,root,DirectoryHandle.DangerousGetHandle());Marshal.WriteInt32(buffer,len,text.Length);Marshal.Copy(text,0,IntPtr.Add(buffer,off),text.Length);
                for(int i=0;i<IntPtr.Size*2;i++)Marshal.WriteByte(io,i,0);
                Complete(NtSetInformationFile(file,io,buffer,(uint)(off+text.Length),10),file,io); // FileRenameInformation, ReplaceIfExists=false
            } finally {Marshal.FreeHGlobal(io);Marshal.FreeHGlobal(buffer);}
            } catch {try {DeleteHandle(file);} catch {/* Retain the temporary file for recovery. */}throw;}
        }
    }
    public void DeleteVerified(string name,string hash,int size,string expectedIdentity) {
        Name(name);if(!Regex.IsMatch(hash,@"\A[a-f0-9]{64}\z")||size<0||size>32*1024*1024||
          !Regex.IsMatch(expectedIdentity,@"\A[0-9]{1,20},[0-9]{1,20}\z"))throw new InvalidDataException("Invalid deletion request");
        string[] identity=expectedIdentity.Split(',');ulong volume,index;
        if(!UInt64.TryParse(identity[0],out volume)||!UInt64.TryParse(identity[1],out index)||index==0)
          throw new InvalidDataException("Invalid deletion identity");
        using(SafeFileHandle file=Relative(DirectoryHandle,name,GenericRead|DeleteAccess|Synchronize,1,1,NonDirectoryFile,IntPtr.Zero)) {
            FileInfo info=Info(file);ulong length=((ulong)info.SizeHigh<<32)|info.SizeLow;
            ulong fileIndex=((ulong)info.IndexHigh<<32)|info.IndexLow;
            if(info.Volume!=volume||fileIndex!=index||(info.Attributes&(0x400|0x10))!=0||info.Links!=1||length!=(ulong)size)
              throw new InvalidDataException("Unsafe deletion target or changed identity");
            using(var borrowed=new SafeFileHandle(file.DangerousGetHandle(),false))using(var stream=new FileStream(borrowed,FileAccess.Read))using(var sha=SHA256.Create()) {
                string actual=BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();if(actual!=hash)throw new InvalidDataException("Content hash changed");
            }
            FileInfo after=Info(file);
            if(after.Links!=1||after.SizeHigh!=info.SizeHigh||after.SizeLow!=info.SizeLow||after.WriteHigh!=info.WriteHigh||after.WriteLow!=info.WriteLow||
               after.IndexHigh!=info.IndexHigh||after.IndexLow!=info.IndexLow)throw new InvalidDataException("Content changed");
            DeleteHandle(file);
        }
    }
    public void Dispose() {for(int i=handles.Count-1;i>=0;i--)handles[i].Dispose();handles.Clear();}
}
`;
