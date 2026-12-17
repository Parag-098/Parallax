import { spawn, ChildProcess, SpawnOptions } from 'child_process';
import { deflateRawSync } from 'zlib';

export type WindowsSpawnUtility = (program:string,args:string[],options:SpawnOptions)=>ChildProcess;

const controllerScript=String.raw`$ErrorActionPreference='Stop'
$runnerSource=@'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class ParallaxWindowsJobRunner {
    private const uint CREATE_SUSPENDED = 0x00000004;
    private const uint CREATE_BREAKAWAY_FROM_JOB = 0x01000000;
    private const uint CREATE_NO_WINDOW = 0x08000000;
    private const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
    private const uint STARTF_USESTDHANDLES = 0x00000100;
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
    private const uint GENERIC_READ = 0x80000000;
    private const uint GENERIC_WRITE = 0x40000000;
    private const uint FILE_SHARE_READ = 0x00000001;
    private const uint FILE_SHARE_WRITE = 0x00000002;
    private const uint OPEN_EXISTING = 3;
    private const uint FILE_ATTRIBUTE_NORMAL = 0x00000080;
    private const uint WAIT_OBJECT_0 = 0;
    private const uint INFINITE = 0xFFFFFFFF;
    private const int ERROR_ACCESS_DENIED = 5;
    private const int JobObjectBasicAccountingInformation = 1;
    private const int JobObjectExtendedLimitInformation = 9;
    private const int PROC_THREAD_ATTRIBUTE_HANDLE_LIST = 0x00020002;

    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    private struct STARTUPINFO {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute;
        public uint dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    private struct STARTUPINFOEX { public STARTUPINFO StartupInfo; public IntPtr lpAttributeList; }
    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public uint dwProcessId, dwThreadId; }
    [StructLayout(LayoutKind.Sequential)]
    private struct SECURITY_ATTRIBUTES { public int nLength; public IntPtr lpSecurityDescriptor; public int bInheritHandle; }
    [StructLayout(LayoutKind.Sequential)]
    private struct BASIC_LIMIT_INFORMATION {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS { public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount; }
    [StructLayout(LayoutKind.Sequential)]
    private struct EXTENDED_LIMIT_INFORMATION {
        public BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct BASIC_ACCOUNTING_INFORMATION {
        public long TotalUserTime, TotalKernelTime, ThisPeriodTotalUserTime, ThisPeriodTotalKernelTime;
        public uint TotalPageFaultCount, TotalProcesses, ActiveProcesses, TotalTerminatedProcesses;
    }

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint length);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool TerminateJobObject(IntPtr job, uint exitCode);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool QueryInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint length, IntPtr returnLength);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool TerminateProcess(IntPtr process, uint exitCode);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern IntPtr CreateFile(string name, uint access, uint share, ref SECURITY_ATTRIBUTES security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern bool CreateProcess(string application, StringBuilder commandLine, IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint flags, IntPtr environment, string directory, IntPtr startupInfo, out PROCESS_INFORMATION processInformation);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, uint flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returnSize);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern void DeleteProcThreadAttributeList(IntPtr list);

    private static string DecodeBase64Line(string line) {
        if (line == null) throw new InvalidDataException("Missing launch data");
        return Encoding.UTF8.GetString(Convert.FromBase64String(line));
    }
    private static string ResolveExecutable(string program, string directory) {
        bool hasPath = Path.IsPathRooted(program) || program.IndexOf('\\') >= 0 || program.IndexOf('/') >= 0;
        if (hasPath) {
            string candidate = Path.IsPathRooted(program) ? Path.GetFullPath(program) : Path.GetFullPath(Path.Combine(directory, program));
            if (File.Exists(candidate)) return candidate;
            throw new FileNotFoundException("Configured executable was not found");
        }
        string pathValue = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string entry in pathValue.Split(Path.PathSeparator)) {
            if (String.IsNullOrWhiteSpace(entry)) continue;
            string folder = entry.Trim().Trim('"');
            string candidate = Path.Combine(folder, program);
            if (!Path.HasExtension(candidate)) candidate += ".exe";
            if (File.Exists(candidate)) return candidate;
            if (!Path.HasExtension(program)) {
                string comCandidate = Path.Combine(folder, program + ".com");
                if (File.Exists(comCandidate)) return comCandidate;
            }
        }
        throw new FileNotFoundException("Configured executable was not found on PATH");
    }
    private static string QuoteArgument(string value) {
        if (value.Length > 0 && value.IndexOfAny(new char[] {' ', '\t', '\n', '\v', '"'}) < 0) return value;
        StringBuilder result = new StringBuilder(); result.Append('"'); int slashes = 0;
        foreach (char item in value) {
            if (item == '\\') { slashes++; continue; }
            if (item == '"') { result.Append('\\', slashes * 2 + 1); result.Append('"'); slashes = 0; continue; }
            result.Append('\\', slashes); result.Append(item); slashes = 0;
        }
        result.Append('\\', slashes * 2); result.Append('"'); return result.ToString();
    }
    private static bool WaitForJobEmpty(IntPtr job, int timeoutMs) {
        int rounds = Math.Max(1, timeoutMs / 50);
        IntPtr memory = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(BASIC_ACCOUNTING_INFORMATION)));
        try {
            for (int i = 0; i < rounds; i++) {
                if (!QueryInformationJobObject(job, JobObjectBasicAccountingInformation, memory, (uint)Marshal.SizeOf(typeof(BASIC_ACCOUNTING_INFORMATION)), IntPtr.Zero)) return false;
                BASIC_ACCOUNTING_INFORMATION data = (BASIC_ACCOUNTING_INFORMATION)Marshal.PtrToStructure(memory, typeof(BASIC_ACCOUNTING_INFORMATION));
                if (data.ActiveProcesses == 0) return true;
                Thread.Sleep(50);
            }
            return false;
        } finally { Marshal.FreeHGlobal(memory); }
    }
    private static void SetKillOnClose(IntPtr job) {
        EXTENDED_LIMIT_INFORMATION limits = new EXTENDED_LIMIT_INFORMATION();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        IntPtr memory = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(EXTENDED_LIMIT_INFORMATION)));
        try {
            Marshal.StructureToPtr(limits, memory, false);
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, memory, (uint)Marshal.SizeOf(typeof(EXTENDED_LIMIT_INFORMATION)))) throw new InvalidOperationException("Could not configure the Windows process job");
        } finally { Marshal.FreeHGlobal(memory); }
    }
    private static bool CreateSuspendedProcess(string executable, string commandLine, string directory, out PROCESS_INFORMATION info, out IntPtr[] standardHandles, out IntPtr attributes, out IntPtr attributeList) {
        info = new PROCESS_INFORMATION(); standardHandles = new IntPtr[3]; attributes = IntPtr.Zero; attributeList = IntPtr.Zero;
        SECURITY_ATTRIBUTES security = new SECURITY_ATTRIBUTES(); security.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)); security.bInheritHandle = 1;
        IntPtr nul = CreateFile("NUL", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, ref security, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
        if (nul == new IntPtr(-1)) throw new InvalidOperationException("Could not open a discard stream for process output");
        standardHandles[0] = nul;
        for (int i = 1; i < standardHandles.Length; i++) {
            IntPtr next = CreateFile("NUL", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, ref security, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
            if (next == new IntPtr(-1)) throw new InvalidOperationException("Could not open a discard stream for process output");
            standardHandles[i] = next;
        }
        IntPtr size = IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
        if (size == IntPtr.Zero) throw new InvalidOperationException("Could not allocate process startup attributes");
        attributeList = Marshal.AllocHGlobal(size);
        if (!InitializeProcThreadAttributeList(attributeList, 1, 0, ref size)) throw new InvalidOperationException("Could not initialize process startup attributes");
        IntPtr handleList = Marshal.AllocHGlobal(IntPtr.Size * standardHandles.Length);
        attributes = handleList;
        for (int i = 0; i < standardHandles.Length; i++) Marshal.WriteIntPtr(handleList, i * IntPtr.Size, standardHandles[i]);
        if (!UpdateProcThreadAttribute(attributeList, 0, new IntPtr(PROC_THREAD_ATTRIBUTE_HANDLE_LIST), handleList, new IntPtr(IntPtr.Size * standardHandles.Length), IntPtr.Zero, IntPtr.Zero)) throw new InvalidOperationException("Could not restrict inherited process handles");
        STARTUPINFOEX startup = new STARTUPINFOEX(); startup.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEX)); startup.lpAttributeList = attributeList;
        startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES; startup.StartupInfo.hStdInput = nul; startup.StartupInfo.hStdOutput = nul; startup.StartupInfo.hStdError = nul;
        IntPtr startupMemory = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(STARTUPINFOEX)));
        try {
            Marshal.StructureToPtr(startup, startupMemory, false);
            uint flags = CREATE_SUSPENDED | CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT;
            bool created = CreateProcess(executable, new StringBuilder(commandLine), IntPtr.Zero, IntPtr.Zero, true, flags | CREATE_BREAKAWAY_FROM_JOB, IntPtr.Zero, directory, startupMemory, out info);
            if (!created && Marshal.GetLastWin32Error() == ERROR_ACCESS_DENIED) created = CreateProcess(executable, new StringBuilder(commandLine), IntPtr.Zero, IntPtr.Zero, true, flags, IntPtr.Zero, directory, startupMemory, out info);
            return created;
        } finally { Marshal.FreeHGlobal(startupMemory); }
    }
    private static void CloseStartup(IntPtr[] handles, IntPtr attributes, IntPtr attributeList) {
        if (attributeList != IntPtr.Zero) { DeleteProcThreadAttributeList(attributeList); Marshal.FreeHGlobal(attributeList); }
        if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
        if (handles != null && handles.Length > 0 && handles[0] != IntPtr.Zero && handles[0] != new IntPtr(-1)) CloseHandle(handles[0]);
    }
    private static void WriteResult(string status, uint exitCode) {
        Console.Out.WriteLine("PARALLAX_JOB_RESULT\t" + status + "\t" + exitCode.ToString()); Console.Out.Flush();
    }
    public static int Run(string programLine, string directoryLine, string countLine, string[] argumentLines) {
        IntPtr job = IntPtr.Zero; PROCESS_INFORMATION process = new PROCESS_INFORMATION(); IntPtr[] stdHandles = null; IntPtr handleList = IntPtr.Zero, attributeList = IntPtr.Zero;
        bool created = false, assigned = false, resumed = false; string status = "launch-error"; uint exitCode = 125;
        try {
            string program = DecodeBase64Line(programLine); string directory = Path.GetFullPath(DecodeBase64Line(directoryLine));
            int count = Int32.Parse(countLine); if (count < 0 || count > 128 || argumentLines == null || argumentLines.Length != count) throw new InvalidDataException("Invalid argument count");
            string[] args = new string[count]; for (int i = 0; i < count; i++) args[i] = DecodeBase64Line(argumentLines[i]);
            string executable = ResolveExecutable(program, directory);
            StringBuilder command = new StringBuilder(QuoteArgument(executable));
            foreach (string arg in args) { command.Append(' '); command.Append(QuoteArgument(arg)); }
            job = CreateJobObject(IntPtr.Zero, null); if (job == IntPtr.Zero) throw new InvalidOperationException("Could not create a Windows process job");
            SetKillOnClose(job);
            if (!CreateSuspendedProcess(executable, command.ToString(), directory, out process, out stdHandles, out handleList, out attributeList)) throw new FileNotFoundException("Could not create the verification process");
            created = true;
            if (!AssignProcessToJobObject(job, process.hProcess)) { TerminateProcess(process.hProcess, 125); WaitForSingleObject(process.hProcess, 5000); throw new InvalidOperationException("Could not contain the verification process in a Windows job"); }
            assigned = true;
            Console.Out.WriteLine("PARALLAX_JOB_READY"); Console.Out.Flush();
            string startSignal = Console.In.ReadLine();
            if (startSignal == "CANCEL") {
                TerminateJobObject(job, 125);
                exitCode = 125;
                status = WaitForJobEmpty(job, 12000) ? "stopped" : "incomplete";
            } else if (startSignal == "START") {
                if (ResumeThread(process.hThread) == 0xFFFFFFFF) { TerminateJobObject(job, 125); WaitForJobEmpty(job, 5000); throw new InvalidOperationException("Could not start the contained verification process"); }
                resumed = true;
                IntPtr activeJob = job;
                Thread cancellation = new Thread(delegate() {
                    try { string line; while ((line = Console.In.ReadLine()) != null) { if (line == "CANCEL") { TerminateJobObject(activeJob, 125); return; } } } catch { }
                });
                cancellation.IsBackground = true; cancellation.Start();
                if (WaitForSingleObject(process.hProcess, INFINITE) != WAIT_OBJECT_0) throw new InvalidOperationException("Could not wait for the verification process");
                if (!GetExitCodeProcess(process.hProcess, out exitCode)) throw new InvalidOperationException("Could not read the verification exit status");
                TerminateJobObject(job, exitCode);
                status = WaitForJobEmpty(job, 12000) ? "stopped" : "incomplete";
            } else {
                TerminateJobObject(job, 125);
                WaitForJobEmpty(job, 12000);
                throw new InvalidDataException("The Windows process controller did not authorize a start");
            }
        } catch {
            if (job != IntPtr.Zero) {
                TerminateJobObject(job, 125);
                bool empty = WaitForJobEmpty(job, 12000);
                status = empty ? (resumed ? "runtime-error" : "launch-error") : "incomplete";
            } else status = "launch-error";
            exitCode = 125;
        } finally {
            if (created && !assigned && process.hProcess != IntPtr.Zero) { TerminateProcess(process.hProcess, 125); WaitForSingleObject(process.hProcess, 5000); }
            if (job != IntPtr.Zero) CloseHandle(job);
            if (process.hThread != IntPtr.Zero) CloseHandle(process.hThread);
            if (process.hProcess != IntPtr.Zero) CloseHandle(process.hProcess);
            CloseStartup(stdHandles, handleList, attributeList);
            WriteResult(status, exitCode);
        }
        return unchecked((int)exitCode);
    }
}
'@
Add-Type -TypeDefinition $runnerSource -Language CSharp | Out-Null
$processExit = [ParallaxWindowsJobRunner]::Run($parallaxProgramLine,$parallaxDirectoryLine,$parallaxCountLine,$parallaxArgumentLines)
exit $processExit`;

