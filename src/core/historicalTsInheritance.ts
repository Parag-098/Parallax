import * as path from 'path';

export const HISTORICAL_TS_CONFIG = /(^|\/)tsconfig\.json$/i;
export const HISTORICAL_TS_CONFIG_FILE = /(^|\/)tsconfig(?:\.[a-z0-9_-]+)*\.json$/i;
export const HISTORICAL_PACKAGE_JSON = /(^|\/)package\.json$/i;
const MAX_PACKAGE_BYTES=128*1024,MAX_PACKAGES=64;
const PACKAGE_NAME=/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

function configPath(name:string):boolean{
 return name.length<=4096&&!/[\\:\u0000-\u001f]/.test(name)&&!path.posix.isAbsolute(name)&&
  path.posix.normalize(name)===name&&!name.startsWith('../')&&
  !name.split('/').some(part=>/^(?:node_modules|bower_components|jspm_packages)$/i.test(part))&&
  HISTORICAL_TS_CONFIG_FILE.test(path.posix.basename(name))&&path.posix.basename(name)===path.posix.basename(name).toLowerCase();
}
function readManifest(files:Record<string,string>,name:string):Record<string,unknown>|undefined{
 if(!Object.hasOwn(files,name))return undefined;
 const text=files[name];if(typeof text!=='string'||Buffer.byteLength(text)>MAX_PACKAGE_BYTES)return undefined;
 try{const value:unknown=JSON.parse(text);return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined;}
 catch{return undefined;}
}

interface WorkspacePackage {directory:string;manifest:Record<string,unknown>;}
/** Workspace patterns support literal segments and whole-segment `*` only. */
function workspacePackages(files:Record<string,string>):Map<string,WorkspacePackage>|undefined{
 if(Object.keys(files).length>5000)return undefined;
 const root=readManifest(files,'package.json');if(!root)return undefined;
 const workspace=root.workspaces;
 if(workspace===undefined)return new Map();
 const patterns=Array.isArray(workspace)?workspace:workspace&&typeof workspace==='object'&&!Array.isArray(workspace)&&
  Object.keys(workspace).every(key=>key==='packages')?(workspace as Record<string,unknown>).packages:undefined;
 if(!Array.isArray(patterns)||!patterns.length||patterns.length>32)return undefined;
 const rules:string[][]=[];
 for(const pattern of patterns){
  if(typeof pattern!=='string'||pattern.length>256)return undefined;
  const segments=pattern.replace(/^\.\//,'').replace(/\/$/,'').split('/');
  if(!segments.length||segments.some(part=>part!=='*'&&(!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(part)||/^(?:node_modules|bower_components|jspm_packages)$/i.test(part)||part==='..')))return undefined;
  rules.push(segments);
 }
 const directories=new Set<string>();
 for(const rule of rules)if(!rule.includes('*'))directories.add(rule.join('/'));
 for(const file of Object.keys(files)){
  if(file.length>4096||file.includes('\\')||file.startsWith('/')||path.posix.normalize(file)!==file||file.startsWith('../'))return undefined;
  const segments=file.split('/');
  if(segments.includes('node_modules'))continue;
  for(const rule of rules){
   if(segments.length<=rule.length||!rule.every((part,i)=>part==='*'?!!segments[i]&&!segments[i]!.startsWith('.'):part===segments[i]))continue;
   directories.add(segments.slice(0,rule.length).join('/'));
   if(directories.size>MAX_PACKAGES)return undefined;
  }
 }
 const packages=new Map<string,WorkspacePackage>();
 for(const directory of directories){
  const manifest=readManifest(files,`${directory}/package.json`),packageName=manifest?.name;
  if(!manifest||typeof packageName!=='string'||packageName.length>214||!PACKAGE_NAME.test(packageName)||
   packageName===root.name||packages.has(packageName))return undefined;
  packages.set(packageName,{directory,manifest});
 }
 return packages;
}
function packageSpecifier(specifier:string):{name:string;suffix:string}|undefined{
 if(!specifier||specifier.length>512)return undefined;
 const parts=specifier.split('/'),name=specifier.startsWith('@')?parts.slice(0,2).join('/'):parts[0]!;
 if(name.length>214||!PACKAGE_NAME.test(name)||parts.some(part=>!part))return undefined;
 return {name,suffix:parts.slice(name.startsWith('@')?2:1).join('/')};
}

/** Classify bare imports without resolving package entry points or reading disk. */
export function historicalWorkspaceImportClassifier(files:Record<string,string>):(specifier:string)=>{kind:'external'|'unknown'|'workspace';directory?:string}{
 let loaded=false,packages:Map<string,WorkspacePackage>|undefined,root:Record<string,unknown>|undefined;
 return specifier=>{
  const parsed=packageSpecifier(specifier);if(!parsed)return {kind:'external'};
  if(!loaded){loaded=true;root=readManifest(files,'package.json');packages=workspacePackages(files);}
  // A missing manifest provides no evidence of a workspace. A present but
  // malformed manifest or workspace inventory cannot establish externality.
  if(!Object.hasOwn(files,'package.json'))return {kind:Object.keys(files).some(name=>HISTORICAL_PACKAGE_JSON.test(name))?'unknown':'external'};
  if(!root||!packages)return {kind:'unknown'};
  if(root.name===parsed.name)return {kind:'workspace',directory:''};
  const match=packages.get(parsed.name);return match?{kind:'workspace',directory:match.directory}:{kind:'external'};
 };
}

/** Resolve a recorded workspace package without consulting installed packages or disk. */
function workspaceConfig(files:Record<string,string>,specifier:string):string|undefined{
 const parsed=packageSpecifier(specifier);if(!parsed)return undefined;
 const {name,suffix}=parsed;
 if(suffix&&!configPath(suffix))return undefined;
 const selected=workspacePackages(files)?.get(name);
 if(!selected||selected.manifest.exports!==undefined||selected.manifest.typesVersions!==undefined)return undefined;
 if(selected.manifest.tsconfig!==undefined&&typeof selected.manifest.tsconfig!=='string')return undefined;
 let entry=suffix||selected.manifest.tsconfig||'tsconfig.json';
 if(typeof entry!=='string'||!entry||entry.length>512||/[\\:\u0000-\u001f*?]/.test(entry)||path.posix.isAbsolute(entry))return undefined;
 entry=entry.replace(/^\.\//,'');
 if(!configPath(entry)||entry.split('/').includes('node_modules'))return undefined;
 const target=path.posix.join(selected.directory,entry);
 return configPath(target)&&Object.hasOwn(files,target)?target:undefined;
}

/** Resolve only explicit relative files or unambiguous declared workspace packages. */
export function resolveHistoricalTsExtends(files:Record<string,string>,config:string,value:unknown):string|undefined{
 if(typeof value!=='string'||!value||value.length>512||/[\\:\u0000-\u001f*?]/.test(value)||path.posix.isAbsolute(value))return undefined;
 if(/^\.{1,2}\//.test(value)){
  const target=path.posix.normalize(path.posix.join(path.posix.dirname(config),value));
  return configPath(target)&&Object.hasOwn(files,target)?target:undefined;
 }
 if(value.startsWith('.'))return undefined;
 return workspaceConfig(files,value);
}
