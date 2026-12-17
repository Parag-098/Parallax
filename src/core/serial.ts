export class SerialQueue {
 private tail:Promise<void>=Promise.resolve();
 run<T>(operation:()=>Promise<T>):Promise<T>{const result=this.tail.then(operation);this.tail=result.then(()=>undefined,()=>undefined);return result;}
 drain():Promise<void>{return this.tail;}
}

export async function settleAll(operations:Iterable<Promise<unknown>>):Promise<unknown[]>{
 const results=await Promise.allSettled([...operations]),failures:unknown[]=[];
 for(const result of results)if(result.status==='rejected')failures.push(result.reason);
 return failures;
}
