import { HistoryEvent } from './model';
import { isMigrationLikePath } from './riskAnalysis';

/** Only SQL files under recognized migration paths are inspected. */
export function isMigrationSqlCandidate(event:HistoryEvent):boolean{
 return (event.kind==='create'||event.kind==='modify'||event.kind==='save')&&!!event.contentHash&&
  typeof event.path==='string'&&event.path.toLowerCase().endsWith('.sql')&&isMigrationLikePath(event.path);
}

/** A bounded lexical advisory. Undefined means the input could not be fully inspected. */
export function containsDestructiveMigrationSql(text:string):boolean|undefined{
 return inspectMigrationSql(text,0);
}
function inspectMigrationSql(text:string,nesting:number):boolean|undefined{
 if(nesting>8)return undefined;
 if(typeof text!=='string'||text.length>2*1024*1024)return undefined;
 let words:string[]=[],incomplete=false,depth=0,overflow=false,cteBodyStart=-1,withPending=false,outerStatement:string|undefined;
 let previous:string|undefined,previous2:string|undefined,previous3:string|undefined;
 const writeKeywords=new Set(['SELECT','INSERT','UPDATE','DELETE','MERGE']);
 const word=(value:string)=>{
  if(!words.length){withPending=value==='WITH';outerStatement=withPending?undefined:value;}
  else if(withPending&&writeKeywords.has(value)){withPending=false;outerStatement=value;}
  previous3=previous2;previous2=previous;previous=value;
  if(words.length<4096)words.push(value);else {incomplete=true;overflow=true;}
 };
 const resetWords=()=>{words=[];overflow=false;withPending=false;outerStatement=undefined;previous=previous2=previous3=undefined;};
 // CTE bodies are represented by () and never contribute statement keywords.
 const statementWords=():string[]=>{
  if(words[0]!=='WITH')return words;
  let i=words[1]==='RECURSIVE'?2:1;
  while(i<words.length){
   i++; // CTE name
   if(words[i]==='()')i++; // optional column list
   if(words[i++]!=='AS')break;
   if(words[i]==='NOT')i++;
   if(words[i]==='MATERIALIZED')i++;
   if(words[i++]!=='()')break;
   if(writeKeywords.has(words[i]??''))return words.slice(i);
  }
  incomplete=true;return [];
 };
 const matches=():boolean=>{
  const words=statementWords();
  if(words[0]==='DROP')return ['TABLE','COLUMN','SCHEMA','DATABASE'].includes(words[1]??'');
  if(words[0]==='TRUNCATE'||words[0]==='DELETE'&&words.length>1)return true;
  // Only an outer WHERE limits the UPDATE. Subquery predicates are ignored.
  if(words[0]==='UPDATE'){
   const set=words.indexOf('SET');
   if(!overflow&&set>=2&&words.length>set+1&&!words.slice(set+1).includes('WHERE'))return true;
  }
  if(words[0]==='ALTER'&&words[1]==='TABLE'){
   for(let i=2;i+1<words.length;i++)if(words[i]==='DROP'&&words[i+1]==='COLUMN')return true;
  }
  return false;
 };
 for(let i=0;i<text.length;){
  const c=text[i]!,next=text[i+1];
  if(depth===0&&(i===0||text[i-1]==='\n')){
   const newline=text.indexOf('\n',i),end=newline<0?text.length:newline;
   const line=text.slice(i,end).replace(/\r$/,'');
   if(/^[ \t]*GO(?:[ \t]+\d+)?[ \t]*(?:--[^\r\n]*)?$/i.test(line)){
    if(matches())return true;resetWords();i=newline<0?end:end+1;continue;
   }
  }
  if(c==='#'&&next!=='>'&&next!=='-'&&(i===0||/\s/.test(text[i-1]!))){
   i++;while(i<text.length&&text[i]!=='\n'&&text[i]!=='\r')i++;continue;
  }
  if(c==='-'&&next==='-'){i+=2;while(i<text.length&&text[i]!=='\n'&&text[i]!=='\r')i++;continue;}
  if(c==='/'&&next==='*'){
   i+=2;let depth=1;
   while(i<text.length&&depth){if(text[i]==='/'&&text[i+1]==='*'){depth++;i+=2;}
    else if(text[i]==='*'&&text[i+1]==='/'){depth--;i+=2;}else i++;}
   if(depth)incomplete=true;
   continue;
  }
  if(c==="'"||c==='"'||c==='\x60'||c==='['){
   const end=c==='['?']':c;if(depth===0)word('_');i++;let closed=false;
   while(i<text.length){if(text[i]==='\\'){i+=2;continue;}
    if(text[i]===end){if(text[i+1]===end){i+=2;continue;}i++;closed=true;break;}i++;}
   if(!closed)incomplete=true;
   continue;
  }
  if(c==='$'){
   const tag=/^(?:\$[A-Za-z_][A-Za-z_0-9]{0,61}\$|\$\$)/.exec(text.slice(i,i+64))?.[0];
   if(tag){if(depth===0)word('_');const end=text.indexOf(tag,i+tag.length);
    if(end<0){incomplete=true;break;}i=end+tag.length;continue;}
  }
  if(c==='('){
   if(depth===0){
    if(words[0]==='WITH'&&['AS','MATERIALIZED'].includes(words[words.length-1]??''))cteBodyStart=i+1;
    word('()');
   }
   depth++;i++;continue;
  }
  if(c===')'){
   if(depth===0)incomplete=true;else depth--;
   if(depth===0&&cteBodyStart>=0){
    const result=inspectMigrationSql(text.slice(cteBodyStart,i),nesting+1);
    cteBodyStart=-1;
    if(result===true)return true;
    if(result===undefined)incomplete=true;
   }
   i++;continue;
  }
  if(c===';'){
   if(depth!==0){incomplete=true; i++;continue;}
   if(matches())return true;resetWords();i++;continue;
  }
  if(/[A-Za-z_]/.test(c)){
   const start=i++;while(i<text.length&&/[A-Za-z_0-9$]/.test(text[i]!))i++;
   const token=text.slice(start,i).toUpperCase();
   if(depth===0){
    // Statements can follow one another without semicolons or line breaks.
    // Keep the few common clause forms that contain write keywords attached.
    const startsWrite=['DROP','ALTER','TRUNCATE','DELETE','UPDATE'].includes(token);
    const afterUpdate=outerStatement==='UPDATE'&&(token==='SELECT'||token==='INSERT');
    const updateClause=token==='UPDATE'&&(
     outerStatement==='INSERT'&&(previous==='DO'||previous==='KEY'&&previous2==='DUPLICATE')||
     outerStatement==='MERGE'&&previous==='THEN'||previous==='FOR'||previous==='KEY'&&previous2==='NO'&&previous3==='FOR');
    const mergeDelete=token==='DELETE'&&outerStatement==='MERGE'&&previous==='THEN';
    if(words.length&&!withPending&&!updateClause&&!mergeDelete&&(afterUpdate||startsWrite)){
     if(matches())return true;
     resetWords();
    }
    word(token);
   }
   continue;
  }
  i++;
 }
 if(depth!==0)incomplete=true;
 return incomplete?undefined:matches();
}
