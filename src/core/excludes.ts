import { assertSafeRestorePath, RestorePathPlatform, restorePathKey, restorePathPatternKey } from './pathSafety';
import { compileSafeGlob } from './safeGlob';

export function globRegex(glob:string):RegExp{let source='^';for(let i=0;i<glob.length;i++){const ch=glob[i]!;if(ch==='*'){if(glob[i+1]==='*'){i++;if(glob[i+1]==='/'){i++;source+='(?:.*/)?';}else source+='.*';}else source+='[^/]*';}else if(ch==='?')source+='[^/]';else source+=/[.\\+^${}()|[\]]/.test(ch)?`\\${ch}`:ch;}return new RegExp(`${source}$`);}
export function isExcluded(relativePath: string, patterns: string[]): boolean { const path = relativePath.replace(/\\/g, '/'),budget={remaining:100_000}; return patterns.some(raw=>{const pattern=raw.replace(/\\/g,'/');const matches=compileSafeGlob(pattern);return pattern.includes('/')?matches(path,budget):path.split('/').some(part=>matches(part,budget));}); }
export function isRestorePathExcluded(relativePath:string,patterns:string[],platform?:RestorePathPlatform):boolean{
 const actualPlatform=platform??(process.platform==='win32'?'win32':process.platform==='darwin'?'darwin':'posix');
 assertSafeRestorePath(relativePath,actualPlatform);
 if(actualPlatform==='posix')return isExcluded(relativePath,patterns);
 const pathKey=restorePathKey(relativePath,actualPlatform),patternKeys=patterns.map(pattern=>restorePathPatternKey(pattern,actualPlatform));
 return isExcluded(pathKey,patternKeys);
}
export function isExcludedDirectory(relativePath:string,patterns:string[]):boolean{
 const normalized=relativePath.replace(/\\/g,'/').replace(/\/+$/,'');
 return isExcluded(normalized,patterns)||!!normalized&&isExcluded(`${normalized}/`,patterns);
}
export function visibleRename(oldPath:string,newPath:string,patterns:string[]):{kind:'rename';oldPath:string;path:string}|{kind:'delete';path:string}|{kind:'create';path:string}|undefined{const oldAllowed=!!oldPath&&!isExcluded(oldPath,patterns),newAllowed=!!newPath&&!isExcluded(newPath,patterns);if(oldAllowed&&newAllowed)return{kind:'rename',oldPath,path:newPath};if(oldAllowed)return{kind:'delete',path:oldPath};if(newAllowed)return{kind:'create',path:newPath};return undefined;}
