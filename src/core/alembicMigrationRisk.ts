import { parser } from '@lezer/python';
import { createHash } from 'crypto';
import type { HistoryEvent } from './model';
import { isMigrationLikePath } from './riskAnalysis';

/** Restrict Python inspection to conventional Alembic version files. */
export function isAlembicMigrationCandidate(event:HistoryEvent):boolean {
 return ['create','modify','save'].includes(event.kind)&&typeof event.path==='string'&&
  /(?:^|\/)alembic\/versions\/[^/]+\.py$/i.test(event.path)&&isMigrationLikePath(event.path);
}

/**
 * Inspect direct, unconditional calls in the module's upgrade function.
 * Fingerprints are transient and contain no recoverable source text.
 */
export function alembicDestructiveCalls(text:string):{calls:Map<string,number>;complete:boolean} {
 const calls=new Map<string,number>();
 if(typeof text!=='string'||Buffer.byteLength(text,'utf8')>2*1024*1024)return {calls,complete:false};
 const tree=parser.parse(text),root=tree.topNode;
 type Node=typeof root;
 const children=(node:Node):Node[]=>{
  const result:Node[]=[];
  for(let child=node.firstChild;child;child=child.nextSibling)if(child.name!=='Comment')result.push(child);
  return result;
 };
 const source=(node:Node)=>text.slice(node.from,node.to);
 let visited=0,complete=true;
 const stack=[root];
 while(stack.length){
  const node=stack.pop()!;
  if(++visited>200000||node.type.isError)return {calls:new Map(),complete:false};
  for(const child of children(node))stack.push(child);
 }
 const top=children(root);
 let imports=0,upgrade:Node|undefined,unsafe=false;
 const hasModuleBinding=(node:Node):boolean=>{
  const pending=[node];
  while(pending.length){const current=pending.pop()!;
   if(current.name==='VariableName'&&['op','upgrade'].includes(source(current)))return true;
   for(const child of children(current))pending.push(child);
  }
  return false;
 };
 for(const node of top){
  if(node.name==='ImportStatement'&&/^from[ \t]+alembic[ \t]+import[ \t]+op$/.test(source(node))){imports++;continue;}
  if(node.name==='FunctionDefinition'){
   const name=node.getChild('VariableName');
   if(name&&source(name)==='upgrade'){
    if(upgrade)unsafe=true;
    upgrade=node;
   }else if(name&&source(name)==='op')unsafe=true;
   continue;
  }
  // Refuse alternate imports, assignments, or other module-level uses of op.
  if(hasModuleBinding(node)||node.name==='ImportStatement'&&source(node).includes('*'))unsafe=true;
 }
 if(imports!==1||!upgrade||unsafe||!/^def[ \t]+upgrade\b/.test(source(upgrade)))return {calls,complete:false};
 const parameters=upgrade.getChild('ParamList'),body=upgrade.getChild('Body');
 if(!parameters||!/^\(\s*\)$/.test(source(parameters))||!body)return {calls,complete:false};
 // Any binding or indirect use of op can change what a direct call means.
 const allowedReceivers=new Set<number>();
 const statements=children(body).filter(node=>node.name!==':');
 const destructive=new Set(['drop_table','drop_column','drop_constraint','drop_index']);
 const ordinary=new Set(['create_table','create_index','add_column','alter_column','rename_table','rename_column']);
 for(const statement of statements){
  if(statement.name==='PassStatement')continue;
  const expression=statement.name==='ExpressionStatement'?children(statement)[0]:undefined;
  if(expression?.name==='String')continue; // Function docstring.
  if(expression?.name!=='CallExpression')return {calls:new Map(),complete:false};
  const parts=children(expression),member=parts[0],args=parts[1];
  const memberParts=member?.name==='MemberExpression'?children(member):[];
  const receiver=memberParts[0],property=memberParts[2];
  if(!receiver||receiver.name!=='VariableName'||source(receiver)!=='op'||property?.name!=='PropertyName'||args?.name!=='ArgList'){
   return {calls:new Map(),complete:false};
  }
  allowedReceivers.add(receiver.from);
  const method=source(property);
  if(ordinary.has(method)){
   // Dynamic arguments can call arbitrary helpers or expand unknown values.
   if(children(args).some(node=>!['(',')',',','String'].includes(node.name)))complete=false;
   continue;
  }
  if(!destructive.has(method)){complete=false;continue;}
  const values=children(args).filter(node=>!['(',')',','].includes(node.name));
  // Support positional literal strings only. Escapes and interpolation are
  // deliberately excluded to keep comparisons independent of Python evaluation.
  if(values.length<1||values.length>3||values.some(node=>node.name!=='String'||
   !/^(?:'[^'\\\r\n]*'|"[^"\\\r\n]*")$/.test(source(node)))){complete=false;continue;}
  if(method==='drop_column'&&values.length!==2||method==='drop_table'&&values.length!==1||
   method==='drop_constraint'&&values.length!==2||method==='drop_index'&&values.length!==1){complete=false;continue;}
  const fingerprint=createHash('sha256').update(JSON.stringify([method,...values.map(node=>source(node).slice(1,-1))])).digest('hex');
  calls.set(fingerprint,(calls.get(fingerprint)??0)+1);
 }
 const pending=[body];
 while(pending.length){
  const node=pending.pop()!;
  if(node.name==='VariableName'&&source(node)==='op'&&!allowedReceivers.has(node.from)){
   // An assignment can shadow op throughout the function.
   return {calls:new Map(),complete:false};
  }
  for(const child of children(node))pending.push(child);
 }
 return {calls,complete};
}
