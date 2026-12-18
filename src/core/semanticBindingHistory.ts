import * as path from 'path';
import * as ts from 'typescript';
import { createHash } from 'crypto';
import { SemanticBindingAnalysis, SemanticBindingEvidence } from './changeImpactTypes';
import { HISTORICAL_TS_CONFIG, HISTORICAL_TS_CONFIG_FILE, HISTORICAL_PACKAGE_JSON, historicalTsResolver } from './historicalTsResolution';
import { historicalWorkspaceImportClassifier, resolveHistoricalTsExtends } from './historicalTsInheritance';
import { historicalTsProject } from './historicalTsProject';

const ROOT='/parallax-history';
const SOURCE=/\.(?:ts|tsx|js|jsx)$/i;
const MAX_FILES=75,MAX_BYTES=1024*1024,MAX_ITEMS=100000,MAX_BINDINGS=200;
const MAX_REEXPORT_HOPS=4;
type Declaration={name:string;kind:string;fingerprint:string;bodyFingerprint?:string;line:number;column:number;contentHash:string};
type Binding={consumer:string;consumerHash:string;localName:string;typeOnly:boolean;line:number;declaration:Declaration};
const digest=(text:string)=>createHash('sha256').update(text,'utf8').digest('hex');
const unavailable=():SemanticBindingAnalysis=>({status:'unavailable',entries:[]});
const key=(b:Binding)=>JSON.stringify([b.consumer,b.localName,b.typeOnly]);
const relativeImport=(name:string)=>/^\.{1,2}\//.test(name);
const bareImport=(name:string)=>!!name&&name.length<=1024&&!/^(?:[./\\]|[a-z]:)/i.test(name)&&!/[\\\0]/.test(name);
const matchesAlias=(alias:string,name:string)=>{
 const star=alias.indexOf('*');
 return star<0?alias===name:name.startsWith(alias.slice(0,star))&&name.endsWith(alias.slice(star+1))&&name.length>=alias.length-1;
};

/** Read alias names for discovery only. The project resolver validates every
 * actual resolution, including inherited options and competing file paths. */
function configuredAliasNames(files:Record<string,string>,config:string):string[]|undefined{
 const seen=new Set<string>();let selected:string[]|undefined;
 while(!seen.has(config)&&seen.size<8&&Object.hasOwn(files,config)){
  seen.add(config);const text=files[config]!;if(Buffer.byteLength(text)>128*1024)return undefined;
  const parsed=ts.parseConfigFileTextToJson(config,text);
  const raw=parsed.config as {compilerOptions?:{paths?:unknown};extends?:unknown}|undefined;
  if(parsed.error||!raw||typeof raw!=='object'||Array.isArray(raw)||raw.compilerOptions!==undefined&&
   (!raw.compilerOptions||typeof raw.compilerOptions!=='object'||Array.isArray(raw.compilerOptions)))return undefined;
  const paths=raw.compilerOptions?.paths;
  if(paths!==undefined){
   if(!paths||typeof paths!=='object'||Array.isArray(paths))return undefined;
   const names=Object.keys(paths);
   if(names.length>128||names.some(name=>!name||name.length>256||name.startsWith('.')||name.startsWith('/')||name.split('*').length>2))return undefined;
   if(selected===undefined)selected=names;
  }
  const parent=raw.extends;
  if(parent===undefined)return selected??[];
  const resolved=resolveHistoricalTsExtends(files,config,parent);if(!resolved)return undefined;
  config=resolved;
 }
 return undefined;
}

/** Project resolution files contain flattened inherited compiler options. */
function hasOutputLayout(project:NonNullable<ReturnType<typeof historicalTsProject>>):boolean{
 for(const [name,text] of Object.entries(project.resolutionFiles))if(HISTORICAL_TS_CONFIG.test(name)){
  const parsed=ts.parseConfigFileTextToJson(name,text);
  const options=parsed.config?.compilerOptions as {rootDir?:unknown;outDir?:unknown}|undefined;
  if(parsed.error||options?.rootDir!==undefined||options?.outDir!==undefined)return true;
 }
 return false;
}

/** An invalid project cannot supply evidence. Determine whether its recorded
 * paths could compete for this target, conservatively treating unknown
 * inheritance or malformed mappings as potentially relevant. */
function couldAliasTarget(files:Record<string,string>,config:string,spec:string,target:string):boolean{
 const seen=new Set<string>();
 let paths:Record<string,unknown>|undefined,pathsDirectory:string|undefined,base:string|undefined;
 while(true){
  if(seen.has(config)||seen.size>=8||!Object.hasOwn(files,config))return true;
  seen.add(config);const text=files[config]!;if(Buffer.byteLength(text)>128*1024)return true;
  const parsed=ts.parseConfigFileTextToJson(config,text);
  const raw=parsed.config as {compilerOptions?:{paths?:unknown;baseUrl?:unknown};extends?:unknown}|undefined;
  if(parsed.error||!raw||typeof raw!=='object'||Array.isArray(raw))return true;
  const options=raw.compilerOptions;
  if(options!==undefined&&(!options||typeof options!=='object'||Array.isArray(options)))return true;
  if(paths===undefined&&options?.paths!==undefined){
   if(!options.paths||typeof options.paths!=='object'||Array.isArray(options.paths))return true;
   paths=options.paths as Record<string,unknown>;pathsDirectory=path.posix.dirname(config);
  }
  if(base===undefined&&options?.baseUrl!==undefined){
   if(typeof options.baseUrl!=='string'||/[\\:\0]/.test(options.baseUrl)||path.posix.isAbsolute(options.baseUrl))return true;
   base=path.posix.normalize(path.posix.join(path.posix.dirname(config),options.baseUrl));
   if(base==='..'||base.startsWith('../'))return true;
  }
  if(raw.extends===undefined)break;
  const parent=raw.extends;
  const resolved=resolveHistoricalTsExtends(files,config,parent);if(!resolved)return true;
  config=resolved;
 }
 if(!paths||!pathsDirectory)return true;
 const stem=(name:string)=>name.replace(/(?:\.d)?\.(?:tsx?|jsx?)$/i,'');
 const mayMatch=(directory:string,substitution:string)=>{
  const candidate=path.posix.normalize(path.posix.join(directory,substitution));
  return stem(candidate)===stem(target)||stem(path.posix.join(candidate,'index'))===stem(target);
 };
 if(base!==undefined&&mayMatch(base,spec))return true; // TypeScript can fall back to baseUrl.
 let matched=false;
 for(const [alias,targets] of Object.entries(paths)){
  if(!matchesAlias(alias,spec))continue;
  matched=true;
  if(alias.split('*').length>2||!Array.isArray(targets)||!targets.length||targets.length>16)return true;
  const star=alias.indexOf('*'),capture=star<0?'':spec.slice(star,spec.length-(alias.length-star-1));
  for(const value of targets){
   if(typeof value!=='string'||value.length>512||/[\\:\0]/.test(value)||path.posix.isAbsolute(value)||
    value.split('*').length>2||value.includes('*')&&star<0)return true;
   const substituted=value.replace('*',()=>capture);
   if(mayMatch(base??pathsDirectory,substituted))return true;
  }
 }
 return !matched;
}

