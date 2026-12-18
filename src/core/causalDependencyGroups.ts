import { RegressionChange } from './regressionInvestigation';
import { inspectPython } from './pythonStructure';

/**
 * Best-effort parsed Python import hints for search ordering. These are deliberately
 * conservative and never make a group indivisible in the minimizer.
 */
export async function causalDependencyGroups(
  changes:readonly RegressionChange[], units:readonly {id:string;changeId:string}[],
  sources:ReadonlyMap<string,readonly string[]>,
  isCancelled:()=>boolean=()=>false,
):Promise<string[][]> {
  const modules=new Map<string,string|null>();
  const parent=new Map(changes.map(change=>[change.id,change.id]));
  const root=(id:string):string=>{let next=parent.get(id)!;while(next!==parent.get(next)!)next=parent.get(next)!;return next;};
  const join=(a:string,b:string)=>{if(parent.has(a)&&parent.has(b))parent.set(root(a),root(b));};
  for(const change of changes){
    if(!change.path.endsWith('.py'))continue;
    const name=change.path.replace(/\/__init__\.py$|\.py$/,'').replace(/\//g,'.');
    if(/^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/.test(name))modules.set(name,modules.has(name)?null:change.id);
  }
  let remaining=8*1024*1024,sourceCount=0;
  for(const change of changes){
    if(!change.path.endsWith('.py'))continue;
    const module=change.path.replace(/\/__init__\.py$|\.py$/,'').replace(/\//g,'.');
    const packageName=change.path.endsWith('/__init__.py')?module:module.split('.').slice(0,-1).join('.');
    for(const source of sources.get(change.id)??[]){
      if(isCancelled())return [];
      const bytes=Buffer.byteLength(source,'utf8');
      if(++sourceCount>256||bytes>128*1024||bytes>remaining)continue;
      remaining-=bytes;
      // Invalid syntax and dynamic imports provide no hints. No source is executed.
      const parsed=inspectPython(source);
      // Permit cancellation and deadline checks between bounded source parses.
      await new Promise<void>(resolve=>setImmediate(resolve));
      if(isCancelled())return [];
      if(parsed.outcome.status!=='ok')continue;
      for(const item of parsed.imports){
        const parts=packageName?packageName.split('.'):[];
        if(item.level>parts.length)continue;
        const base=[...parts.slice(0,item.level?parts.length-item.level+1:0),item.module].filter(Boolean).join('.');
        const names=[base,...(item.members??[]).map(member=>[base,member].filter(Boolean).join('.'))];
        for(const name of names){const other=modules.get(name);if(other)join(change.id,other);}
      }
    }
  }
  if(isCancelled())return [];
  const groups=new Map<string,string[]>();
  for(const unit of units){
    if(!parent.has(unit.changeId))continue;
    const id=root(unit.changeId),group=groups.get(id)??[];group.push(unit.id);groups.set(id,group);
  }
  return [...groups.values()].filter(group=>group.length>1);
}
