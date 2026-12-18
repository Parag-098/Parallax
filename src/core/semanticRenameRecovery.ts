import * as ts from 'typescript';
import { hashContent } from './content';
import { historicalSemanticBindings } from './semanticBindingHistory';
import { HISTORICAL_TS_CONFIG, historicalTsResolver } from './historicalTsResolution';
import { historicalTsProject } from './historicalTsProject';

export interface SemanticRenameSelection {
 id:string; label:string;
 files:{path:string;base:string;desired:string}[];
}

function recoveryResolver(files:Record<string,string>,target:string):ReturnType<typeof historicalTsResolver>|undefined{
 const configs=Object.keys(files).filter(name=>HISTORICAL_TS_CONFIG.test(name));
 if(configs.length!==1)return historicalTsResolver(files);
 const project=historicalTsProject(files,target);
 const sources=Object.keys(files).filter(name=>/\.(?:ts|tsx)$/i.test(name));
 // Recovery scans every consumer. Withhold choices if the selected project
 // cannot account for all recorded source files.
 if(!project||project.sourceFiles.length!==sources.length)return undefined;
 return historicalTsResolver(project.resolutionFiles);
}

/** Build identifier-only recovery choices from verified historical binding evidence.
 * Explicit import aliases and default imports keep consumer references unchanged. Unsupported uses
 * suppress the entire choice. The resulting files still require three-way preview.
 */
