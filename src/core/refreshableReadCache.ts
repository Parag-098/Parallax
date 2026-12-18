/** Deduplicate in-flight reads while allowing an explicit refresh of settled data. */
export class RefreshableReadCache<T>{
 private entry?:{key:string;at:number;pending:boolean;promise:Promise<T>};
 constructor(private readonly ttlMs:number,private readonly now:()=>number=Date.now){}
 read(key:string,fresh:boolean,load:()=>Promise<T>):Promise<T>{
  const previous=this.entry;
  if(previous?.key===key&&(previous.pending||!fresh&&this.now()-previous.at<this.ttlMs))return previous.promise;
  const promise=Promise.resolve().then(load),entry={key,at:this.now(),pending:true,promise};
  this.entry=entry;
  void promise.then(()=>{entry.pending=false;entry.at=this.now();},()=>{
   entry.pending=false;if(this.entry===entry)this.entry=undefined;
  });
  return promise;
 }
}
