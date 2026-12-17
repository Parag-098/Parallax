import * as path from 'path';
import * as ts from 'typescript';
import { createHash } from 'crypto';
import { SemanticBindingAnalysis, SemanticBindingEvidence } from './changeImpactTypes';
import { HISTORICAL_TS_CONFIG, historicalTsResolver } from './historicalTsResolution';

const ROOT='/parallax-history';
const SOURCE=/\.(?:ts|tsx|js|jsx)$/i;
const MAX_FILES=75,MAX_BYTES=1024*1024,MAX_ITEMS=100000,MAX_BINDINGS=200;
type Declaration={name:string;kind:string;fingerprint:string;bodyFingerprint?:string;line:number;column:number;contentHash:string};
type Binding={consumer:string;consumerHash:string;localName:string;typeOnly:boolean;line:number;declaration:Declaration};
const digest=(text:string)=>createHash('sha256').update(text,'utf8').digest('hex');
const unavailable=():SemanticBindingAnalysis=>({status:'unavailable',entries:[]});
const key=(b:Binding)=>JSON.stringify([b.consumer,b.localName,b.typeOnly]);

function bindings(files:Record<string,string>,target:string):{items:Map<string,Binding>;incomplete:boolean}|undefined{
 if(Object.keys(files).some(name=>/\.(?:mts|cts|mjs|cjs)$/i.test(name)))return undefined;
 const entries=Object.entries(files).filter(([name])=>SOURCE.test(name)||HISTORICAL_TS_CONFIG.test(name));
 // A single implicit TypeScript project is supported. JavaScript inclusion,
 // nested projects and default output exclusions require separate membership
 // rules, so withhold evidence when they could change the root set.
 const configs=entries.filter(([name])=>HISTORICAL_TS_CONFIG.test(name));
 if(configs.length>1||configs.some(([name])=>name.toLowerCase()!=='tsconfig.json')||
  entries.some(([name])=>/\.(?:js|jsx)$/i.test(name)||name.split('/').some(part=>part.startsWith('.')||/^(?:node_modules|bower_components|jspm_packages)$/i.test(part))))return undefined;
 if(configs.length){
  const parsed=ts.parseConfigFileTextToJson('tsconfig.json',configs[0]![1]);
  const options=parsed.config?.compilerOptions as Record<string,unknown>|undefined;
  if(parsed.error||options?.outDir!==undefined)return undefined;
 }
 if(!SOURCE.test(target)||!Object.hasOwn(files,target)||entries.length>MAX_FILES||
  entries.reduce((sum,[,text])=>sum+Buffer.byteLength(text),0)>MAX_BYTES||
  entries.some(([name])=>name.includes('\\')||name.includes('\0')||path.posix.isAbsolute(name)||path.posix.normalize(name)!==name||name.startsWith('../')))return undefined;
 const resolver=historicalTsResolver(files);if(resolver.incomplete)return undefined;
 const sources=new Map(entries.filter(([name])=>SOURCE.test(name)).map(([name,text])=>[ROOT+'/'+name,text]));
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
   const from=containing.slice(ROOT.length+1),resolved=resolver.resolve(from,name);
   return resolved.path?ts.resolveModuleName(name,containing,resolver.optionsFor(from),resolver.host).resolvedModule:undefined;
  }),
 };
 const options:ts.CompilerOptions={noLib:true,noEmit:true,allowJs:true,checkJs:false,skipLibCheck:true,
  target:ts.ScriptTarget.Latest,module:ts.ModuleKind.CommonJS,moduleResolution:ts.ModuleResolutionKind.Node10,jsx:ts.JsxEmit.Preserve};
 try{
  const program=ts.createProgram([...sources.keys()],options,host),checker=program.getTypeChecker();
  const source=program.getSourceFile(ROOT+'/'+target),module=source&&checker.getSymbolAtLocation(source);
  if(!source||!module||program.getSyntacticDiagnostics(source).length)return undefined;
  const targetHash=digest(source.text);
  const canonical=(symbol:ts.Symbol)=>checker.getExportSymbolOfSymbol(symbol.flags&ts.SymbolFlags.Alias?checker.getAliasedSymbol(symbol):symbol);
  const exports=new Map<ts.Symbol,Declaration>();const bodyCounts=new Map<string,number>();let incomplete=false;
  for(const symbol of checker.getExportsOfModule(module)){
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
   if(!kind||!name||!ts.isIdentifier(name)||name.text!==symbol.name||symbol.name==='default'){incomplete=true;continue;}
   const start=node.getStart(source),nameStart=name.getStart(source),text=source.text;
   const fingerprint=createHash('sha256').update(JSON.stringify([prefix,text.slice(start,nameStart),text.slice(name.end,node.end)])).digest('hex');
   const position=source.getLineAndCharacterOfPosition(nameStart);
   // A function body can remain stable through a signature change. Count
   // all exported bodies before accepting this weaker continuity signal.
   const bodyFingerprint=ts.isFunctionDeclaration(node)&&node.body&&node.body.statements.length>0?
    digest(node.body.getText(source)):undefined;
   if(bodyFingerprint)bodyCounts.set(bodyFingerprint,(bodyCounts.get(bodyFingerprint)??0)+1);
   exports.set(resolved,{name:symbol.name,kind,fingerprint,bodyFingerprint,line:position.line+1,column:position.character+1,contentHash:targetHash});
  }
  for(const declaration of exports.values()){
   if(declaration.bodyFingerprint&&bodyCounts.get(declaration.bodyFingerprint)!==1)delete declaration.bodyFingerprint;
  }
  const items=new Map<string,Binding>(),ambiguous=new Set<string>();let visited=0;
  for(const file of program.getSourceFiles()){
   if(!sources.has(normalize(file.fileName)))continue;
   if(program.getSyntacticDiagnostics(file).length){incomplete=true;continue;}
   const consumer=file.fileName.slice(ROOT.length+1);
   let consumerHash:string|undefined;
   let conflicts:readonly ts.Diagnostic[]|undefined;
   const localCounts=new Map<string,number>();
   for(const statement of file.statements)if(ts.isImportDeclaration(statement)&&statement.importClause?.namedBindings&&ts.isNamedImports(statement.importClause.namedBindings))
    for(const specifier of statement.importClause.namedBindings.elements)localCounts.set(specifier.name.text,(localCounts.get(specifier.name.text)??0)+1);
   for(const statement of file.statements){
    if(++visited>MAX_ITEMS)return undefined;
    if(!ts.isImportDeclaration(statement)||!statement.importClause?.namedBindings||
     !ts.isNamedImports(statement.importClause.namedBindings)||!ts.isStringLiteral(statement.moduleSpecifier))continue;
    const resolvedImport=resolver.resolve(consumer,statement.moduleSpecifier.text);
    incomplete||=resolvedImport.incomplete;
    if(resolvedImport.path!==target)continue;
    for(const specifier of statement.importClause.namedBindings.elements){
     if(++visited>MAX_ITEMS)return undefined;
     if(localCounts.get(specifier.name.text)!==1){incomplete=true;continue;}
     const symbol=checker.getSymbolAtLocation(specifier.name);
     // A duplicate local declaration can leave the checker holding an alias
     // symbol even though the import conflicts with another declaration.
     conflicts??=program.getSemanticDiagnostics(file).filter(d=>[2300,2440,2395,2451,2484].includes(d.code));
     const start=specifier.name.getStart(file),end=specifier.name.end;
     if(!symbol||symbol.declarations?.length!==1||symbol.declarations[0]!==specifier||
      conflicts.some(d=>d.start!==undefined&&d.start<end&&d.start+(d.length??0)>start)){
      incomplete=true;continue;
     }
     const declaration=exports.get(canonical(symbol));if(!declaration)continue;
     const position=file.getLineAndCharacterOfPosition(specifier.name.getStart(file));
     const binding={consumer,consumerHash:consumerHash??=digest(file.text),localName:specifier.name.text,typeOnly:!!(statement.importClause.isTypeOnly||specifier.isTypeOnly),line:position.line+1,declaration};
     const id=key(binding);if(ambiguous.has(id))continue;
     if(items.has(id)){incomplete=true;items.delete(id);ambiguous.add(id);continue;}
     if(items.size>=MAX_BINDINGS)return undefined;
     items.set(id,binding);
    }
   }
  }
  return {items,incomplete};
 }catch{return undefined;}
}