function projectBindings(files:Record<string,string>,target:string,anchor=target):{items:Map<string,Binding>;incomplete:boolean;uniqueConsumers:Set<string>;exportedNames:Set<string>}|undefined{
 if(Object.keys(files).some(name=>/\.(?:mts|cts|mjs|cjs)$/i.test(name)))return undefined;
 const entries=Object.entries(files).filter(([name])=>SOURCE.test(name)||HISTORICAL_TS_CONFIG_FILE.test(name)||HISTORICAL_PACKAGE_JSON.test(name));
 // JavaScript inclusion and output-directory rules remain outside the bounded model.
 if(entries.some(([name])=>/\.(?:js|jsx)$/i.test(name)||name.split('/').some(part=>part.startsWith('.')||/^(?:node_modules|bower_components|jspm_packages)$/i.test(part))))return undefined;
 if(!SOURCE.test(target)||!Object.hasOwn(files,target)||entries.length>MAX_FILES||
  entries.reduce((sum,[,text])=>sum+Buffer.byteLength(text),0)>MAX_BYTES||
  entries.some(([name])=>name.includes('\\')||name.includes('\0')||path.posix.isAbsolute(name)||path.posix.normalize(name)!==name||name.startsWith('../')))return undefined;
 const project=historicalTsProject(files,anchor);if(!project)return undefined;
 const externalTarget=!project.sourceFiles.includes(target);
 if(externalTarget){
  // A direct source bridge must be valid in both projects. An inherited
  // output layout on the target can redirect imports to generated files too.
  const targetProject=historicalTsProject(files,target);
  if(!targetProject||!targetProject.sourceFiles.includes(target)||hasOutputLayout(targetProject)||hasOutputLayout(project))return undefined;
  // Reference-bearing projects may use this source-only bridge only for a
  // directly referenced composite project and an explicitly selected root.
  // We never synthesize declaration outputs or follow transitive references.
  if(project.references.length){
   const owner=Object.keys(files).filter(name=>HISTORICAL_TS_CONFIG.test(name)&&
    (path.posix.dirname(name)==='.'||target.startsWith(path.posix.dirname(name)+'/')))
    .sort((a,b)=>b.length-a.length)[0];
   if(!owner||!project.references.includes(owner))return undefined;
   const referenced=historicalTsProject(files,target);
   if(!referenced||!referenced.rootFiles.includes(target))return undefined;
   for(const [name,text] of Object.entries(referenced.resolutionFiles))if(HISTORICAL_TS_CONFIG.test(name)){
    const options=(ts.parseConfigFileTextToJson(name,text).config as {compilerOptions?:{rootDir?:unknown;outDir?:unknown}}|undefined)?.compilerOptions;
    if(options?.rootDir!==undefined||options?.outDir!==undefined)return undefined;
   }
  }
  // An explicit rootDir may make an out-of-project source illegal to
  // compile. Its emit boundaries are outside this source-only bridge.
  // A consumer project can import a recorded source directly. Restrict this
  // bridge to standalone declarations whose exports do not depend on another
  // project's module or ambient declaration resolution.
  const text=files[target];if(text===undefined)return undefined;
  const parsed=ts.createSourceFile(target,text,ts.ScriptTarget.Latest,true);
  const references=ts.preProcessFile(text,true,false);
  if(!ts.isExternalModule(parsed)||references.importedFiles.length||references.referencedFiles.length||references.typeReferenceDirectives.length||
   references.libReferenceDirectives.length||references.isLibFile||parsed.statements.some(statement=>
    ts.isImportDeclaration(statement)||ts.isImportEqualsDeclaration(statement)||ts.isExportDeclaration(statement)||
    ts.isExportAssignment(statement)||ts.isModuleDeclaration(statement)))return undefined;
 }
 for(const [name,text] of Object.entries(project.resolutionFiles))if(HISTORICAL_TS_CONFIG.test(name)){
  const parsed=ts.parseConfigFileTextToJson(name,text);
  if(parsed.error||parsed.config?.compilerOptions?.outDir!==undefined)return undefined;
 }
 const resolver=historicalTsResolver(project.resolutionFiles);if(resolver.incomplete)return undefined;
 let projectAliases:string[]=[];
 if(externalTarget){
  const config=Object.entries(project.resolutionFiles).find(([name])=>HISTORICAL_TS_CONFIG.test(name));
  if(config){
   const parsed=JSON.parse(config[1]) as {compilerOptions?:{paths?:Record<string,unknown>}};
   projectAliases=Object.keys(parsed.compilerOptions?.paths??{});
  }
 }
 const sources=new Map(project.sourceFiles.map(name=>[ROOT+'/'+name,files[name]!]));
 if(externalTarget)sources.set(ROOT+'/'+target,files[target]!);
 // Exact consumer text can witness a move only when no other recorded
 // project source has the same content at this endpoint.
 const sourceHashes=new Map<string,string>(),hashCounts=new Map<string,number>();
 for(const [name,text] of sources){
  const hash=digest(text);sourceHashes.set(name,hash);hashCounts.set(hash,(hashCounts.get(hash)??0)+1);
 }
 const uniqueConsumers=new Set([...hashCounts].filter(([,count])=>count===1).map(([hash])=>hash));
 const resolveInProject=(from:string,spec:string)=>{
  const result=resolver.resolve(from,spec);
  if(externalTarget&&result.path===target&&!relativeImport(spec)&&!projectAliases.some(alias=>matchesAlias(alias,spec)))
   return {incomplete:true};
  return result.path&&!sources.has(ROOT+'/'+result.path)?{incomplete:true}:result;
 };
 const dirs=new Set<string>([ROOT,'/']);
 for(const name of sources.keys()){let dir=path.posix.dirname(name);while(!dirs.has(dir)){dirs.add(dir);dir=path.posix.dirname(dir);}}
 const normalize=(name:string)=>path.posix.normalize(name);
 const host:ts.CompilerHost={
  getSourceFile:(name,version)=>{const text=sources.get(normalize(name));return text===undefined?undefined:ts.createSourceFile(name,text,version,true);},
  getDefaultLibFileName:()=>ROOT+'/__no_lib__.d.ts',writeFile:()=>{throw new Error('Historical analysis is read only');},
  getCurrentDirectory:()=>ROOT,getDirectories:()=>[],directoryExists:name=>dirs.has(normalize(name)),
  fileExists:name=>sources.has(normalize(name)),readFile:name=>sources.get(normalize(name)),getCanonicalFileName:normalize,
  useCaseSensitiveFileNames:()=>true,getNewLine:()=>'\n',realpath:normalize,
  resolveModuleNames:(names,containing)=>names.map(name=>{
   const from=containing.slice(ROOT.length+1),resolved=resolveInProject(from,name);
   return resolved.path?ts.resolveModuleName(name,containing,resolver.optionsFor(from),resolver.host).resolvedModule:undefined;
  }),
 };
 const options:ts.CompilerOptions={noLib:true,noEmit:true,allowJs:true,checkJs:false,skipLibCheck:true,
  target:ts.ScriptTarget.Latest,module:ts.ModuleKind.CommonJS,moduleResolution:ts.ModuleResolutionKind.Node10,jsx:ts.JsxEmit.Preserve};
 try{
  const program=ts.createProgram(project.rootFiles.map(name=>ROOT+'/'+name),options,host),checker=program.getTypeChecker();
  const source=program.getSourceFile(ROOT+'/'+target),module=source&&checker.getSymbolAtLocation(source);
  // A potential consumer can be excluded by its project selectors and never
  // enter the program. In that case there is no cross-project witness.
  if(externalTarget&&!source)return {items:new Map(),incomplete:false,uniqueConsumers,exportedNames:new Set()};
  if(!source||!module||program.getSyntacticDiagnostics(source).length)return undefined;
  const targetHash=digest(source.text);
  const canonical=(symbol:ts.Symbol)=>checker.getExportSymbolOfSymbol(symbol.flags&ts.SymbolFlags.Alias?checker.getAliasedSymbol(symbol):symbol);
  const exports=new Map<ts.Symbol,Declaration>();const targetNames=new Map<string,{symbol:ts.Symbol;typeOnly:boolean}>();
  const bodyCounts=new Map<string,number>();let incomplete=false;
  const moduleExports=checker.getExportsOfModule(module);
  const exportedNames=new Set(moduleExports.map(symbol=>symbol.name));
  for(const symbol of moduleExports){
   const resolved=canonical(symbol),declarations=resolved.declarations??[];
   if(declarations.length!==1||declarations[0]!.getSourceFile()!==source){incomplete=true;continue;}
   const node=declarations[0]!;
   let kind:string|undefined,name:ts.DeclarationName|undefined,prefix='';
   if(ts.isFunctionDeclaration(node)){kind='function';name=node.name;}
   else if(ts.isClassDeclaration(node)){kind='class';name=node.name;}
   else if(ts.isInterfaceDeclaration(node)){kind='interface';name=node.name;}
   else if(ts.isTypeAliasDeclaration(node)){kind='type';name=node.name;}
   else if(ts.isEnumDeclaration(node)){kind='enum';name=node.name;}
   else if(ts.isVariableDeclaration(node)&&ts.isVariableDeclarationList(node.parent)&&ts.isVariableStatement(node.parent.parent)&&
    node.parent.parent.parent===source){kind='variable';name=node.name;prefix=String(node.parent.flags&ts.NodeFlags.BlockScoped)+':';}
   const namedDefault=symbol.name==='default'&&(ts.isFunctionDeclaration(node)||ts.isClassDeclaration(node))&&
    !!ts.getModifiers(node)?.some(modifier=>modifier.kind===ts.SyntaxKind.DefaultKeyword);
   if(!kind||!name||!ts.isIdentifier(name)||(!namedDefault&&name.text!==symbol.name)){incomplete=true;continue;}
   const start=node.getStart(source),nameStart=name.getStart(source),text=source.text;
   const fingerprint=createHash('sha256').update(JSON.stringify([prefix,text.slice(start,nameStart),text.slice(name.end,node.end)])).digest('hex');
   const position=source.getLineAndCharacterOfPosition(nameStart);
   // A function body can remain stable through a signature change. Count
   // all exported bodies before accepting this weaker continuity signal.
   const bodyFingerprint=ts.isFunctionDeclaration(node)&&node.body&&node.body.statements.length>0?
    digest(node.body.getText(source)):undefined;
   if(bodyFingerprint)bodyCounts.set(bodyFingerprint,(bodyCounts.get(bodyFingerprint)??0)+1);
   exports.set(resolved,{name:name.text,kind,fingerprint,bodyFingerprint,line:position.line+1,column:position.character+1,contentHash:targetHash});
   // The declaration can be a value-bearing class even when its exported
   // alias is restricted by "export type" or an inline "type" modifier.
   targetNames.set(symbol.name,{symbol:resolved,typeOnly:!!symbol.declarations?.some(ts.isTypeOnlyExportDeclaration)});
  }
  for(const declaration of exports.values()){
   if(declaration.bodyFingerprint&&bodyCounts.get(declaration.bodyFingerprint)!==1)delete declaration.bodyFingerprint;
  }
  const items=new Map<string,Binding>(),ambiguous=new Set<string>();let visited=0;
  type Reexport={symbol:ts.Symbol;typeOnly:boolean;path?:string;name:string};
  type Barrel={named:Map<string,Reexport>;stars:{path:string;typeOnly:boolean;symbols:Map<string,ts.Symbol>}[];exports:Map<string,ts.Symbol>};
  const barrels=new Map<string,Barrel|undefined>();
  const readBarrel=(name:string):Barrel|undefined=>{
   if(barrels.has(name))return barrels.get(name);
   const file=program.getSourceFile(ROOT+'/'+name);
   if(!file||program.getSyntacticDiagnostics(file).length){barrels.set(name,undefined);return undefined;}
   const result:Barrel={named:new Map(),stars:[],exports:new Map()};
   const conflicts=program.getSemanticDiagnostics(file).filter(d=>[2300,2305,2308,2323,2459,2484,2498].includes(d.code));
   const fileSymbol=checker.getSymbolAtLocation(file);
   if(!fileSymbol){barrels.set(name,undefined);return undefined;}
   for(const symbol of checker.getExportsOfModule(fileSymbol)){
    if(++visited>MAX_ITEMS){barrels.set(name,undefined);return undefined;}
    result.exports.set(symbol.name,canonical(symbol));
   }
   for(const statement of file.statements){
    if(++visited>MAX_ITEMS){barrels.set(name,undefined);return undefined;}
    if(!ts.isExportDeclaration(statement)||!statement.moduleSpecifier)continue;
    if(!ts.isStringLiteral(statement.moduleSpecifier)){
     barrels.set(name,undefined);return undefined;
    }
    const resolved=resolveInProject(name,statement.moduleSpecifier.text);
    if(!statement.exportClause){
     // Wildcard names are never inferred from syntax. Require a resolved module,
     // a conflict-free barrel and the checker's exported symbols for this edge.
     const moduleSymbol=checker.getSymbolAtLocation(statement.moduleSpecifier);
     if(!resolved.path||!moduleSymbol||conflicts.length){barrels.set(name,undefined);return undefined;}
     const symbols=new Map<string,ts.Symbol>();
     for(const symbol of checker.getExportsOfModule(moduleSymbol)){
      if(++visited>MAX_ITEMS){barrels.set(name,undefined);return undefined;}
      if(symbol.name!=='default')symbols.set(symbol.name,canonical(symbol));
     }
     result.stars.push({path:resolved.path,typeOnly:statement.isTypeOnly,symbols});
     continue;
    }
    if(!ts.isNamedExports(statement.exportClause)){barrels.set(name,undefined);return undefined;}
    for(const specifier of statement.exportClause.elements){
     if(++visited>MAX_ITEMS){barrels.set(name,undefined);return undefined;}
     const start=specifier.getStart(file),end=specifier.end,symbol=checker.getSymbolAtLocation(specifier.name);
     if(!symbol||result.named.has(specifier.name.text)||conflicts.some(d=>d.start!==undefined&&d.start<end&&d.start+(d.length??0)>start)){
      barrels.set(name,undefined);return undefined;
     }
     result.named.set(specifier.name.text,{symbol:canonical(symbol),typeOnly:statement.isTypeOnly||specifier.isTypeOnly,
      path:resolved.path,name:(specifier.propertyName??specifier.name).text});
    }
   }
   barrels.set(name,result);return result;
  };
  // The checker resolves aliases transitively. Verify every intermediate edge,
  // including a unique wildcard source, before accepting its final symbol.
  const resolveReexport=(name:string,exported:string,seen:Set<string>,hops:number):{symbol:ts.Symbol;typeOnly:boolean}|undefined=>{
   if(name===target){
    return targetNames.get(exported);
   }
   if(hops>=MAX_REEXPORT_HOPS||seen.has(name))return undefined;
   const barrel=readBarrel(name);if(!barrel)return undefined;
   const named=barrel.named.get(exported),stars=barrel.stars.filter(star=>star.symbols.has(exported));
   // Explicit and wildcard exports can shadow each other. Withhold even when
   // the checker selects one, since the other edge can change independently.
   if(stars.length>1||named&&stars.length)return undefined;
   const star=stars[0],edge=named??(star?{symbol:star.symbols.get(exported)!,typeOnly:star.typeOnly,path:star.path,name:exported}:undefined);
   if(edge&&barrel.exports.get(exported)!==edge.symbol)return undefined;
   if(!edge?.path)return undefined;
   const nextSeen=new Set(seen);nextSeen.add(name);
   const next=resolveReexport(edge.path,edge.name,nextSeen,hops+1);
   return next&&next.symbol===edge.symbol?{symbol:next.symbol,typeOnly:edge.typeOnly||next.typeOnly}:undefined;
  };
  // A conflicting barrel can make the checker select a different declaration
  // before resolveReexport is reached. Syntax here only identifies a coverage
  // gap. It never supplies identity evidence on its own.
  const mayReferenceTarget=(name:string,exported:string,seen:Set<string>,hops:number):boolean=>{
   if(name===target)return true;
   if(hops>=MAX_REEXPORT_HOPS||seen.has(name))return false;
   const file=program.getSourceFile(ROOT+'/'+name);if(!file)return false;
   const nextSeen=new Set(seen);nextSeen.add(name);
   for(const statement of file.statements){
    if(++visited>MAX_ITEMS)return true;
    if(!ts.isExportDeclaration(statement)||!statement.moduleSpecifier||!ts.isStringLiteral(statement.moduleSpecifier))continue;
    const clause=statement.exportClause;
    if(clause&&!ts.isNamedExports(clause))continue;
    const names=clause?clause.elements:exported==='default'?[]:[undefined];
    for(const item of names){
     if(++visited>MAX_ITEMS)return true;
     if(item&&item.name.text!==exported)continue;
     const resolved=resolveInProject(name,statement.moduleSpecifier.text);
     if(!resolved.path)continue;
     if(mayReferenceTarget(resolved.path,item?(item.propertyName??item.name).text:exported,nextSeen,hops+1))return true;
    }
   }
   return false;
  };
  for(const file of program.getSourceFiles()){
   if(!sources.has(normalize(file.fileName)))continue;
   if(program.getSyntacticDiagnostics(file).length){incomplete=true;continue;}
   const consumer=file.fileName.slice(ROOT.length+1);
   const consumerHash=sourceHashes.get(normalize(file.fileName))!;
   let conflicts:readonly ts.Diagnostic[]|undefined;
   type ImportedName={name:ts.Identifier;declaration:ts.Node;typeOnly:boolean};
   const importedNames=(clause:ts.ImportClause):ImportedName[]=>{
    const names:ImportedName[]=[];
    if(clause.name)names.push({name:clause.name,declaration:clause,typeOnly:clause.isTypeOnly});
    const bindings=clause.namedBindings;
    if(bindings&&ts.isNamedImports(bindings))for(const item of bindings.elements)
     names.push({name:item.name,declaration:item,typeOnly:clause.isTypeOnly||item.isTypeOnly});
    if(bindings&&ts.isNamespaceImport(bindings))names.push({name:bindings.name,declaration:bindings,typeOnly:clause.isTypeOnly});
    return names;
   };
   const localCounts=new Map<string,number>();
   for(const statement of file.statements)if(ts.isImportDeclaration(statement)&&statement.importClause)
    for(const item of importedNames(statement.importClause))localCounts.set(item.name.text,(localCounts.get(item.name.text)??0)+1);
   for(const statement of file.statements){
    if(++visited>MAX_ITEMS)return undefined;
    if(!ts.isImportDeclaration(statement)||!statement.importClause||!ts.isStringLiteral(statement.moduleSpecifier))continue;
    const resolvedImport=resolveInProject(consumer,statement.moduleSpecifier.text);
    incomplete||=resolvedImport.incomplete;
    if(!resolvedImport.path)continue;
    // A consumer may import through barrels owned by its own project.
    // resolveInProject restricts sources to that project and the standalone
    // target; resolveReexport verifies every named or wildcard edge and symbol.
    for(const specifier of importedNames(statement.importClause)){
     // Namespace imports do not identify one exported declaration.
     if(ts.isNamespaceImport(specifier.declaration))continue;
     if(++visited>MAX_ITEMS)return undefined;
     const imported=ts.isImportSpecifier(specifier.declaration)?(specifier.declaration.propertyName??specifier.declaration.name).text:'default';
     const symbol=checker.getSymbolAtLocation(specifier.name);
     if(!symbol){if(mayReferenceTarget(resolvedImport.path,imported,new Set(),0))incomplete=true;continue;}
     const resolvedSymbol=canonical(symbol),declaration=exports.get(resolvedSymbol);
     if(!declaration){if(mayReferenceTarget(resolvedImport.path,imported,new Set(),0))incomplete=true;continue;}
     // A duplicate local declaration can leave the checker holding an alias
     // symbol even though the import conflicts with another declaration.
     conflicts??=program.getSemanticDiagnostics(file).filter(d=>[2300,2440,2395,2451,2484].includes(d.code));
     const start=specifier.name.getStart(file),end=specifier.name.end;
     if(localCounts.get(specifier.name.text)!==1||symbol.declarations?.length!==1||symbol.declarations[0]!==specifier.declaration||
      conflicts.some(d=>d.start!==undefined&&d.start<end&&d.start+(d.length??0)>start)){
      incomplete=true;continue;
     }
     const reexport=resolveReexport(resolvedImport.path,imported,new Set<string>(),0);
     if(!reexport||reexport.symbol!==resolvedSymbol||reexport.typeOnly&&!specifier.typeOnly){incomplete=true;continue;}
     const position=file.getLineAndCharacterOfPosition(specifier.name.getStart(file));
     const binding={consumer,consumerHash,localName:specifier.name.text,typeOnly:specifier.typeOnly,line:position.line+1,declaration};
     const id=key(binding);if(ambiguous.has(id))continue;
     if(items.has(id)){incomplete=true;items.delete(id);ambiguous.add(id);continue;}
     if(items.size>=MAX_BINDINGS)return undefined;
     items.set(id,binding);
    }
   }
  }
  return {items,incomplete,uniqueConsumers,exportedNames};
 }catch{return undefined;}
}

