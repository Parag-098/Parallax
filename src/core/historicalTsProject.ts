import * as path from 'path';
import * as ts from 'typescript';

const ROOT='/parallax-history';
const SELECTORS=['files','include','exclude'] as const;

// TypeScript's pinned compiler uses this matcher for its own config globs. The
// host below supplies only recorded directory entries and never calls ts.sys.
type MatchFiles=(directory:string,extensions:readonly string[],excludes:readonly string[]|undefined,
 includes:readonly string[]|undefined,caseSensitive:boolean,currentDirectory:string,depth:number|undefined,
 entries:(directory:string)=>{files:string[];directories:string[]},realpath:(name:string)=>string)=>string[];

export interface HistoricalTsProject {
 rootFiles:string[];
 sourceFiles:string[];
 resolutionFiles:Record<string,string>;
}

/** Resolve the target's nearest recorded project. Cross-project imports are withheld. */
export function historicalTsProject(files:Record<string,string>,target?:string):HistoricalTsProject|undefined {
 const configs=Object.keys(files).filter(name=>/(^|\/)tsconfig\.json$/i.test(name));
 if(configs.length>64||configs.some(name=>path.posix.basename(name)!=='tsconfig.json'||
  path.posix.normalize(name)!==name||name.startsWith('../')||name.includes('\\')||path.posix.isAbsolute(name)))return undefined;
 if(!configs.length){const sourceFiles=Object.keys(files).filter(name=>/\.(?:ts|tsx)$/i.test(name));
  return {rootFiles:sourceFiles,sourceFiles,resolutionFiles:files};}
 const contains=(config:string,name:string)=>{const dir=path.posix.dirname(config);return dir==='.'||name.startsWith(dir+'/');};
 const candidates=configs.filter(name=>target?contains(name,target):name==='tsconfig.json')
  .sort((a,b)=>b.length-a.length);
 const configName=candidates[0];if(!configName)return undefined;
 const config=files[configName]!;
 if(Buffer.byteLength(config)>128*1024)return undefined;
 const projectDirectory=path.posix.dirname(ROOT+'/'+configName);
 // A nested configuration owns its subtree. Imports crossing this boundary are
 // deliberately unavailable until project-reference semantics are supported.
 const belongs=(name:string)=>contains(configName,name)&&!configs.some(other=>other!==configName&&
  contains(configName,other)&&contains(other,name));
 const projectFiles=Object.fromEntries(Object.entries(files).filter(([name])=>belongs(name)&&
  (name===configName||/\.(?:ts|tsx)$/i.test(name))));
 try{
  const parsed=ts.parseConfigFileTextToJson(configName,config),raw=parsed.config as Record<string,unknown>|undefined;
  if(parsed.error||!raw||typeof raw!=='object'||Array.isArray(raw)||
   Object.keys(raw).some(key=>!['compilerOptions','compileOnSave',...SELECTORS].includes(key)))return undefined;
  for(const key of SELECTORS){
   const value=raw[key];if(value===undefined)continue;
   if(!Array.isArray(value)||value.length>128||value.some(item=>typeof item!=='string'||!item||item.length>512||
    /[\\:\0]/.test(item)||path.posix.isAbsolute(item)||item.split('/').includes('..')||
    key==='files'&&/[*?]/.test(item)))return undefined;
  }
  const entries=new Map<string,{files:Set<string>;directories:Set<string>}>();
  const directory=(name:string)=>{let item=entries.get(name);if(!item){item={files:new Set(),directories:new Set()};entries.set(name,item);}return item;};
  const contents=new Map<string,string>();
  for(const [name,text] of Object.entries(projectFiles)){
   if(name.includes('\\')||name.includes('\0')||path.posix.isAbsolute(name)||path.posix.normalize(name)!==name||name.startsWith('../'))return undefined;
   const full=ROOT+'/'+name;contents.set(full,text);
   let parent=path.posix.dirname(full);directory(parent).files.add(path.posix.basename(full));
   while(parent!==ROOT){const next=path.posix.dirname(parent);directory(next).directories.add(path.posix.basename(parent));parent=next;}
  }
  const match=(ts as unknown as {matchFiles?:MatchFiles}).matchFiles;if(!match)return undefined;
  const host:ts.ParseConfigHost={useCaseSensitiveFileNames:true,
   fileExists:name=>contents.has(path.posix.normalize(name)),readFile:name=>contents.get(path.posix.normalize(name)),
   readDirectory:(dir,extensions,excludes,includes,depth)=>match(dir,extensions,excludes,includes,true,ROOT,depth,
    name=>{const item=entries.get(path.posix.normalize(name));return {files:[...(item?.files??[])].sort(),directories:[...(item?.directories??[])].sort()};},
    name=>path.posix.normalize(name))};
  const result=ts.parseJsonConfigFileContent(raw,host,projectDirectory,undefined,ROOT+'/'+configName);
  if(result.errors.length||result.fileNames.length>75||result.fileNames.some(name=>!contents.has(path.posix.normalize(name))||!name.startsWith(ROOT+'/')))return undefined;
  const resolutionConfig={...raw};for(const key of SELECTORS)delete resolutionConfig[key];
  // Keep all recorded source paths visible to module resolution. Removing a
  // competing candidate could incorrectly select a later paths fallback.
  const resolutionFiles=Object.fromEntries(Object.entries(files).filter(([name])=>/\.(?:ts|tsx)$/i.test(name)));
  resolutionFiles[configName]=JSON.stringify(resolutionConfig);
  return {rootFiles:result.fileNames.map(name=>name.slice(ROOT.length+1)),
   sourceFiles:Object.keys(projectFiles).filter(name=>/\.(?:ts|tsx)$/i.test(name)),resolutionFiles};
 }catch{return undefined;}
}
