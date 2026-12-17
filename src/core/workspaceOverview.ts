import * as fs from 'fs/promises';
import * as path from 'path';

/** Count storage metadata without following links or reading file contents. */
export async function measureWorkspaceStorage(root:string,isCancelled:()=>boolean=()=>false):
 Promise<{bytes:number;entries:number;incomplete:boolean}>{
 const result={bytes:0,entries:0,incomplete:false};
 const walk=async(directory:string,depth:number):Promise<void>=>{
  if(isCancelled())throw new Error('Storage inspection cancelled');
  if(depth>64){result.incomplete=true;return;}
  let dir:Awaited<ReturnType<typeof fs.opendir>>;
  try{const stat=await fs.lstat(directory);if(!stat.isDirectory()||stat.isSymbolicLink()){result.incomplete=true;return;}
   dir=await fs.opendir(directory);
  }catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;result.incomplete=true;return;}
  for await(const entry of dir){
   if(isCancelled())throw new Error('Storage inspection cancelled');
   if(++result.entries>20000){result.incomplete=true;return;}
   const file=path.join(directory,entry.name);
   try{
    const stat=await fs.lstat(file);
    if(stat.isSymbolicLink()){result.incomplete=true;continue;}
    if(stat.isDirectory())await walk(file,depth+1);
    else if(stat.isFile())result.bytes+=stat.size;
    else result.incomplete=true;
   }catch(error){if(isCancelled())throw error;result.incomplete=true;}
   if(result.entries>20000)return;
  }
 };
 await walk(root,0);return result;
}