/** Include source imports and local re-exports from independently configured projects.
 * Each consumer is checked using its own recorded configuration. Project
 * reference output redirects and package-based resolution remain unsupported.
 */
function bindings(files:Record<string,string>,target:string):ReturnType<typeof projectBindings>{
 const primary=projectBindings(files,target);if(!primary)return undefined;
 const configs=Object.keys(files).filter(name=>HISTORICAL_TS_CONFIG.test(name)).sort();
 if(configs.length<2)return primary;
 const byDepth=[...configs].sort((a,b)=>b.length-a.length);
 const owner=(name:string)=>byDepth.find(config=>{
  const directory=path.posix.dirname(config);return directory==='.'||name.startsWith(directory+'/');
 });
 const targetOwner=owner(target),candidates=new Map<string,string[]>(),relativeCandidates=new Set<string>();
 const classifyWorkspaceImport=historicalWorkspaceImportClassifier(files);
 const aliasNames=new Map<string,string[]|undefined>(),unknownAliasCandidates=new Set<string>();
 const aliasesFor=(config:string)=>{
  if(!aliasNames.has(config))aliasNames.set(config,configuredAliasNames(files,config));
  return aliasNames.get(config);
 };
 const stem=(name:string)=>name.replace(/(?:\.d)?\.(?:tsx?|jsx?)$/i,'');
 // Inspect potential direct imports before parsing another project. Alias
 // names are discovery hints only and never establish a binding.
 for(const [name,text] of Object.entries(files)){
  if(!/\.(?:ts|tsx)$/i.test(name))continue;
  const config=owner(name);if(!config||config===targetOwner)continue;
  const imports=ts.preProcessFile(text,true,false).importedFiles;
  let possible=false;
  for(const item of imports){
   if(relativeImport(item.fileName)){
    const candidate=path.posix.normalize(path.posix.join(path.posix.dirname(name),item.fileName));
    if(stem(candidate)===stem(target)||stem(path.posix.join(candidate,'index'))===stem(target)){
     possible=true;relativeCandidates.add(config);
    }
   }else{
    const aliases=aliasesFor(config);
    // Unknown inheritance may hide a competing paths mapping. A bare
    // import cannot safely be classified as unrelated in this project.
    if(!aliases){if(bareImport(item.fileName)){unknownAliasCandidates.add(config);possible=true;}}
    else if(aliases.some(alias=>matchesAlias(alias,item.fileName)))possible=true;
    else{
     const workspace=classifyWorkspaceImport(item.fileName);
     // Package entry points are not modeled. A workspace package import that
     // could reach the target prevents a complete rename claim.
     if(workspace.kind==='unknown'||workspace.kind==='workspace'&&
      (!workspace.directory||target.startsWith(workspace.directory+'/')))primary.incomplete=true;
    }
   }
  }
  if(!possible)continue;
  const names=candidates.get(config)??[];names.push(name);candidates.set(config,names);
 }
 // Bound config parsing separately from the number of contributing projects.
 if(candidates.size>8){primary.incomplete=true;return primary;}
 let contributing=0;
 for(const [config,possibleConsumers] of candidates){
  const potentiallyRelevant=()=>relativeCandidates.has(config)||unknownAliasCandidates.has(config)||possibleConsumers.some(name=>
   ts.preProcessFile(files[name]!,true,false).importedFiles.some(item=>
    !relativeImport(item.fileName)&&aliasesFor(config)?.some(alias=>matchesAlias(alias,item.fileName))&&
    couldAliasTarget(files,config,item.fileName,target)));
  const directory=path.posix.dirname(config),anchor=path.posix.join(directory,'__parallax_anchor__.ts');
  const project=historicalTsProject(files,anchor);
  if(!project){if(potentiallyRelevant())primary.incomplete=true;continue;}
  if(project.sourceFiles.includes(target))continue;
  const resolver=historicalTsResolver(project.resolutionFiles);
  if(resolver.incomplete){if(potentiallyRelevant())primary.incomplete=true;continue;}
  let uncertainTarget=false,importsTarget=false;
  for(const name of possibleConsumers){
   const imports=ts.preProcessFile(files[name]!,true,false).importedFiles;
   for(const item of imports){
    if(!(relativeImport(item.fileName)||aliasesFor(config)?.some(alias=>matchesAlias(alias,item.fileName))))continue;
    const resolved=resolver.resolve(name,item.fileName);
    if(resolved.incomplete){
     const candidate=path.posix.normalize(path.posix.join(path.posix.dirname(name),item.fileName));
     if(relativeImport(item.fileName)?stem(candidate)===stem(target)||stem(path.posix.join(candidate,'index'))===stem(target):
      couldAliasTarget(files,config,item.fileName,target))uncertainTarget=true;
    }
    if(resolved.path===target)importsTarget=true;
   }
  }
  if(uncertainTarget)primary.incomplete=true;
  if(!importsTarget){if(unknownAliasCandidates.has(config)||uncertainTarget)primary.incomplete=true;continue;}
  if(++contributing>3){primary.incomplete=true;break;}
  const external=projectBindings(files,target,anchor);
  if(!external){primary.incomplete=true;continue;}
  primary.incomplete||=external.incomplete;
  for(const [id,binding] of external.items){
   if(primary.items.has(id)||primary.items.size>=MAX_BINDINGS){primary.incomplete=true;primary.items.delete(id);continue;}
   primary.items.set(id,binding);
  }
 }
 // A consumer move requires unique text across the entire recorded inventory,
 // including independently configured projects.
 const counts=new Map<string,number>();
 for(const [name,text] of Object.entries(files))if(/\.(?:ts|tsx)$/i.test(name)){
  const hash=digest(text);counts.set(hash,(counts.get(hash)??0)+1);
 }
 primary.uniqueConsumers=new Set([...counts].filter(([,count])=>count===1).map(([hash])=>hash));
 return primary;
}

