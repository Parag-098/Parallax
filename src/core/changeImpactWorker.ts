import { parentPort, workerData } from 'node:worker_threads';
import * as path from 'path';
import * as ts from 'typescript';
import { createHash } from 'crypto';
import { ImpactAnalysis, ImpactSymbol, ImpactSymbolChange, ImpactWorkerRequest } from './changeImpactTypes';
import { inspectPython } from './pythonStructure';
import { historicalImpactReferences } from './impactReferences';
import { HISTORICAL_TS_CONFIG_FILE } from './historicalTsResolution';
import { historicalProjectTsResolver } from './historicalTsProject';
import { historicalSemanticBindings } from './semanticBindingHistory';

const hash=(text:string):string=>createHash('sha256').update(text).digest('hex');
function inspect(name:string,text:string):{symbols:ImpactSymbol[];imports:string[];incomplete:boolean}{
 if(name.toLowerCase().endsWith('.py')){
  const parsed=inspectPython(text,undefined,true);
  if(parsed.outcome.status!=='ok')return {symbols:[],imports:[],incomplete:true};
  const symbols=parsed.outcome.declarations.filter(d=>!d.container.length).map(d=>({name:d.name,kind:d.kind,hash:d.fingerprint!}));
  const imports:string[]=[];
  for(const item of parsed.imports){
   const base='.'.repeat(item.level)+item.module;
   if(base)imports.push('py:'+base);
   for(const member of item.members??[]){
    if(member==='*')continue;
    const separator=item.module?'.':'';
    imports.push('py?:'+base+separator+member);
   }
  }
  return {symbols,imports,incomplete:false};
 }
 const source=ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true);
 const symbols:ImpactSymbol[]=[],imports:string[]=[];
 let count=0,incomplete=false;
 const add=(node:ts.Node,identifier:string,kind:string,prefix=''):void=>{
  if(symbols.length>=2000){incomplete=true;return;}
  symbols.push({name:identifier,kind,hash:hash(prefix+node.getText(source))});
 };
 for(const statement of source.statements){
  if(ts.isExpressionStatement(statement)&&ts.isBinaryExpression(statement.expression)&&
    statement.expression.operatorToken.kind===ts.SyntaxKind.EqualsToken){
   const left=statement.expression.left;
   const moduleExports=(node:ts.Expression):boolean=>ts.isPropertyAccessExpression(node)&&
    ts.isIdentifier(node.expression)&&node.expression.text==='module'&&node.name.text==='exports';
   const exportsObject=(node:ts.Expression):boolean=>moduleExports(node)||ts.isIdentifier(node)&&node.text==='exports';
   let name:string|undefined;
   if(moduleExports(left))name='default';
   else if(ts.isPropertyAccessExpression(left)&&exportsObject(left.expression))name=left.name.text;
   else if(ts.isElementAccessExpression(left)&&exportsObject(left.expression)&&ts.isStringLiteral(left.argumentExpression))name=left.argumentExpression.text;
   if(name){add(statement,name,'commonjs');incomplete=true;}
  }
  if(ts.isImportDeclaration(statement)||ts.isExportDeclaration(statement)){
   if(statement.moduleSpecifier&&ts.isStringLiteral(statement.moduleSpecifier))imports.push(statement.moduleSpecifier.text);
   if(ts.isExportDeclaration(statement))incomplete=true;
   continue;
  }
  const modifiers=ts.canHaveModifiers(statement)?ts.getModifiers(statement):undefined;
  const exported=modifiers?.some(mod=>mod.kind===ts.SyntaxKind.ExportKeyword);
  if(exported){
   const isDefault=modifiers?.some(mod=>mod.kind===ts.SyntaxKind.DefaultKeyword);
   if(ts.isFunctionDeclaration(statement)||ts.isClassDeclaration(statement)||ts.isInterfaceDeclaration(statement)||
      ts.isTypeAliasDeclaration(statement)||ts.isEnumDeclaration(statement)){
    const kind=ts.isFunctionDeclaration(statement)?'function':ts.isClassDeclaration(statement)?'class':
      ts.isInterfaceDeclaration(statement)?'interface':ts.isTypeAliasDeclaration(statement)?'type':'enum';
    if(isDefault||statement.name)add(statement,isDefault?'default':statement.name!.text,kind);
   }else if(ts.isVariableStatement(statement)){
    for(const declaration of statement.declarationList.declarations){
     if(ts.isIdentifier(declaration.name))add(declaration,declaration.name.text,'variable',String(statement.declarationList.flags&ts.NodeFlags.BlockScoped)+':');else incomplete=true;
    }
   }else incomplete=true;
  }
  if(ts.isExportAssignment(statement))add(statement,'default','expression');
 }
 const visit=(node:ts.Node):void=>{
  if(++count>200000){incomplete=true;return;}
  if(ts.isCallExpression(node)&&node.arguments.length===1&&ts.isStringLiteral(node.arguments[0]!)){
   if(node.expression.kind===ts.SyntaxKind.ImportKeyword||ts.isIdentifier(node.expression)&&node.expression.text==='require')
    imports.push((node.arguments[0] as ts.StringLiteral).text);
  }
  ts.forEachChild(node,visit);
 };
 visit(source);
 const diagnostics=(source as ts.SourceFile&{parseDiagnostics?:readonly ts.Diagnostic[]}).parseDiagnostics;
 if(diagnostics?.length)incomplete=true;
 return {symbols,imports,incomplete};
}