export function semanticRenameRecoverySelections(current:Record<string,string>,historical:Record<string,string>,target:string):SemanticRenameSelection[]{
 const analysis=historicalSemanticBindings(current,historical,target);
 if(analysis.status!=='bounded')return [];
 const resolver=recoveryResolver(current,target),pastResolver=recoveryResolver(historical,target);
 if(!resolver||!pastResolver||resolver.incomplete||pastResolver.incomplete)return [];
 const groups=new Map<string,typeof analysis.entries>();
 for(const entry of analysis.entries){
  if(entry.relation!=='rename-candidate')continue;
  const key=JSON.stringify([entry.before.name,entry.after.name]);
  const group=groups.get(key)??[];group.push(entry);groups.set(key,group);
 }
 const choices:SemanticRenameSelection[]=[];
 for(const [key,group] of [...groups].slice(0,8)){
  const first=group[0]!,from=first.before.name,to=first.after.name;
  if(!/^[A-Za-z_$][\w$]*$/.test(from)||!/^[A-Za-z_$][\w$]*$/.test(to))continue;
  const changes=new Map<string,{start:number;end:number}[]>();
  const add=(file:string,node:ts.Identifier,source:ts.SourceFile)=>{
   const list=changes.get(file)??[];list.push({start:node.getStart(source),end:node.end});changes.set(file,list);
  };
  const targetText=current[target];if(targetText===undefined||hashContent(targetText)!==first.before.contentHash)continue;
  const source=ts.createSourceFile(target,targetText,ts.ScriptTarget.Latest,true);
  let declaration:ts.Identifier|undefined;let unsafe=false;
  const visit=(node:ts.Node)=>{
   if(ts.isIdentifier(node)){
    if(node.text===to)unsafe=true;
    if(node.text===from){
     const p=node.parent;
     if((ts.isFunctionDeclaration(p)||ts.isClassDeclaration(p)||ts.isInterfaceDeclaration(p)||ts.isTypeAliasDeclaration(p)||ts.isEnumDeclaration(p)||ts.isVariableDeclaration(p))&&p.name===node&&!declaration)declaration=node;
     else unsafe=true;
    }
   }
   ts.forEachChild(node,visit);
  };
  visit(source);
  if(unsafe||!declaration)continue;
  const parent=declaration.parent;
  const defaultExport=(ts.isFunctionDeclaration(parent)||ts.isClassDeclaration(parent))&&
   !!ts.getModifiers(parent)?.some(modifier=>modifier.kind===ts.SyntaxKind.DefaultKeyword);
  add(target,declaration,source);
  const seen=new Set<string>();
  // Reject namespace, re-export and dynamic uses and require every named or default use
  // of this export to have the same verified explicit alias at both endpoints.
  const scan=(files:Record<string,string>,name:string,old:boolean):boolean=>{
   const resolve=old?pastResolver:resolver;
   for(const [file,text] of Object.entries(files)){
    if(!/\.(?:ts|tsx|js|jsx)$/i.test(file))continue;
    const sf=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);
    let ok=true;
    const walk=(node:ts.Node)=>{
     if(ts.isImportDeclaration(node)&&ts.isStringLiteral(node.moduleSpecifier)){
      const r=resolve.resolve(file,node.moduleSpecifier.text);
      if(r.incomplete){ok=false;return;}
      if(r.path===target){
       const clause=node.importClause,bindings=clause?.namedBindings;
       if(!clause||bindings&&!ts.isNamedImports(bindings)||!clause.name&&!bindings){ok=false;return;}
       if(clause.name){
        if(!defaultExport){ok=false;return;}
        const local=clause.name,line=sf.getLineAndCharacterOfPosition(local.getStart(sf)).line+1;
        const match=group.find(e=>e.consumer===file&&e.localName===local.text&&
         (old?e.afterImportLine:e.beforeImportLine)===line&&
         (old?e.afterConsumerHash:e.beforeConsumerHash)===hashContent(text));
        const id=(old?'old:':'new:')+JSON.stringify([file,local.text]);
        if(!match||seen.has(id)){ok=false;return;}
        seen.add(id);
       }
       if(bindings)for(const spec of bindings.elements){
        const imported=spec.propertyName??spec.name;if(imported.text!==name)continue;
        const line=sf.getLineAndCharacterOfPosition(spec.name.getStart(sf)).line+1;
        const match=group.find(e=>e.consumer===file&&e.localName===spec.name.text&&
         (old?e.afterImportLine:e.beforeImportLine)===line&&
         (old?e.afterConsumerHash:e.beforeConsumerHash)===hashContent(text));
        if(!spec.propertyName||!ts.isIdentifier(spec.propertyName)||!match){ok=false;return;}
        const id=JSON.stringify([file,spec.name.text]);if(seen.has((old?'old:':'new:')+id)){ok=false;return;}
        seen.add((old?'old:':'new:')+id);if(!old)add(file,spec.propertyName,sf);
       }
      }
     }else if(ts.isExportDeclaration(node)&&node.moduleSpecifier&&ts.isStringLiteral(node.moduleSpecifier)){
      const r=resolve.resolve(file,node.moduleSpecifier.text);if(r.incomplete||r.path===target){ok=false;return;}
     }else if(ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||ts.isIdentifier(node.expression)&&node.expression.text==='require')){
      const arg=node.arguments[0];if(!arg||!ts.isStringLiteral(arg)){ok=false;return;}
      const r=resolve.resolve(file,arg.text);if(r.incomplete||r.path===target){ok=false;return;}
     }
     ts.forEachChild(node,walk);
    };
    walk(sf);if(!ok)return false;
   }
   return true;
  };
  if(!scan(current,from,false)||!scan(historical,to,true)||seen.size!==group.length*2||changes.size>32)continue;
  const files=[...changes].map(([file,edits])=>{
   const base=current[file]!;let desired=base;
   for(const edit of edits.sort((a,b)=>b.start-a.start))desired=desired.slice(0,edit.start)+to+desired.slice(edit.end);
   return {path:file,base,desired};
  });
  choices.push({id:hashContent(JSON.stringify([target,key,files.map(f=>[f.path,hashContent(f.base),hashContent(f.desired)])])),
   label:`Rename ${from} to ${to} across ${files.length} files`,files});
 }
 return choices;
}

/** Recheck the chosen evidence against live text for every affected file.
 * Unselected files remain bounded to the recorded project inventory. */
export function refreshSemanticRenameSelection(current:Record<string,string>,historical:Record<string,string>,target:string,
 id:string,live:Record<string,string>):SemanticRenameSelection{
 const original=semanticRenameRecoverySelections(current,historical,target).find(choice=>choice.id===id);
 if(!original||Object.keys(live).length!==original.files.length||original.files.some(file=>typeof live[file.path]!=='string'))
  throw new Error('Semantic recovery selection changed; refresh the preview.');
 const refreshed=semanticRenameRecoverySelections({...current,...live},historical,target).find(choice=>choice.label===original.label&&
  choice.files.length===original.files.length&&choice.files.every(file=>original.files.some(old=>old.path===file.path)));
 if(!refreshed)throw new Error('Live changes make the semantic recovery selection ambiguous.');
 return refreshed;
}