/** Compare checker-resolved imports at two endpoints. This is evidence of
 * binding continuity, and cannot establish unique semantic identity. */
export function historicalSemanticBindings(before:Record<string,string>,after:Record<string,string>,target:string):SemanticBindingAnalysis{
 const a=bindings(before,target),b=bindings(after,target);if(!a||!b)return unavailable();
 let incomplete=a.incomplete||b.incomplete;
 const candidates:{old:Binding;next:Binding;relation:SemanticBindingEvidence['relation']}[]=[];
 const forward=new Map<string,Set<string>>(),reverse=new Map<string,Set<string>>();
 for(const [id,old] of a.items){
  const next=b.items.get(id);if(!next)continue;
  const x=old.declaration,y=next.declaration;if(x.kind!==y.kind)continue;
  const relation=x.name===y.name?'same-export-name':x.fingerprint===y.fingerprint?'rename-candidate':undefined;
  if(!relation){incomplete=true;continue;}
  const left=JSON.stringify([x.kind,x.name]),right=JSON.stringify([y.kind,y.name]);
  const f=forward.get(left)??new Set<string>();f.add(right);forward.set(left,f);
  const r=reverse.get(right)??new Set<string>();r.add(left);reverse.set(right,r);
  candidates.push({old,next,relation});
 }
 const entries:SemanticBindingEvidence[]=[];
 for(const {old,next,relation} of candidates){
  const x=old.declaration,y=next.declaration;
  if(forward.get(JSON.stringify([x.kind,x.name]))!.size!==1||reverse.get(JSON.stringify([y.kind,y.name]))!.size!==1){incomplete=true;continue;}
  entries.push({before:{name:x.name,line:x.line,column:x.column,contentHash:x.contentHash},after:{name:y.name,line:y.line,column:y.column,contentHash:y.contentHash},
   consumer:old.consumer,localName:old.localName,beforeImportLine:old.line,afterImportLine:next.line,
   beforeConsumerHash:old.consumerHash,afterConsumerHash:next.consumerHash,relation});
 }
 return {status:incomplete?'incomplete':'bounded',entries};
}

