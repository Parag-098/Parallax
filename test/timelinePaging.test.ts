import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import { JSDOM } from 'jsdom';

describe('timeline page navigation',()=>{
 it('bounds rendered rows while preserving keyboard and page access to every loaded event',async function(){
  this.timeout(15000);
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',
   {url:'vscode-webview://test/',runScripts:'outside-only',pretendToBeVisual:true});
  const {window}=dom;let ready=false;Object.assign(window,{acquireVsCodeApi:()=>({postMessage(message:{type:string}){if(message.type==='refresh')ready=true;}})});
  const wait=async(predicate:()=>boolean)=>{const end=Date.now()+10000;while(Date.now()<end){if(predicate())return;
   await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Timeline page did not settle');};
  const events=Array.from({length:450},(_,i)=>({id:'row-'+i,sequence:i+1,timestamp:1000+i,kind:'modify',path:`src/${i}.ts`}));
  try{
   window.eval(await fs.readFile(path.join(process.cwd(),'media','main.js'),'utf8'));
   await wait(()=>ready);
   window.dispatchEvent(new window.MessageEvent('message',{data:{type:'history',viewedSessionId:'session',
    sessions:[{id:'session',startedAt:1000}],events,checkpoints:[],hasMore:false,recording:false}}));
   const document=window.document;
   await wait(()=>document.getElementById('event-row-449')?.getAttribute('aria-selected')==='true');
   assert.equal(document.querySelectorAll('.event-row').length,200);
   assert.equal(document.getElementById('event-row-449')?.getAttribute('aria-posinset'),'450');
   const button=(label:string)=>[...document.querySelectorAll('button')].find(item=>item.textContent===label)!;
   button('Earlier events').click();
   await wait(()=>document.activeElement?.id==='event-row-249');
   button('Earlier events').click();
   await wait(()=>document.activeElement?.id==='event-row-199');
   document.activeElement!.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Home',bubbles:true}));
   await wait(()=>document.activeElement?.id==='event-row-0');
   document.activeElement!.dispatchEvent(new window.KeyboardEvent('keydown',{key:'End',bubbles:true}));
   await wait(()=>document.activeElement?.id==='event-row-449');
   assert.equal(document.querySelectorAll('.event-row').length,200);
  }finally{dom.window.close();}
 });
});
