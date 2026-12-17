import { InspectionOperation, LocalInspection } from './localInspection';
import { MEMORY_CATEGORIES } from './developmentMemory';

export const MCP_VERSION='2025-06-18';
const str=(maxLength:number)=>({type:'string',minLength:1,maxLength});
const num=(minimum:number,maximum:number)=>({type:'integer',minimum,maximum});
const schema=(properties:Record<string,unknown>,required:string[]=[])=>({type:'object',properties,required,additionalProperties:false});
const sessionId=str(128),limit=num(1,100),before=num(1,Number.MAX_SAFE_INTEGER);
const point=schema({sessionId,sequence:num(2,5000)},['sessionId','sequence']);
const tools=[
  {name:'sessions',description:'List local history sessions.',inputSchema:schema({limit,before:schema({timestamp:num(0,Number.MAX_SAFE_INTEGER),id:sessionId},['timestamp','id'])})},
  {name:'events',description:'Page visible event metadata in a session.',inputSchema:schema({sessionId,before,limit},['sessionId'])},
  {name:'search',description:'Search visible paths in one page of session events.',inputSchema:schema({sessionId,before,limit,query:str(256)},['sessionId','query'])},
  {name:'verification',description:'List recent verification outcomes.',inputSchema:schema({limit})},
  {name:'working-states',description:'List the latest complete passing historical endpoint per profile. Does not compare the live workspace.',inputSchema:schema({limit,profileId:str(64)})},
  {name:'compare-states',description:'Compare visible historical file references across two recorded endpoints.',inputSchema:schema({before:point,after:point},['before','after'])},
  {name:'checkpoints',description:'List recorded checkpoint metadata.',inputSchema:schema({limit,before:schema({timestamp:num(0,Number.MAX_SAFE_INTEGER),id:sessionId},['timestamp','id'])})},
  {name:'storage-audit',description:'Read-only conservative content inventory. Candidates are advisory and cannot authorize deletion.',inputSchema:schema({})},
  {name:'storage',description:'Measure local history storage metadata.',inputSchema:schema({})},
  {name:'diagnostics',description:'Inspect local storage and catalog availability.',inputSchema:schema({})},
  {name:'memory',description:'Search user notes with currently available evidence.',inputSchema:schema({limit,query:str(256),category:{type:'string',enum:MEMORY_CATEGORIES},before:schema({createdAt:num(0,Number.MAX_SAFE_INTEGER),id:str(36)},['createdAt','id'])})},
  {name:'knowledge',description:'Derive bounded factual development observations for a session or the workspace.',inputSchema:schema({sessionId})},
  {name:'investigations',description:'List saved causal experiment summaries. Reports cannot authorize recovery.',inputSchema:schema({limit:num(1,32)})},
  {name:'experiments',description:'List verified managed experiment copy metadata without reading workspace files.',inputSchema:schema({limit:num(1,32)})},
  {name:'session-summary',description:'Summarize observed activity and verification in a recorded session.',inputSchema:schema({sessionId},['sessionId'])},
  {name:'preview',description:'Verify a historical file and return its hash and byte count.',inputSchema:schema({sessionId,sequence:num(0,Number.MAX_SAFE_INTEGER),path:str(4096)},['sessionId','sequence','path'])},
  {name:'historical-content',description:'Read one explicitly selected visible historical file, up to 64 KiB. May contain project source.',inputSchema:schema({sessionId,sequence:num(0,Number.MAX_SAFE_INTEGER),path:str(4096)},['sessionId','sequence','path'])},
  {name:'recovery-preview',description:'Summarize a historical file recovery without reading or changing the live workspace.',
    inputSchema:schema({sessionId,path:str(4096),currentSequence:num(0,Number.MAX_SAFE_INTEGER-1),
      targetSequence:num(0,Number.MAX_SAFE_INTEGER-1)},['sessionId','path','currentSequence','targetSequence'])},
].map(tool=>({...tool,annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}}));
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const operations=new Set<string>(tools.map(t=>t.name));
type RpcId=string|number|null;
export type RpcResponse={jsonrpc:'2.0';id:RpcId;result?:unknown;error?:{code:number;message:string}};

/** One MCP connection. No operation can choose a different store or execute a command. */
export class LocalInspectionMcp {
  private phase:'new'|'initialized'|'ready'='new';
  constructor(private readonly inspection:LocalInspection){}
  async handle(value:unknown,isCancelled:()=>boolean=()=>false):Promise<RpcResponse|undefined>{
    const error=(id:RpcId,code:number,message:string):RpcResponse=>({jsonrpc:'2.0',id,error:{code,message}});
    if(!record(value)||value.jsonrpc!=='2.0'||typeof value.method!=='string')return error(null,-32600,'Invalid request');
    const hasId=Object.prototype.hasOwnProperty.call(value,'id'),id=value.id;
    if(hasId&&!(typeof id==='string'&&id.length<=128||typeof id==='number'&&Number.isSafeInteger(id)))return error(null,-32600,'Invalid request ID');
    if(!hasId){
      if(value.method==='notifications/initialized'&&this.phase==='initialized')this.phase='ready';
      return undefined;
    }
    const requestId=id as string|number,ok=(result:unknown):RpcResponse=>({jsonrpc:'2.0',id:requestId,result});
    const params=value.params;
    if(params!==undefined&&!record(params))return error(requestId,-32602,'Invalid parameters');
    const p=params??{};
    if(value.method==='ping')return ok({});
    if(value.method==='initialize'){
      if(this.phase!=='new'||typeof p.protocolVersion!=='string'||!record(p.capabilities)||!record(p.clientInfo)||
        typeof p.clientInfo.name!=='string'||typeof p.clientInfo.version!=='string')return error(requestId,-32602,'Invalid initialization');
      this.phase='initialized';
      return ok({protocolVersion:MCP_VERSION,capabilities:{tools:{}},serverInfo:{name:'parallax-local',version:'0.1.0'}});
    }
    if(this.phase!=='ready')return error(requestId,-32002,'Server is not initialized');
    if(value.method==='tools/list'){
      if(Object.keys(p).length)return error(requestId,-32602,'Invalid list parameters');
      return ok({tools});
    }
    if(value.method==='tools/call'){
      if(Object.keys(p).some(k=>k!=='name'&&k!=='arguments')||typeof p.name!=='string'||!operations.has(p.name)||
        p.arguments!==undefined&&!record(p.arguments))return error(requestId,-32602,'Invalid tool call');
      try{
        const result=await this.inspection.execute(p.name as InspectionOperation,p.arguments??{},isCancelled);
        if(isCancelled())return error(requestId,-32800,'Request cancelled');
        return ok({content:[{type:'text',text:JSON.stringify(result)}],isError:false});
      }catch{
        if(isCancelled())return error(requestId,-32800,'Request cancelled');
        return ok({content:[{type:'text',text:'Inspection failed: invalid input or unavailable local evidence.'}],isError:true});
      }
    }
    return error(requestId,-32601,'Method not found');
  }
}