export interface SemanticHistoryEndpoint {
 /** Strictly increasing positions in the same recorded session. */
 sequence:number;
 /** Complete, policy-filtered historical project text supplied by the caller. */
 files:Record<string,string>;
 /** The observed declaration file at this endpoint, including a verified rename destination. */
 target:string;
}
export type SemanticContinuityBasis='same-binding'|'same-declaration'|'same-body'|'same-consumers';
export interface SemanticHistoryLineage {
 kind:string;
 /** One evidence basis per adjacent endpoint. Body and consumer matches are candidates. */
 basis:SemanticContinuityBasis[];
 versions:{sequence:number;path:string;name:string;line:number;column:number;contentHash:string}[];
 /** Paths and aliases identify the observed consumer at each endpoint. */
 witnesses:{consumer:string;consumerPaths:string[];localName:string;localNames:string[];typeOnly:boolean;contentHashes:string[];lines:number[];
  consumerBasis:('same-path'|'same-content'|'same-declarations')[]}[];
}

/** Find unique top-level declaration outlines for moved-consumer candidates.
 * Bodies may change. The outline is advisory and never establishes identity.
 */
function uniqueConsumerOutlines(files:Record<string,string>):Map<string,string>{
 const hashes=new Map<string,string>(),counts=new Map<string,number>();
 for(const [name,text] of Object.entries(files)){
  if(!/\.(?:ts|tsx)$/i.test(name)||/\.d\.ts$/i.test(name))continue;
  const source=ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true,/\.tsx$/i.test(name)?ts.ScriptKind.TSX:ts.ScriptKind.TS);
  const names:string[]=[];
  const add=(kind:string,node:ts.Identifier,modifiers:readonly ts.Modifier[]|undefined)=>{
   const exported=modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)??false;
   const defaulted=modifiers?.some(m=>m.kind===ts.SyntaxKind.DefaultKeyword)??false;
   names.push(JSON.stringify([kind,node.text,exported,defaulted]));
  };
  for(const statement of source.statements){
   if((ts.isFunctionDeclaration(statement)||ts.isClassDeclaration(statement)||ts.isInterfaceDeclaration(statement)||
    ts.isTypeAliasDeclaration(statement)||ts.isEnumDeclaration(statement))&&statement.name){
    add(ts.SyntaxKind[statement.kind],statement.name,ts.getModifiers(statement));
   }else if(ts.isVariableStatement(statement)){
    for(const declaration of statement.declarationList.declarations)if(ts.isIdentifier(declaration.name))
     add('variable',declaration.name,ts.getModifiers(statement));
   }
   if(names.length>128)break;
  }
  if(names.length<2||names.length>128||new Set(names).size!==names.length)continue;
  const hash=digest(JSON.stringify(names.sort()));hashes.set(name,hash);counts.set(hash,(counts.get(hash)??0)+1);
 }
 return new Map([...hashes].filter(([,hash])=>counts.get(hash)===1));
}
export interface SemanticHistoryResult {
 status:'bounded'|'incomplete'|'unavailable';
 lineages:SemanticHistoryLineage[];
}

