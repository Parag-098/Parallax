/** Retry an inventory only while the caller reports an overlapping change. */
export async function runBaselineAttempts(attempt:(index:number)=>Promise<boolean>):Promise<boolean>{
  for(let index=0;index<3;index++)if(await attempt(index))return true;
  return false;
}
