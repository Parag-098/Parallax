import { once } from 'events';
import { Readable, Writable } from 'stream';
import { LocalInspection } from './core/localInspection';
import { inspectionArguments } from './core/localInspectionArgs';
import { LocalInspectionMcp, RpcResponse } from './core/localInspectionProtocol';

const MAX_LINE_BYTES=65536;
async function send(output:Writable,value:RpcResponse):Promise<void>{
  if(!output.write(JSON.stringify(value)+'\n'))await once(output,'drain');
}

/** Process bounded UTF-8 lines without allowing an unbounded readline buffer. */
export async function serveInspectionMcp(input:Readable,output:Writable,server:LocalInspectionMcp):Promise<void>{
  let pending=Buffer.alloc(0);
  let active:{id:string|number;cancelled:boolean;done:Promise<void>}|undefined, failure:unknown;
  const line=async(bytes:Buffer):Promise<void>=>{
    let value:unknown;
    try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown;}
    catch{await send(output,{jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}});return;}
    const message=value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined;
    if(message?.jsonrpc==='2.0'&&message.method==='notifications/cancelled'&&!Object.hasOwn(message,'id')){
      const params=message.params&&typeof message.params==='object'?message.params as Record<string,unknown>:undefined;
      if(active&&params?.requestId===active.id)active.cancelled=true;
      return;
    }
    if(message?.jsonrpc==='2.0'&&message.method==='tools/call'&&
      (typeof message.id==='string'&&message.id.length<=128||typeof message.id==='number'&&Number.isSafeInteger(message.id))){
      const id=message.id as string|number;
      if(active){await send(output,{jsonrpc:'2.0',id,error:{code:-32000,message:'An inspection is already running'}});return;}
      const job={id,cancelled:false,done:Promise.resolve()};active=job;
      job.done=(async()=>{
        const response=await server.handle(value,()=>job.cancelled);
        if(response&&!job.cancelled)await send(output,response);
      })().catch(error=>{failure=error;input.destroy();}).finally(()=>{if(active===job)active=undefined;});
      return;
    }
    const response=await server.handle(value);
    if(response)await send(output,response);
  };
  for await(const chunk of input){
    const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk as string);
    let start=0;
    while(start<bytes.length){
      const newline=bytes.indexOf(0x0a,start),end=newline<0?bytes.length:newline;
      if(pending.length+end-start>MAX_LINE_BYTES)throw new Error('MCP input exceeds its limit');
      pending=Buffer.concat([pending,bytes.subarray(start,end)]);
      if(newline<0)break;
      await line(pending);pending=Buffer.alloc(0);start=newline+1;
    }
  }
  if(active)await active.done;
  if(failure)throw failure;
  if(pending.length)throw new Error('MCP input ended before a newline');
}

async function main():Promise<void>{
  const {config}=await inspectionArguments(process.argv.slice(2),'mcp');
  const inspection=new LocalInspection(config);
  try{await serveInspectionMcp(process.stdin,process.stdout,new LocalInspectionMcp(inspection));}
  finally{inspection.dispose();}
}
if(require.main===module)void main().catch(()=>{
  process.stderr.write('Parallax MCP session failed. Check configuration or message limits.\n');
  process.exitCode=1;
});
