import * as path from 'path';
import * as ts from 'typescript';
import { hasParentAfterWildcard, HISTORICAL_TS_CONFIG, HISTORICAL_TS_CONFIG_FILE, historicalTsResolver, isRelativePathTarget } from './historicalTsResolution';
import { HISTORICAL_PACKAGE_JSON, resolveHistoricalTsExtends } from './historicalTsInheritance';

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
 references:string[];
}

/** Validate a small graph of recorded project references without consulting disk. */
function historicalReferences(files:Record<string,string>,configName:string):string[]|undefined {
 const visiting=new Set<string>(),visited=new Set<string>();
 const direct=new Map<string,string[]>();
 const visit=(name:string):boolean=>{
  if(visiting.has(name))return false;
  if(visited.has(name))return true;
  if(visited.size+visiting.size>=8)return false;
  const chain=historicalConfigChain(files,name);if(!chain)return false;
  const raw=chain[chain.length-1]!,refs=raw.references;
  if(refs!==undefined&&(!Array.isArray(refs)||refs.length>8))return false;
  const targets:string[]=[];
  for(const ref of (refs??[]) as unknown[]){
   if(!ref||typeof ref!=='object'||Array.isArray(ref)||Object.keys(ref).some(key=>key!=='path'))return false;
   const value=(ref as Record<string,unknown>).path;
   if(typeof value!=='string'||!value||value.length>512||/[\\:\u0000-\u001f*?]/.test(value)||path.posix.isAbsolute(value))return false;
   let target=path.posix.normalize(path.posix.join(path.posix.dirname(name),value));
   if(target==='..'||target.startsWith('../'))return false;
   if(!target.endsWith('.json'))target=path.posix.join(target,'tsconfig.json');
   if(path.posix.basename(target)!=='tsconfig.json'||!Object.hasOwn(files,target)||targets.includes(target))return false;
   const targetChain=historicalConfigChain(files,target);
   const options=targetChain?Object.assign({},...targetChain.map(part=>part.compilerOptions??{})) as Record<string,unknown>:undefined;
   if(!options||options.composite!==true||options.declaration===false||options.noEmit===true)return false;
   targets.push(target);
  }
  direct.set(name,targets);visiting.add(name);
  for(const target of targets)if(!visit(target))return false;
  visiting.delete(name);visited.add(name);return true;
 };
 return visit(configName)?direct.get(configName):undefined;
}

/** Use inherited options only when a single recorded project accounts for every source. */
export function historicalProjectTsResolver(files:Record<string,string>):ReturnType<typeof historicalTsResolver>{
 const configs=Object.keys(files).filter(name=>HISTORICAL_TS_CONFIG.test(name));
 if(configs.length!==1)return historicalTsResolver(files);
 if(Buffer.byteLength(files[configs[0]!]!)>128*1024)return historicalTsResolver(files);
 const raw=ts.parseConfigFileTextToJson(configs[0]!,files[configs[0]!]!).config as {extends?:unknown}|undefined;
 if(raw?.extends===undefined)return historicalTsResolver(files);
 const sources=Object.keys(files).filter(name=>/\.(?:ts|tsx|js|jsx)$/i.test(name));
 const target=sources.find(name=>/\.(?:ts|tsx)$/i.test(name));
 if(!target||sources.length>75||sources.reduce((size,name)=>size+Buffer.byteLength(files[name]!),0)>1024*1024||
  sources.some(name=>/\.(?:js|jsx)$/i.test(name)))return historicalTsResolver(files);
 const project=historicalTsProject(files,target);
 const roots=new Set(project?.rootFiles??[]);
 return project&&project.sourceFiles.length===sources.length&&roots.size===sources.length&&sources.every(name=>roots.has(name))?
  historicalTsResolver(project.resolutionFiles):historicalTsResolver(files);
}

