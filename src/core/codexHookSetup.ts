import * as path from 'path';
import * as fs from 'fs';

function quotePosixShell(value: string): string { return `'${value.replace(/'/g, `'"'"'`)}'`; }
function quotePowerShell(value: string): string { return `'${value.replace(/'/g, "''")}'`; }
function quoteWindowsArgument(value: string): string { return `"${value}"`; }

export function findNodeExecutable(): string {
  const name = process.platform === 'win32' ? 'node.exe' : 'node';
  const candidates = [process.execPath, ...(process.env.PATH ?? '').split(path.delimiter)
    .filter(directory => path.isAbsolute(directory))
    .map(directory => path.join(directory.replace(/^"|"$/g, ''), name))];
  for (const candidate of candidates) {
    if (path.basename(candidate).toLowerCase() !== name) continue;
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch { /* Continue to the next PATH entry. */ }
  }
  throw new Error('Install Node.js on PATH before preparing Codex hooks');
}

/** Build a reviewable user-level hooks.json fragment; never writes Codex configuration. */
export function codexHookSetupSnippet(extensionPath: string, configPath: string, includeTools = false): string {
  if (!path.isAbsolute(extensionPath) || !path.isAbsolute(configPath) || extensionPath.length > 4096 || configPath.length > 4096 || /[\0\r\n"]/u.test(extensionPath) || /[\0\r\n"]/u.test(configPath)) {
    throw new Error('Invalid Codex hook setup path');
  }
  const helper = path.join(extensionPath, 'out', 'agentHook.js');
  const node = findNodeExecutable();
  const command = `${quotePosixShell(node)} ${quotePosixShell(helper)} --config ${quotePosixShell(configPath)}`;
  // Codex invokes Windows hooks through PowerShell. Launch Node directly so the
  // hook JSON reaches its stdin without PowerShell's native pipeline handling.
  const argumentsWindows = `${quoteWindowsArgument(helper)} --config ${quoteWindowsArgument(configPath)}`;
  const commandWindows = [
    '$p = $null; try {',
    // Read raw UTF-8 from the pipe, stopping at the end of the JSON object.
    // Codex can keep stdin open, so waiting for EOF would stall the hook.
    '$inputStream = [Console]::OpenStandardInput(); $memory = New-Object System.IO.MemoryStream; $buffer = New-Object byte[] 4096;',
    '$depth = 0; $started = $false; $quoted = $false; $escaped = $false; $done = $false; $clock = [Diagnostics.Stopwatch]::StartNew();',
    'while (-not $done) {',
    '$remaining = 1500 - [int]$clock.ElapsedMilliseconds; if ($remaining -le 0) { throw "Input timeout" };',
    '$read = $inputStream.ReadAsync($buffer, 0, $buffer.Length); if (-not $read.Wait($remaining)) { throw "Input timeout" }; $n = $read.Result;',
    'if ($n -le 0 -or $memory.Length + $n -gt 32768) { throw "Invalid input size" }; $memory.Write($buffer, 0, $n);',
    'for ($i = 0; $i -lt $n; $i++) { $c = $buffer[$i];',
    'if (-not $started) { if ($c -in @(9,10,13,32)) { continue }; if ($c -ne 123) { throw "Invalid input" }; $started = $true; $depth = 1; continue };',
    'if ($quoted) { if ($escaped) { $escaped = $false } elseif ($c -eq 92) { $escaped = $true } elseif ($c -eq 34) { $quoted = $false } }',
    'elseif ($c -eq 34) { $quoted = $true } elseif ($c -in @(123,91)) { $depth++ } elseif ($c -in @(125,93)) { $depth--;',
    'if ($depth -eq 0) { for ($j = $i + 1; $j -lt $n; $j++) { if ($buffer[$j] -notin @(9,10,13,32)) { throw "Trailing input" } }; $done = $true; break } } } }',
    '$b = $memory.ToArray(); $memory.Dispose();',
    '$s = New-Object System.Diagnostics.ProcessStartInfo;',
    `$s.FileName = ${quotePowerShell(node)};`,
    `$s.Arguments = ${quotePowerShell(argumentsWindows)};`,
    '[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false);',
    '$s.UseShellExecute = $false; $s.RedirectStandardInput = $true; $s.RedirectStandardOutput = $true; $s.CreateNoWindow = $true;',
    '$p = [System.Diagnostics.Process]::Start($s); $p.StandardInput.BaseStream.Write($b, 0, $b.Length); $p.StandardInput.BaseStream.Close();',
    '$r = $p.StandardOutput.ReadToEnd(); $p.WaitForExit(); [Console]::Write($r);',
    '} catch { if ($p -and -not $p.HasExited) { $p.Kill() }; [Console]::Write("{}") } finally { if ($p) { $p.Dispose() } }',
  ].join(' ');
  const hooks: Record<string, unknown> = {};
  for (const event of ['UserPromptSubmit', 'Stop', 'Interrupt', ...(includeTools ? ['PostToolUse'] : [])]) {
    hooks[event] = [{ hooks: [{ type: 'command', command, commandWindows, timeout: 5 }] }];
  }
  return JSON.stringify({ hooks }, null, 2);
}
