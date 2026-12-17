import { RegressionChange } from './regressionInvestigation';

/**
 * Best-effort Python import hints for search ordering. These are deliberately
 * conservative and never make a group indivisible in the minimizer.
 */
export function causalDependencyGroups(
  changes:readonly RegressionChange[], units:readonly {id:string;changeId:string}[],
  sources:ReadonlyMap<string,readonly string[]>,
):string[][] {
  const modules=new Map<string,string>();
  const parent=new Map(changes.map(change=>[change.id,change.id]));
  const root=(id:string):string=>{let next=parent.get(id)!;while(next!==parent.get(next)!)next=parent.get(next)!;return next;};
  const join=(a:string,b:string)=>{if(parent.has(a)&&parent.has(b))parent.set(root(a),root(b));};
  for(const change of changes){
    if(!change.path.endsWith('.py'))continue;
    const name=change.path.replace(/\/__init__\.py$|\.py$/,'').replace(/\//g,'.');
    if(/^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/.test(name))modules.set(name,change.id);
  }
  for(const change of changes){
    const module=change.path.replace(/\/__init__\.py$|\.py$/,'').replace(/\//g,'.');
    const packageName=change.path.endsWith('/__init__.py')?module:module.split('.').slice(0,-1).join('.');
    for(const source of sources.get(change.id)??[]){
      // Ignore multiline and dynamic imports. A false hint affects ordering only.
      for(const line of source.split(/\r?\n/)){
        const from=/^\s*from\s+(\.*)([\w.]*)\s+import\s+([\w, ]+)/.exec(line);
        const direct=/^\s*import\s+([\w., ]+)/.exec(line);
        const names:string[]=[];
        if(from){
          const dots=from[1]!.length,parts=packageName?packageName.split('.'):[];
          if(dots>parts.length)continue;
          const base=[...parts.slice(0,dots?parts.length-dots+1:0),from[2]!].filter(Boolean).join('.');
          names.push(base,...from[3]!.split(',').map(item=>base+'.'+item.trim().split(/\s/)[0]));
        }else if(direct)names.push(...direct[1]!.split(',').map(item=>item.trim().split(/\s/)[0]!));
        for(const name of names){const other=modules.get(name);if(other)join(change.id,other);}
      }
    }
  }
  const groups=new Map<string,string[]>();
  for(const unit of units){
    if(!parent.has(unit.changeId))continue;
    const id=root(unit.changeId),group=groups.get(id)??[];group.push(unit.id);groups.set(id,group);
  }
  return [...groups.values()].filter(group=>group.length>1);
}
