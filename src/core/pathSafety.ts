import * as path from 'path';

export type RestorePathPlatform='win32'|'darwin'|'posix';

/** Validate the slash-separated relative path representation used by history before filesystem restore. */
export function assertSafeRestorePath(relativePath:unknown,platform:RestorePathPlatform=currentPlatform()):asserts relativePath is string{
 if(typeof relativePath!=='string'||!relativePath||relativePath.includes('\0')||relativePath.includes('\\'))throw new Error('Unsafe restore path');
 const pathApi=platform==='win32'?path.win32:path.posix;
 if(pathApi.isAbsolute(relativePath)||relativePath.startsWith('/'))throw new Error('Unsafe restore path');
 const parts=relativePath.split('/');
 if(parts.some(part=>!part||part==='.'||part==='..'))throw new Error('Unsafe restore path');
 if(platform==='win32')for(const part of parts){
  if(/[\u0000-\u001f<>:"|?*]/.test(part)||/[. ]$/.test(part))throw new Error('Restore path is not valid on Windows');
  const base=part.split('.',1)[0]!.replace(/[ .]+$/g,'').toUpperCase();
  if(/^(CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])$/.test(base))throw new Error('Restore path uses a reserved Windows device name');
 }
}

/** Key paths using the common case-insensitive semantics of Windows and default macOS volumes. */
export function restorePathKey(relativePath:string,platform:RestorePathPlatform=currentPlatform()):string{
 assertSafeRestorePath(relativePath,platform);
 return restorePathPatternKey(relativePath,platform);
}

/** Normalize a restore glob with the same case and Unicode rules used for filesystem path aliases. */
export function restorePathPatternKey(pattern:string,platform:RestorePathPlatform=currentPlatform()):string{
 const normalized=pattern.replace(/\\/g,'/');
 if(platform==='posix')return normalized;
 if(platform==='win32')return windowsCaseKey(normalized);
 const canonical=platform==='darwin'?normalized.normalize('NFD'):normalized;
 const folded=canonical.toUpperCase().toLowerCase();
 return folded.normalize('NFD');
}

function windowsCaseKey(value:string):string{
 if(/^[\x00-\x7f]*$/.test(value))return value.toLowerCase();
 return Array.from(value,character=>{
  const upper=character.toUpperCase();if(Array.from(upper).length!==1)return character;
  const lower=upper.toLowerCase();return Array.from(lower).length===1?lower:upper;
 }).join('');
}

function currentPlatform():RestorePathPlatform{
 return process.platform==='win32'?'win32':process.platform==='darwin'?'darwin':'posix';
}