/** Resolve only recorded, workspace-relative configuration chains. */
function historicalConfigChain(files:Record<string,string>,name:string):Record<string,unknown>[]|undefined {
 const chain:Record<string,unknown>[]=[],seen=new Set<string>();
 while(true){
  if(seen.has(name)||seen.size>=8||!Object.hasOwn(files,name))return undefined;
  seen.add(name);const text=files[name]!;if(Buffer.byteLength(text)>128*1024)return undefined;
  const parsed=ts.parseConfigFileTextToJson(name,text),raw=parsed.config as Record<string,unknown>|undefined;
  if(parsed.error||!raw||typeof raw!=='object'||Array.isArray(raw)||
   Object.keys(raw).some(key=>!['compilerOptions','compileOnSave','extends','references',...SELECTORS].includes(key)))return undefined;
  for(const key of SELECTORS){
   const value=raw[key];if(value===undefined)continue;
   if(!Array.isArray(value)||value.length>128||value.some(item=>typeof item!=='string'||!item||item.length>512||
    /[\\:\0]/.test(item)||path.posix.isAbsolute(item)||item.split('/').includes('..')||
    key==='files'&&/[*?]/.test(item)))return undefined;
  }
  chain.unshift(raw);
  if(raw.extends===undefined)return chain;
  const resolved=resolveHistoricalTsExtends(files,name,raw.extends);
  if(!resolved)return undefined;
  name=resolved;
 }
}