export function spawnWindowsJobController(program:string,args:string[],cwd:string,spawnUtility:WindowsSpawnUtility=spawn):ChildProcess{
 const compressedScript=deflateRawSync(Buffer.from(controllerScript,'utf16le')).toString('base64');
 const bootstrap=`$parallaxProgramLine=[Console]::In.ReadLine();$parallaxDirectoryLine=[Console]::In.ReadLine();$parallaxCountLine=[Console]::In.ReadLine();$parallaxArgumentLines=@();$parallaxCount=[Int32]::Parse($parallaxCountLine);for($i=0;$i -lt $parallaxCount;$i++){$parallaxArgumentLines+=,[Console]::In.ReadLine()};$compressed='${compressedScript}';$memory=[IO.MemoryStream]::new([Convert]::FromBase64String($compressed));$stream=[IO.Compression.DeflateStream]::new($memory,[IO.Compression.CompressionMode]::Decompress);$reader=[IO.StreamReader]::new($stream,[Text.Encoding]::Unicode);$source=$reader.ReadToEnd();Invoke-Expression $source`;
 const encodedScript=Buffer.from(bootstrap,'utf16le').toString('base64');
 if(encodedScript.length>28000)throw new Error('Compressed Windows verification controller exceeds the command-line limit');
 const child=spawnUtility('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',encodedScript],{shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
 if(!child.stdin){try{child.kill('SIGKILL');}catch{/* Controller may already have exited. */}throw new Error('Windows process controller has no input pipe');}
 // Pipe errors can arrive after write() returns, including during the initial
 // launch data write before the caller has attached its own listener.
 child.stdin.on('error',()=>undefined);
 const encode=(value:string):string=>Buffer.from(value,'utf8').toString('base64');
 const fields=[encode(program),encode(cwd),String(args.length),...args.map(encode)];
 try{child.stdin.write(`${fields.join('\n')}\n`);}catch(error){try{child.kill('SIGKILL');}catch{/* Controller may already have exited. */}throw error;}
 return child;
}

export function cancelWindowsJobController(child:ChildProcess):void{
 if(!child.stdin||child.stdin.destroyed||!child.stdin.writable)return;
 try{child.stdin.write('CANCEL\n');}catch{/* Controller may already have exited. */}
}