/** Compare checker-resolved named imports at two endpoints. This is evidence of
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
export type SemanticContinuityBasis='same-binding'|'same-declaration'|'same-body';
export interface SemanticHistoryLineage {
 kind:string;
 /** One evidence basis per adjacent endpoint. Same-body is a weaker candidate. */
 basis:SemanticContinuityBasis[];
 versions:{sequence:number;path:string;name:string;line:number;column:number;contentHash:string}[];
 /** Named imports with the same consumer path, local name and type-only status at every endpoint. */
 witnesses:{consumer:string;localName:string;typeOnly:boolean;contentHashes:string[];lines:number[]}[];
}
export interface SemanticHistoryResult {
 status:'bounded'|'incomplete'|'unavailable';
 lineages:SemanticHistoryLineage[];
}

/** Trace compiler-resolved named imports through up to six recorded project states.
 * This is continuity evidence, not proof of identity. Moving or renaming a
 * declaration requires identical text after removing its declared name. A stable
 * consumer binding must resolve at every endpoint; conflicting mappings are withheld.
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
 let incomplete=analyses.some(a=>a!.incomplete);
 const declarationId=(b:Binding)=>JSON.stringify([b.declaration.kind,b.declaration.name]);
 const evidenceBasis=(a:Binding,b:Binding,index:number):SemanticContinuityBasis|undefined=>{
  const x=a.declaration,y=b.declaration;
  if(x.kind!==y.kind)return undefined;
  if(endpoints[index-1]!.target===endpoints[index]!.target&&x.name===y.name)return 'same-binding';
  if(x.fingerprint===y.fingerprint)return 'same-declaration';
  if(x.kind==='function'&&x.bodyFingerprint&&x.bodyFingerprint===y.bodyFingerprint)return 'same-body';
  return undefined;
 };
 // Check all common anchors in each adjacent pair before carrying any lineage
 // forward. A many-to-one or one-to-many binding is ambiguous even if one
 // individual witness appears stable.
 const pairs:{forward:Map<string,Set<string>>;reverse:Map<string,Set<string>>;valid:Set<string>}[]=[];
 for(let i=1;i<maps.length;i++){
  const forward=new Map<string,Set<string>>(),reverse=new Map<string,Set<string>>(),valid=new Set<string>();
  for(const [anchor,a] of maps[i-1]!){
   const b=maps[i]!.get(anchor);if(!b)continue;
   const x=declarationId(a),y=declarationId(b);
   const f=forward.get(x)??new Set<string>();f.add(y);forward.set(x,f);
   const r=reverse.get(y)??new Set<string>();r.add(x);reverse.set(y,r);
   if(evidenceBasis(a,b,i))valid.add(anchor);else incomplete=true;
  }
  pairs.push({forward,reverse,valid});
 }
 const groups=new Map<string,SemanticHistoryLineage>();
 for(const [anchor,first] of maps[0]!){
  const chain=[first];let accepted=true;
  for(let i=1;i<maps.length;i++){
   const previous=chain[i-1]!,next=maps[i]!.get(anchor),pair=pairs[i-1]!;
   if(!next||!pair.valid.has(anchor)){accepted=false;break;}
   if(pair.forward.get(declarationId(previous))?.size!==1||pair.reverse.get(declarationId(next))?.size!==1){
    incomplete=true;accepted=false;break;
   }
   chain.push(next);
  }
  if(!accepted)continue;
  const id=declarationId(first);
  const witness={consumer:first.consumer,localName:first.localName,typeOnly:first.typeOnly,
   contentHashes:chain.map(b=>b.consumerHash),lines:chain.map(b=>b.line)};
  const existing=groups.get(id);
  if(existing){existing.witnesses.push(witness);continue;}
  groups.set(id,{kind:first.declaration.kind,basis:chain.slice(1).map((b,i)=>evidenceBasis(chain[i]!,b,i+1)!),versions:chain.map((b,i)=>({sequence:endpoints[i]!.sequence,
   path:endpoints[i]!.target,name:b.declaration.name,line:b.declaration.line,column:b.declaration.column,
   contentHash:b.declaration.contentHash})),witnesses:[witness]});
 }
 const lineages=[...groups.values()].sort((a,b)=>a.versions[0]!.name.localeCompare(b.versions[0]!.name));
 return{status:incomplete?'incomplete':'bounded',lineages};
}
