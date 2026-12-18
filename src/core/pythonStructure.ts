import { parser } from '@lezer/python';
import { createHash } from 'crypto';
import type { TemporalDeclaration, TemporalParserOutcome } from './temporalSymbolParser';

const VERSION='@lezer/python 1.1.19';
const NODE_LIMIT=200_000,DECLARATION_LIMIT=20_000,FINGERPRINT_LIMIT=8*1024*1024;
export interface PythonImport { module:string; level:number; members?:string[]; }
export interface PythonStructure {
 outcome:TemporalParserOutcome;
 imports:PythonImport[];
}

/** Syntax-only analysis. Python code is parsed locally and is never executed. */
export function inspectPython(text:string,symbolName?:string,includeFingerprint=false,includeStructure=false):PythonStructure{
 const tree=parser.parse(text),declarations:TemporalDeclaration[]=[],imports:PythonImport[]=[];
 const lines=[0];for(let i=0;i<text.length;i++)if(text.charCodeAt(i)===10)lines.push(i+1);
 const position=(offset:number):{line:number;column:number}=>{
  let low=0,high=lines.length;
  while(low+1<high){const mid=(low+high)>>>1;if(lines[mid]!<=offset)low=mid;else high=mid;}
  return {line:low+1,column:offset-lines[low]!+1};
 };
 const occurrences=new Map<string,number>();
 let visited=0,count=0,units=0,structureNodes=0,unsupportedStructure=false;
 type PythonNode=typeof tree.topNode;
 const structureHash=(root:PythonNode,exclude?:PythonNode):string|undefined=>{
  const hash=createHash('sha256').update('parallax-python-tree-v1\0'),nodes=[root];
  while(nodes.length){
   const current=nodes.pop()!;
   if(++structureNodes>400_000)return undefined;
   // Lezer omits literal spans inside f-strings and exposes only escapes inside strings.
   if(current.name==='FormatString'){unsupportedStructure=true;return undefined;}
   if(current.name==='String'){hash.update(JSON.stringify(['String',0,text.slice(current.from,current.to)]));continue;}
   if(exclude&&current.name===exclude.name&&current.from===exclude.from&&current.to===exclude.to){hash.update('body;');continue;}
   const children:PythonNode[]=[];
   for(let child=current.firstChild;child;child=child.nextSibling)if(child.name!=='Comment')children.push(child);
   hash.update(JSON.stringify(children.length?[current.name,children.length]:[current.name,0,text.slice(current.from,current.to)]));
   for(let i=children.length-1;i>=0;i--)nodes.push(children[i]!);
  }
  return hash.digest('hex');
 };
 type Frame={node:typeof tree.topNode;container:string[];parentKind?:'class'|'function'};
 const stack:Frame[]=[{node:tree.topNode,container:[]}];
 const incomplete=(reason:'syntax-diagnostics'|'node-limit'|'declaration-limit'|'fingerprint-limit'):PythonStructure=>
  ({outcome:{status:'incomplete',reason,parserVersion:VERSION},imports:[]});
 while(stack.length){
  const {node,container,parentKind}=stack.pop()!;
  if(++visited>NODE_LIMIT)return incomplete('node-limit');
  if(node.type.isError)return incomplete('syntax-diagnostics');
  let nextContainer=container,nextKind=parentKind;
  if(node.name==='FunctionDefinition'||node.name==='ClassDefinition'){
   const nameNode=node.getChild('VariableName');
   if(!nameNode)return incomplete('syntax-diagnostics');
   const name=text.slice(nameNode.from,nameNode.to),isClass=node.name==='ClassDefinition';
   const kind=isClass?'class':parentKind==='class'?'method':'function';
   const key=JSON.stringify([container,kind,name]),occurrence=(occurrences.get(key)??0)+1;
   occurrences.set(key,occurrence);
   if(++count>DECLARATION_LIMIT)return incomplete('declaration-limit');
   const decorated=node.parent?.name==='DecoratedStatement'?node.parent:node;
   if(symbolName===undefined||symbolName===name){
    let fingerprint:string|undefined;
    if(includeFingerprint){
     units+=decorated.to-decorated.from;if(units>FINGERPRINT_LIMIT)return incomplete('fingerprint-limit');
     fingerprint=createHash('sha256').update(text.slice(decorated.from,decorated.to),'utf8').digest('hex');
    }
    let structure:TemporalDeclaration['structure'];
    if(includeStructure){
     unsupportedStructure=false;
     units+=decorated.to-decorated.from;if(units>FINGERPRINT_LIMIT)return incomplete('fingerprint-limit');
     if(isClass){
      const whole=structureHash(decorated);if(!whole&&!unsupportedStructure)return incomplete('fingerprint-limit');if(whole)structure={whole};
     }else{
      const body=node.getChild('Body'),signature=structureHash(decorated,body??undefined);
      const bodyHash=signature&&body?structureHash(body):undefined;
      if((!signature||body&&!bodyHash)&&!unsupportedStructure)return incomplete('fingerprint-limit');
      if(signature&&!unsupportedStructure)structure={signature,...(bodyHash?{body:bodyHash}:{})};
     }
    }
    declarations.push({kind,name,container,occurrence,...position(decorated.from),...(fingerprint?{fingerprint}:{}),...(structure?{structure}:{})});
   }
   nextContainer=[...container,name];nextKind=isClass?'class':'function';
  }else if(node.name==='ImportStatement'){
   const tokens:string[]=[];
   for(let child=node.firstChild;child;child=child.nextSibling){
    if(child.name!=='Comment')tokens.push(text.slice(child.from,child.to));
   }
   const split=tokens.indexOf('import');
   const groups:string[][]=[[]];
   for(const token of tokens.slice(split+1)){
    if(token===',')groups.push([]);else groups[groups.length-1]!.push(token);
   }
   if(tokens[0]==='from'&&split>0){
    const module=tokens.slice(1,split).join(''),level=/^\.+/.exec(module)?.[0].length??0;
    const members=groups.map(group=>group.find(token=>/^[\p{ID_Start}_][\p{ID_Continue}]*$|^\*$/u.test(token)))
     .filter((token):token is string=>!!token);
    imports.push({module:module.slice(level),level,members});
   }else if(split===0){
    for(const group of groups){
     const alias=group.indexOf('as'),module=group.slice(0,alias<0?undefined:alias).join('');
     if(module&&/^[\p{ID_Continue}_.]+$/u.test(module))imports.push({module,level:0});
    }
   }
  }
  const children:typeof node[]=[];
  for(let child=node.firstChild;child;child=child.nextSibling)children.push(child);
  for(let i=children.length-1;i>=0;i--)stack.push({node:children[i]!,container:nextContainer,parentKind:nextKind});
 }
 return {outcome:{status:'ok',parserVersion:VERSION,declarations,unsupportedDeclarationCount:0},imports};
}