/** Trace compiler-resolved imports through up to six recorded project states.
 * This is continuity evidence, not proof of identity. A stable consumer binding
 * must resolve at every endpoint; conflicting mappings are withheld. Changed
 * declaration text can also be traced through two independent consumers when
 * a named export is replaced in the same file.
 * Call from a bounded worker when processing untrusted historical source.
 */
export function historicalSemanticLineages(endpoints:readonly SemanticHistoryEndpoint[],isCancelled:()=>boolean=()=>false):SemanticHistoryResult {
 const none=():SemanticHistoryResult=>({status:'unavailable',lineages:[]});
 if(endpoints.length<2||endpoints.length>6||endpoints.some((e,i)=>!Number.isSafeInteger(e.sequence)||e.sequence<0||
  i>0&&e.sequence<=endpoints[i-1]!.sequence||typeof e.target!=='string'||!e.files||typeof e.files!=='object'))return none();
 const analyses:(ReturnType<typeof bindings>)[]=[];
 for(const endpoint of endpoints){if(isCancelled())return none();analyses.push(bindings(endpoint.files,endpoint.target));}
 if(analyses.some(a=>!a))return none();
 const maps=analyses.map(a=>a!.items);
 const outlines=new Map<number,Map<string,string>>();
 const outline=(index:number,path:string):string|undefined=>{
  if(!outlines.has(index))outlines.set(index,uniqueConsumerOutlines(endpoints[index]!.files));
  return outlines.get(index)!.get(path);
 };
 let incomplete=analyses.some(a=>a!.incomplete);
 const declarationId=(b:Binding)=>JSON.stringify([b.declaration.kind,b.declaration.name]);
 // A changed body cannot establish declaration identity. Two independently
 // recorded consumers can nevertheless support a weaker rename candidate.
 // Require stable local anchors and a removed/introduced export in one file.
 const consumerCandidates=maps.slice(1).map((right,index)=>{
  const witnesses=new Map<string,{path:string;before:string;after:string}[]>();
  if(endpoints[index]!.target!==endpoints[index+1]!.target)return new Set<string>();
  const left=maps[index]!;
  for(const [anchor,a] of left){
   const b=right.get(anchor);if(!b)continue;
   const x=a.declaration,y=b.declaration;
   if(x.kind!==y.kind||x.name===y.name||!analyses[index]!.exportedNames.has(x.name)||
    !analyses[index+1]!.exportedNames.has(y.name)||analyses[index+1]!.exportedNames.has(x.name)||
    analyses[index]!.exportedNames.has(y.name))continue;
   const id=JSON.stringify([x.kind,x.name,y.name]),list=witnesses.get(id)??[];
   list.push({path:a.consumer,before:a.consumerHash,after:b.consumerHash});witnesses.set(id,list);
  }
  const supported=new Set<string>();
  for(const [id,list] of witnesses)if(list.some((a,i)=>list.slice(i+1).some(b=>
   a.path!==b.path&&a.before!==b.before&&a.after!==b.after)))supported.add(id);
  return supported;
 });
 const evidenceBasis=(a:Binding,b:Binding,index:number):SemanticContinuityBasis|undefined=>{
  const x=a.declaration,y=b.declaration;
  if(x.kind!==y.kind)return undefined;
  if(endpoints[index-1]!.target===endpoints[index]!.target&&x.name===y.name)return 'same-binding';
  if(x.fingerprint===y.fingerprint)return 'same-declaration';
  if(x.kind==='function'&&x.bodyFingerprint&&x.bodyFingerprint===y.bodyFingerprint)return 'same-body';
  if(consumerCandidates[index-1]!.has(JSON.stringify([x.kind,x.name,y.name])))return 'same-consumers';
  return undefined;
 };
 // Prefer the same local import name. A changed alias is accepted only when
 // the remaining checker-resolved declaration has a unique match in both directions.
 const pairs:{forward:Map<string,Set<string>>;reverse:Map<string,Set<string>>;matches:Map<Binding,Binding>}[]=[];
 for(let i=1;i<maps.length;i++){
  const forward=new Map<string,Set<string>>(),reverse=new Map<string,Set<string>>(),matches=new Map<Binding,Binding>();
  const left=maps[i-1]!,right=maps[i]!;
  const edge=(a:Binding,b:Binding)=>{
   const x=declarationId(a),y=declarationId(b);
   const f=forward.get(x)??new Set<string>();f.add(y);forward.set(x,f);
   const r=reverse.get(y)??new Set<string>();r.add(x);reverse.set(y,r);
  };
  const record=(a:Binding,b:Binding)=>{
   edge(a,b);if(evidenceBasis(a,b,i))matches.set(a,b);else incomplete=true;
  };
  const movedConsumer=(a:Binding,b:Binding)=>{
   if(a.consumer===b.consumer||a.localName!==b.localName||a.typeOnly!==b.typeOnly)return false;
   if(a.consumerHash===b.consumerHash)return analyses[i-1]!.uniqueConsumers.has(a.consumerHash)&&analyses[i]!.uniqueConsumers.has(b.consumerHash);
   const previous=outline(i-1,a.consumer),next=outline(i,b.consumer);
   return !!previous&&previous===next;
  };
  for(const [anchor,a] of left){const b=right.get(anchor);if(b)record(a,b);}
  // A moved copy may compete with an apparently stable anchor whose old
  // path was reused. Include both edges before checking mapping uniqueness.
  for(const a of left.values())for(const b of right.values())
   if(movedConsumer(a,b)&&evidenceBasis(a,b,i))edge(a,b);
  const unmatchedLeft=[...left].filter(([anchor])=>!right.has(anchor)).map(([,binding])=>binding);
  const unmatchedRight=[...right].filter(([anchor])=>!left.has(anchor)).map(([,binding])=>binding);
  const candidates=new Map<Binding,Binding[]>(),reverseCounts=new Map<Binding,number>();
  for(const a of unmatchedLeft)for(const b of unmatchedRight){
   const sameConsumer=a.consumer===b.consumer;
   if((!sameConsumer&&!movedConsumer(a,b))||a.typeOnly!==b.typeOnly||!evidenceBasis(a,b,i))continue;
   // Ambiguous candidates still contribute edges, so a stable alias cannot
   // conceal a competing declaration mapping.
   edge(a,b);
   const list=candidates.get(a)??[];list.push(b);candidates.set(a,list);reverseCounts.set(b,(reverseCounts.get(b)??0)+1);
  }
  for(const [a,list] of candidates){
   if(list.length!==1||reverseCounts.get(list[0]!)!==1){incomplete=true;continue;}
   record(a,list[0]!);
  }
  pairs.push({forward,reverse,matches});
 }
 const groups=new Map<string,SemanticHistoryLineage>();
 for(const first of maps[0]!.values()){
  const chain=[first];let accepted=true;
  for(let i=1;i<maps.length;i++){
   const previous=chain[i-1]!,pair=pairs[i-1]!,next=pair.matches.get(previous);
   if(!next){accepted=false;break;}
   if(pair.forward.get(declarationId(previous))?.size!==1||pair.reverse.get(declarationId(next))?.size!==1){
    incomplete=true;accepted=false;break;
   }
   chain.push(next);
  }
  if(!accepted)continue;
  const id=declarationId(first);
  const witness={consumer:first.consumer,consumerPaths:chain.map(b=>b.consumer),localName:first.localName,typeOnly:first.typeOnly,
   localNames:chain.map(b=>b.localName),contentHashes:chain.map(b=>b.consumerHash),lines:chain.map(b=>b.line),
   consumerBasis:chain.slice(1).map((b,i)=>chain[i]!.consumer===b.consumer?'same-path':
    chain[i]!.consumerHash===b.consumerHash?'same-content':'same-declarations')};
  const existing=groups.get(id);
  if(existing){existing.witnesses.push(witness);continue;}
  groups.set(id,{kind:first.declaration.kind,basis:chain.slice(1).map((b,i)=>evidenceBasis(chain[i]!,b,i+1)!),versions:chain.map((b,i)=>({sequence:endpoints[i]!.sequence,
   path:endpoints[i]!.target,name:b.declaration.name,line:b.declaration.line,column:b.declaration.column,
   contentHash:b.declaration.contentHash})),witnesses:[witness]});
 }
 const lineages=[...groups.values()].sort((a,b)=>a.versions[0]!.name.localeCompare(b.versions[0]!.name));
 return{status:incomplete?'incomplete':'bounded',lineages};
}
