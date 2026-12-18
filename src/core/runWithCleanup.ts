/** Run cleanup after either outcome, giving it the primary failure to preserve if cleanup also fails. */
export async function runWithCleanup<T>(action:()=>Promise<T>,cleanup:(failure?:{error:unknown})=>Promise<void>):Promise<T>{
 let result!:T,failure:{error:unknown}|undefined;
 try{result=await action();}catch(error){failure={error};}
 await cleanup(failure);
 if(failure)throw failure.error;
 return result;
}
