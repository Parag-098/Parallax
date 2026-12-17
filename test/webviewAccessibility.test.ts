import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import { JSDOM } from 'jsdom';

describe('timeline keyboard accessibility', () => {
 it('moves roving focus and restores it after loading older events', async () => {
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'vscode-webview://test/',runScripts:'outside-only',pretendToBeVisual:true});
  const {window}=dom;
  const messages:Record<string,unknown>[]=[];
  Object.assign(window,{acquireVsCodeApi:()=>({postMessage:(message:Record<string,unknown>)=>messages.push(message)})});
  const wait=async(check:()=>boolean)=>{const end=Date.now()+3000;while(Date.now()<end){if(check())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error(`Timed out waiting for accessibility state. Focus ${window.document.activeElement?.outerHTML.slice(0,200)}. Selection ${window.document.querySelector('.event-row.selected')?.id}`);};
  const send=(data:unknown)=>window.dispatchEvent(new window.MessageEvent('message',{data}));
  const key=(element:Element,key:string)=>element.dispatchEvent(new window.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  try {
   window.eval(await fs.readFile(path.join(process.cwd(),'media','main.js'),'utf8'));
   await wait(()=>messages.some(message=>message.type==='refresh'));
   send({type:'history',sessionId:'s',viewedSessionId:'s',recording:false,hasMore:true,sessions:[{id:'s',startedAt:1}],checkpoints:[],events:[
    {id:'a',sequence:2,timestamp:2000,kind:'create',path:'a.ts'},
    {id:'b',sequence:3,timestamp:3000,kind:'modify',path:'a.ts'}]});
   await wait(()=>!!window.document.getElementById('event-b'));
   const a=window.document.getElementById('event-a')!,b=window.document.getElementById('event-b')!;
   b.focus();key(b,'Home');await wait(()=>window.document.activeElement===a&&a.getAttribute('aria-selected')==='true');
   key(a,'End');await wait(()=>window.document.activeElement===b&&b.getAttribute('aria-selected')==='true');
   assert.equal(a.getAttribute('tabindex'),'-1');assert.equal(b.getAttribute('tabindex'),'0');
   const load=window.document.querySelector('.load-older') as HTMLButtonElement;load.focus();load.click();
   await wait(()=>window.document.body.textContent?.includes('Loading older history.')===true);
   send({type:'error',requestType:'load-older',sessionId:'other',message:'Stale failure'});
   send({type:'error',requestType:'load-older',sessionId:'s',message:'Storage unavailable'});
   await wait(()=>!load.disabled&&window.document.activeElement===load);
   assert.ok([...window.document.querySelectorAll('[role="status"]')].some(node=>node.textContent==='Older history could not be loaded.'));
   load.click();await wait(()=>load.disabled);
   const settings=window.document.querySelector('.settings-button') as HTMLButtonElement;settings.focus();
   send({type:'older-events',sessionId:'s',hasMore:true,events:[{id:'old',sequence:1,timestamp:1000,kind:'create',path:'old.ts'}]});
   await wait(()=>!load.disabled&&window.document.getElementById('event-old')!==null);
   assert.equal(window.document.activeElement,settings,'loading must not steal focus from another control');
   load.focus();load.click();await wait(()=>load.disabled);
   send({type:'older-events',sessionId:'s',hasMore:false,events:[{id:'oldest',sequence:0,timestamp:0,kind:'session-start'}]});
   await wait(()=>window.document.activeElement===b);
   assert.ok([...window.document.querySelectorAll('[role="status"]')].some(node=>node.textContent==='Loaded 1 older event.'));
  } finally {dom.window.close();}
 });
});
