import * as path from 'path';
import * as ts from 'typescript';

export const HISTORICAL_TS_CONFIG = /(^|\/)tsconfig\.json$/i;
export const HISTORICAL_TS_CONFIG_FILE = /(^|\/)tsconfig(?:\.[a-z0-9_-]+)*\.json$/i;
const SOURCE = /\.(?:ts|tsx|js|jsx)$/i;
const ROOT = '/parallax-history';
const MAX_CONFIGS = 64;
const MAX_CONFIG_BYTES = 128 * 1024;
const allowedOptions = new Set(['baseUrl','paths','moduleResolution','module','target','jsx','strict','noEmit','allowJs',
 'checkJs','skipLibCheck','esModuleInterop','allowSyntheticDefaultImports','isolatedModules','resolveJsonModule','composite',
 'forceConsistentCasingInFileNames','declaration','declarationMap','sourceMap','outDir','rootDir','lib','types',
 'noUnusedLocals','noUnusedParameters','noImplicitAny','strictNullChecks','verbatimModuleSyntax','useDefineForClassFields',
 'experimentalDecorators','emitDecoratorMetadata','noFallthroughCasesInSwitch','noUncheckedIndexedAccess']);
const safeRelative = (value:string):boolean => !!value && !value.includes('\\') && !value.includes('\0') &&
 !path.posix.isAbsolute(value) && !/^[a-z]:/i.test(value);
const inside = (value:string):boolean => value === ROOT || value.startsWith(ROOT + '/');
/** A wildcard must be substituted before any following parent traversal. */
export const hasParentAfterWildcard=(value:string):boolean=>{
 const parts=value.split('/'),wildcard=parts.findIndex(part=>part.includes('*'));
 return wildcard>=0&&parts.slice(wildcard+1).includes('..');
};
export const isRelativePathTarget=(value:string):boolean=>/^\.{1,2}(?:\/|$)/.test(value);
interface Config { options:ts.CompilerOptions; aliases:string[]; valid:boolean; }