function analyze(request:ImpactWorkerRequest):ImpactAnalysis{
 const files=new Map(Object.entries(request.files).filter(([name])=>!HISTORICAL_TS_CONFIG_FILE.test(name))),reverse=new Map<string,Set<string>>();
 const tsResolver=historicalProjectTsResolver(request.before!==undefined&&!Object.hasOwn(request.files,request.target)?{...request.files,[request.target]:request.before}:request.files);
 let incomplete=tsResolver.incomplete||!!request.tsConfigUnavailable||!!request.omitImportDelta,unresolvedImports=0;
 const pythonRoots=['.','src'];
 const resolve=(from:string,spec:string):string|undefined=>{
  if(spec.startsWith('py:')||spec.startsWith('py?:')){
   const module=spec.slice(spec.indexOf(':')+1),level=/^\.+/.exec(module)?.[0].length??0;
   const parts=module.slice(level).split('.').filter(Boolean);
   let directory=level?path.posix.dirname(from):'.';
   for(let i=1;i<level;i++)directory=path.posix.join(directory,'..');
   const base=path.posix.normalize(path.posix.join(directory,...parts));
   if(base==='..'||base.startsWith('../')||path.posix.isAbsolute(base))return undefined;
   const bases=level?[base]:pythonRoots.map(root=>path.posix.join(root,base));
   const candidates=bases.flatMap(item=>[item+'.py',path.posix.join(item,'__init__.py')]);
   const matches=[...new Set(candidates.filter(candidate=>files.has(candidate)||candidate===request.target&&request.before!==undefined))];
   if(matches.length>1){incomplete=true;return undefined;}
   if(!matches.length&&!level&&parts.length){
    const top=parts[0]!;
    if(pythonRoots.some(root=>[path.posix.join(root,top+'.py'),path.posix.join(root,top,'__init__.py')]
      .some(candidate=>files.has(candidate))))incomplete=true;
   }
   return matches[0];
  }
  if(request.tsConfigUnavailable)return undefined;
  const resolved=tsResolver.resolve(from,spec);
  incomplete||=resolved.incomplete;
  return resolved.path;
 };
 for(const [name,text] of files){
  const parsed=inspect(name,text);incomplete||=parsed.incomplete;
  for(const spec of parsed.imports){
   if(name.toLowerCase().endsWith('.py')&&!spec.startsWith('py:')&&!spec.startsWith('py?:'))continue;
   const target=resolve(name,spec);
   if(!target){
    // A Python from-import member may be an attribute rather than a module.
    if(spec.startsWith('py?:')||spec.startsWith('py:')&&!spec.startsWith('py:.'))continue;
    if(!spec.startsWith('.')&&!spec.startsWith('py:.')&&!tsResolver.resolve(name,spec).incomplete)continue;
    unresolvedImports++;incomplete=true;continue;
   }
   const parents=reverse.get(target)??new Set<string>();parents.add(name);reverse.set(target,parents);
  }
 }
 const beforeParsed=request.before===undefined?undefined:inspect(request.target,request.before);
 const afterParsed=files.has(request.target)?inspect(request.target,files.get(request.target)!):undefined;
 incomplete||=!!beforeParsed?.incomplete||!!afterParsed?.incomplete;
 const localImports=(specs:string[]|undefined):Set<string>=>{
  const result=new Set<string>();
  for(const spec of specs??[]){
   const target=resolve(request.target,spec);
   if(target)result.add(target);else if(spec.startsWith('.')||spec.startsWith('py:.'))incomplete=true;
  }
  return result;
 };
 const oldImports=request.omitImportDelta||request.tsConfigUnavailable?new Set<string>():localImports(beforeParsed?.imports),newImports=request.omitImportDelta||request.tsConfigUnavailable?new Set<string>():localImports(afterParsed?.imports);
 const addedImports=[...newImports].filter(name=>!oldImports.has(name)).sort();
 const removedImports=[...oldImports].filter(name=>!newImports.has(name)).sort();
 if(addedImports.length>200||removedImports.length>200)incomplete=true;
 const before=beforeParsed?.symbols??[],after=afterParsed?.symbols??[];
 const group=(items:ImpactSymbol[]):Map<string,string>=>{
  const result=new Map<string,string[]>();
  for(const item of items){const key=JSON.stringify([item.name,item.kind]);const values=result.get(key)??[];values.push(item.hash);result.set(key,values);}
  return new Map([...result].map(([key,values])=>[key,hash(JSON.stringify(values))]));
 };
 const a=group(before),b=group(after),symbols:ImpactSymbolChange[]=[];
 for(const key of new Set([...a.keys(),...b.keys()])){
  if(a.get(key)===b.get(key))continue;
  const [name,kind]=JSON.parse(key) as [string,string];
  symbols.push({name,kind,change:!a.has(key)?'added':!b.has(key)?'removed':'modified'});
 }
 const queue=[request.target],seen=new Set(queue),dependents:ImpactAnalysis['dependents']=[];
 for(let i=0;i<queue.length;i++){
  const via=queue[i]!,distance=i===0?0:dependents.find(item=>item.path===via)!.distance;
  for(const name of [...(reverse.get(via)??[])].sort()){
   if(seen.has(name))continue;
   seen.add(name);if(dependents.length>=200){incomplete=true;continue;}
   dependents.push({path:name,via,distance:distance+1});queue.push(name);
  }
 }
 const graph:NonNullable<ImpactAnalysis['graph']>=[];
 if(request.includeGraph){
  for(const dependency of [...reverse.keys()].sort())for(const importer of [...reverse.get(dependency)!].sort()){
   if(graph.length>=10000){incomplete=true;break;}
   graph.push({importer,dependency});
  }
 }
 return {symbols:symbols.slice(0,200),dependents,imports:{added:addedImports.slice(0,200),removed:removedImports.slice(0,200)},incomplete:incomplete||symbols.length>200,unresolvedImports,...(request.includeGraph?{graph}:{references:request.tsConfigUnavailable?{status:'unavailable' as const,entries:[]}:historicalImpactReferences(request.files,request.target,symbols.slice(0,200)),
  ...(request.beforeFiles?{semanticBindings:(()=>{const bindings=historicalSemanticBindings(request.beforeFiles!,request.files,request.target);
   const changed=new Set(symbols.map(s=>s.name));return {...bindings,entries:bindings.entries.filter(e=>changed.has(e.before.name)||changed.has(e.after.name))};})()}:{})})};
}
try{parentPort?.postMessage({ok:true,result:analyze(workerData as ImpactWorkerRequest)});}
catch{parentPort?.postMessage({ok:false});}