/** Resolve the target's nearest recorded project. Cross-project imports are withheld. */
export function historicalTsProject(files:Record<string,string>,target?:string):HistoricalTsProject|undefined {
 const configs=Object.keys(files).filter(name=>/(^|\/)tsconfig\.json$/i.test(name));
 const configFiles=Object.keys(files).filter(name=>HISTORICAL_TS_CONFIG_FILE.test(name));
 if(configFiles.length>64||configFiles.some(name=>path.posix.basename(name)!==path.posix.basename(name).toLowerCase()||
  path.posix.normalize(name)!==name||name.startsWith('../')||name.includes('\\')||path.posix.isAbsolute(name)))return undefined;
 if(!configs.length){if(configFiles.length)return undefined;const sourceFiles=Object.keys(files).filter(name=>/\.(?:ts|tsx)$/i.test(name));
  return {rootFiles:sourceFiles,sourceFiles,resolutionFiles:files,references:[]};}
 const contains=(config:string,name:string)=>{const dir=path.posix.dirname(config);return dir==='.'||name.startsWith(dir+'/');};
 const candidates=configs.filter(name=>target?contains(name,target):name==='tsconfig.json')
  .sort((a,b)=>b.length-a.length);
 const configName=candidates[0];if(!configName)return undefined;
 const chain=historicalConfigChain(files,configName);if(!chain)return undefined;
 // Inherited output layouts can redirect source imports to generated files.
 // The historical model has no build outputs with which to verify that redirect.
 if(chain.length>1&&chain.some(part=>{
  const options=part.compilerOptions as Record<string,unknown>|undefined;
  return options?.rootDir!==undefined||options?.outDir!==undefined;
 }))return undefined;
 const references=historicalReferences(files,configName);if(!references)return undefined;
 const config=files[configName]!;
 const projectDirectory=path.posix.dirname(ROOT+'/'+configName);
 // A nested configuration owns its subtree. Cross-project source imports are
 // checked separately against the bounded reference and target rules.
 const belongs=(name:string)=>contains(configName,name)&&!configs.some(other=>other!==configName&&
  contains(configName,other)&&contains(other,name));
 const projectFiles=Object.fromEntries(Object.entries(files).filter(([name])=>belongs(name)&&/\.(?:ts|tsx)$/i.test(name)));
 // Triple-slash references can introduce ambient declarations outside the
 // selected project. Their closure is outside this bounded project model.
 for(const text of Object.values(projectFiles)){
  const info=ts.preProcessFile(text,false,false);
  if(info.referencedFiles.length||info.typeReferenceDirectives.length||info.libReferenceDirectives.length||info.isLibFile)return undefined;
 }
 try{
  const parsed=ts.parseConfigFileTextToJson(configName,config),raw=parsed.config as Record<string,unknown>|undefined;
  if(parsed.error||!raw)return undefined;
  const entries=new Map<string,{files:Set<string>;directories:Set<string>}>();
  const directory=(name:string)=>{let item=entries.get(name);if(!item){item={files:new Set(),directories:new Set()};entries.set(name,item);}return item;};
  const contents=new Map<string,string>();
  const recordedConfigs=Object.fromEntries(configFiles.map(name=>[name,files[name]!]));
  // Rewrite only the validated chain to recorded relative paths. TypeScript's
  // parser can then apply its normal selector/path inheritance semantics without
  // performing package resolution or probing node_modules.
  let chainName=configName;
  for(let depth=0;depth<8;depth++){
   const part=ts.parseConfigFileTextToJson(chainName,files[chainName]!).config as Record<string,unknown>;
   if(part.extends===undefined)break;
   const target=resolveHistoricalTsExtends(files,chainName,part.extends);if(!target)return undefined;
   const relative=path.posix.relative(path.posix.dirname(chainName),target);
   part.extends=relative.startsWith('.')?relative:'./'+relative;
   recordedConfigs[chainName]=JSON.stringify(part);
   if(chainName===configName)raw.extends=part.extends;
   chainName=target;
  }
  // Discover roots against the whole recorded filesystem. Filtering first could
  // hide ambient declarations or other files selected by an inherited glob.
  const recordedSources=Object.fromEntries(Object.entries(files).filter(([name])=>/\.(?:ts|tsx)$/i.test(name)));
  for(const [name,text] of Object.entries({...recordedSources,...recordedConfigs})){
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
  if(result.errors.length||result.fileNames.length>75||result.fileNames.some(name=>!contents.has(path.posix.normalize(name))||
   !name.startsWith(ROOT+'/')||!belongs(name.slice(ROOT.length+1))))return undefined;
  const compilerOptions:Record<string,unknown>=Object.assign({},...chain.map(part=>part.compilerOptions??{}));
  // TypeScript resolves inherited path options relative to their declaring config.
  // Rebase them to the selected config before passing the flattened options to the resolver.
  const options=result.options as ts.CompilerOptions&{pathsBasePath?:string};
  if(options.paths&&Object.values(options.paths).some(values=>values.some(value=>
   hasParentAfterWildcard(value)||(!options.baseUrl&&!isRelativePathTarget(value)))))return undefined;
  if(options.baseUrl){
   if(options.baseUrl!==ROOT&&!options.baseUrl.startsWith(ROOT+'/'))return undefined;
   compilerOptions.baseUrl=path.posix.relative(projectDirectory,options.baseUrl)||'.';
  }
  if(options.paths&&!options.baseUrl){
   const base=options.pathsBasePath??projectDirectory;
   if(base!==ROOT&&!base.startsWith(ROOT+'/'))return undefined;
   compilerOptions.paths=Object.fromEntries(Object.entries(options.paths).map(([alias,values])=>[alias,
    values.map(value=>{const relative=path.posix.relative(projectDirectory,path.posix.resolve(base,value));
     return relative.startsWith('../')?relative:relative==='..'?relative:'./'+relative;})]));
  }
  const resolutionConfig={compilerOptions};
  // Keep all recorded source paths visible to module resolution. Removing a
  // competing candidate could incorrectly select a later paths fallback.
  const resolutionFiles=Object.fromEntries(Object.entries(files).filter(([name])=>/\.(?:ts|tsx)$/i.test(name)||HISTORICAL_PACKAGE_JSON.test(name)));
  resolutionFiles[configName]=JSON.stringify(resolutionConfig);
  return {rootFiles:result.fileNames.map(name=>name.slice(ROOT.length+1)),
   sourceFiles:Object.keys(projectFiles).filter(name=>/\.(?:ts|tsx)$/i.test(name)),resolutionFiles,references};
 }catch{return undefined;}
}