/** A virtual filesystem containing only verified historical text. Never consults ts.sys. */
export function historicalTsResolver(files:Record<string,string>):{
 resolve:(from:string,spec:string)=>{path?:string;incomplete:boolean};
 host:ts.ModuleResolutionHost;
 optionsFor:(from:string)=>ts.CompilerOptions;
 incomplete:boolean;
} {
 const sources = new Map<string,string>(), dirs = new Set<string>(['/',ROOT]), configs = new Map<string,Config>();
 const namedOnly=Object.keys(files).some(name=>HISTORICAL_TS_CONFIG_FILE.test(name))&&
  !Object.keys(files).some(name=>HISTORICAL_TS_CONFIG.test(name));
 let incomplete = namedOnly;
 for (const [name,text] of Object.entries(files)) {
  if (!SOURCE.test(name) && !HISTORICAL_TS_CONFIG.test(name)) continue;
  if (!safeRelative(name) || path.posix.normalize(name) !== name || name.startsWith('../')) { incomplete=true; continue; }
  if (SOURCE.test(name)) sources.set(ROOT+'/'+name,text);
  let dir=path.posix.dirname(ROOT+'/'+name);
  while (!dirs.has(dir)) { dirs.add(dir); dir=path.posix.dirname(dir); }
 }
 const defaults:ts.CompilerOptions={noLib:true,noEmit:true,allowJs:true,checkJs:false,skipLibCheck:true,
  target:ts.ScriptTarget.Latest,module:ts.ModuleKind.CommonJS,moduleResolution:ts.ModuleResolutionKind.Node10,jsx:ts.JsxEmit.Preserve};
 let count=0;
 for (const [name,text] of Object.entries(files)) {
  if (!HISTORICAL_TS_CONFIG.test(name)) continue;
  const directory=path.posix.dirname(ROOT+'/'+name);
  if (configs.has(directory)) { incomplete=true; configs.set(directory,{options:defaults,aliases:[],valid:false}); continue; }
  const invalid:Config={options:defaults,aliases:[],valid:false};
  if (++count>MAX_CONFIGS || Buffer.byteLength(text)>MAX_CONFIG_BYTES || !safeRelative(name) ||
      path.posix.normalize(name)!==name || name.startsWith('../')) { incomplete=true; configs.set(directory,invalid); continue; }
  try {
   const parsed=ts.parseConfigFileTextToJson(name,text);
   const raw=parsed.config as Record<string,unknown>|undefined;
   if (parsed.error || !raw || typeof raw!=='object' || Array.isArray(raw) ||
       // Project membership requires TypeScript's filesystem glob and import
       // closure rules. Until those are modeled, selectors make the project
       // unavailable instead of admitting excluded historical consumers.
       Object.keys(raw).some(key=>!['compilerOptions','compileOnSave'].includes(key))) throw new Error();
   const opts=(raw.compilerOptions??{}) as Record<string,unknown>;
   if (!opts || typeof opts!=='object' || Array.isArray(opts) || Object.keys(opts).some(key=>!allowedOptions.has(key))) throw new Error();
   const moduleKind=opts.module;
   if (moduleKind!==undefined && (typeof moduleKind!=='string' || !['commonjs','esnext','es2020','es2022'].includes(moduleKind.toLowerCase()))) throw new Error();
   if (opts.resolveJsonModule===true) throw new Error();
   const resolution=opts.moduleResolution;
   if (resolution!==undefined && (typeof resolution!=='string' || !['node','node10','bundler','classic'].includes(resolution.toLowerCase()))) throw new Error();
   if (typeof resolution==='string' && resolution.toLowerCase()==='classic') throw new Error();
   if (opts.baseUrl!==undefined && (typeof opts.baseUrl!=='string' || !safeRelative(opts.baseUrl) ||
       !inside(path.posix.resolve(directory,opts.baseUrl)))) throw new Error();
   const paths=opts.paths as Record<string,unknown>|undefined;
   if (paths!==undefined && (!paths || typeof paths!=='object' || Array.isArray(paths) || Object.keys(paths).length>128)) throw new Error();
   const aliases:string[]=[], mapped:Record<string,string[]> = Object.create(null) as Record<string,string[]>;
   const base=typeof opts.baseUrl==='string'?path.posix.resolve(directory,opts.baseUrl):directory;
   for (const [alias,targets] of Object.entries(paths??{})) {
    if (!alias || alias.length>256 || alias.split('*').length>2 || alias.startsWith('.') || alias.startsWith('/') ||
        !Array.isArray(targets) || !targets.length || targets.length>16) throw new Error();
    const values:string[]=[];
    for (const value of targets) {
     if (typeof value!=='string' || value.length>512 || !safeRelative(value) || (!opts.baseUrl&&!isRelativePathTarget(value)) || hasParentAfterWildcard(value) || value.split('*').length>2 ||
         value.includes('*')&&!alias.includes('*')) throw new Error();
     const absolute=path.posix.resolve(base,value);
     if (!inside(absolute)) throw new Error();
     values.push(absolute);
    }
    aliases.push(alias); mapped[alias]=values;
   }
   const resolutionKind=typeof resolution==='string'&&resolution.toLowerCase()==='bundler'?ts.ModuleResolutionKind.Bundler:ts.ModuleResolutionKind.Node10;
   const options:ts.CompilerOptions={...defaults,moduleResolution:resolutionKind,
    module:resolutionKind===ts.ModuleResolutionKind.Bundler?ts.ModuleKind.ESNext:ts.ModuleKind.CommonJS};
   if (typeof opts.baseUrl==='string') options.baseUrl=base;
   if (aliases.length) { options.paths=mapped; if (!options.baseUrl) options.pathsBasePath=directory; }
   configs.set(directory,{options,aliases,valid:true});
  } catch { incomplete=true; configs.set(directory,invalid); }
 }
 const configFor=(from:string):Config|undefined=>{
  let dir=path.posix.dirname(ROOT+'/'+from);
  while (inside(dir)) { const config=configs.get(dir); if(config)return config; if(dir===ROOT)break;dir=path.posix.dirname(dir); }
  return undefined;
 };
 const host:ts.ModuleResolutionHost={
  fileExists:name=>sources.has(path.posix.normalize(name)),
  readFile:name=>sources.get(path.posix.normalize(name)),
  directoryExists:name=>dirs.has(path.posix.normalize(name)),
  realpath:name=>path.posix.normalize(name),
  useCaseSensitiveFileNames:true,
 };
 const aliasMatches=(alias:string,spec:string):boolean=>{
  const star=alias.indexOf('*');
  return star<0?alias===spec:spec.startsWith(alias.slice(0,star))&&spec.endsWith(alias.slice(star+1))&&spec.length>=alias.length-1;
 };
 return {
  host, incomplete,
  optionsFor:from=>configFor(from)?.options??defaults,
  resolve:(from,spec)=>{
   if(namedOnly)return {incomplete:true};
   if (!SOURCE.test(from) || !safeRelative(from) || path.posix.normalize(from)!==from || from.startsWith('../') ||
       !spec || spec.length>1024 || spec.includes('\\') || spec.includes('\0') || spec.startsWith('/') || /^[a-z]:/i.test(spec)) return {incomplete:true};
   const config=configFor(from);
   if (config&&!config.valid) return {incomplete:true};
   const relative=spec.startsWith('.'), explicit=!!config?.aliases.some(alias=>aliasMatches(alias,spec));
   if (!relative&&!explicit&&!config?.options.baseUrl) return {incomplete:false};
   const resolved=ts.resolveModuleName(spec,ROOT+'/'+from,config?.options??defaults,host).resolvedModule?.resolvedFileName;
   if (!resolved || !inside(resolved) || !sources.has(resolved)) return {incomplete:relative||explicit};
   // Directory imports can be redirected by an unrecorded package.json. Only
   // accept index files when the relative specifier explicitly names that file.
   if (/\/index\.(?:tsx?|jsx?)$/i.test(resolved)) {
    const direct=relative?path.posix.resolve(path.posix.dirname(ROOT+'/'+from),spec).replace(/\.(?:tsx?|jsx?)$/i,''):'';
    if (direct!==resolved.replace(/\.(?:tsx?|jsx?)$/i,'')) return {incomplete:true};
   }
   return {path:resolved.slice(ROOT.length+1),incomplete:false};
  }
 };
}
