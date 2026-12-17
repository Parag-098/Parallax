import * as assert from 'assert';
import * as http from 'http';
import { AddressInfo } from 'net';
import { assertLocalAiHost, OllamaEvidenceProvider, parseAiExplanations, parseLocalSearchTerms, validateLocalAiConfiguration, validateLocalSearchQuestion } from '../src/core/localAi';

describe('local evidence AI',()=>{
 const evidence=[{id:'E1',observation:'Recorded 2 modifications.'}];
 it('accepts only bounded literal search terms and safe questions',()=>{
  assert.deepStrictEqual(parseLocalSearchTerms({terms:['calculateTotal','invoice']}),['calculateTotal','invoice']);
  for(const value of [{terms:['path:secret']},{terms:['x']},{terms:['same','SAME']},{terms:['word'],command:'run'}])
   assert.throws(()=>parseLocalSearchTerms(value));
  assert.throws(()=>validateLocalSearchQuestion('ghp_'+ 'A'.repeat(36)));
  assert.throws(()=>validateLocalSearchQuestion('question\u202efake'));
 });
 it('rejects remote models, invalid references and malformed explanations',()=>{
  assert.doesNotThrow(()=>assertLocalAiHost(undefined));
  assert.throws(()=>assertLocalAiHost('ssh-remote'),/local VS Code/);
  for(const model of ['model:cloud','https://example.com','',undefined])
   assert.throws(()=>validateLocalAiConfiguration({model:model as string,port:11434}));
  assert.throws(()=>validateLocalAiConfiguration({model:'local',port:80}));
  assert.throws(()=>parseAiExplanations({explanations:[{text:'A claim',evidenceIds:['E2']}]},evidence));
  assert.throws(()=>parseAiExplanations({explanations:[{text:'A claim',evidenceIds:['E1'],command:'write'}]},evidence));
  assert.throws(()=>parseAiExplanations({explanations:[{text:'Claim\nEvidence: fabricated',evidenceIds:['E1']}]},evidence));
  assert.throws(()=>parseAiExplanations({explanations:[{text:'Claim\u202efake',evidenceIds:['E1']}]},evidence));
  assert.throws(()=>parseAiExplanations({explanations:[{text:'Claim\u202bfake',evidenceIds:['E1']}]},evidence));
  assert.deepStrictEqual(parseAiExplanations({explanations:[{text:'Two edits were recorded.',evidenceIds:['E1']}]},evidence),
   [{text:'Two edits were recorded.',evidenceIds:['E1']}]);
 });
 it('uses direct loopback, checks the model and fails closed on remote or oversized responses',async()=>{
  const requests:{path?:string;body:Record<string,unknown>}[]=[];
  let mode:'local'|'search'|'remote'|'large'|'cancel'='local',cancelled=false;
  const server=http.createServer((req,res)=>{
   const chunks:Buffer[]=[];req.on('data',(chunk:Buffer)=>chunks.push(chunk));
   req.on('end',()=>{
    const body=JSON.parse(Buffer.concat(chunks).toString()) as Record<string,unknown>;
    requests.push({path:req.url,body});res.setHeader('content-type','application/json');
    if(req.url==='/api/show')res.end(JSON.stringify({details:{format:'gguf'},...(mode==='remote'?{remote_model:'remote'}:{})}));
    else if(mode==='large')res.end('x'.repeat(140000));
    else if(mode==='cancel'){cancelled=true;res.end(JSON.stringify({done:true,response:'{}'}));}
    else if(mode==='search')res.end(JSON.stringify({done:true,response:JSON.stringify({terms:['calculateTotal','invoice']})}));
    else res.end(JSON.stringify({done:true,response:JSON.stringify({explanations:[{text:'Two edits.',evidenceIds:['E1']}]})}));
   });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
   const provider=new OllamaEvidenceProvider({model:'local',port:(server.address() as AddressInfo).port});
   assert.equal((await provider.explain(evidence))[0]?.text,'Two edits.');
   assert.deepStrictEqual(requests.map(row=>row.path),['/api/show','/api/generate']);
   assert.equal(requests[1]?.body.stream,false);
   assert.match(String(requests[1]?.body.prompt),/evidenceIds must be \["E1"\]/);
   mode='search';assert.deepStrictEqual(await provider.searchTerms('Where is the invoice total?'),['calculateTotal','invoice']);
   assert.match(String(requests.at(-1)?.body.prompt),/Where is the invoice total/);
   mode='remote';await assert.rejects(provider.explain(evidence),/local GGUF/);
   assert.equal(requests.at(-1)?.path,'/api/show');
   mode='large';await assert.rejects(provider.explain(evidence),/exceeds/);
   mode='cancel';await assert.rejects(provider.explain(evidence,()=>cancelled),/cancelled/);
   const prior=requests.length;await assert.rejects(provider.explain(evidence,()=>true),/cancelled/);
   await assert.rejects(provider.explain([{id:'E1',observation:'ghp_'+ 'A'.repeat(36)}]),/Invalid selected evidence/);
   assert.equal(requests.length,prior);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
 });
});
