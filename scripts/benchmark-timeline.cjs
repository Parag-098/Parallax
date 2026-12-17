// Measure the rendered webview with synthetic history. Requires a Chromium executable.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function main() {
 const executablePath=process.env.PARALLAX_CHROMIUM_EXECUTABLE;
 if(!executablePath||!path.isAbsolute(executablePath))throw new Error('Set PARALLAX_CHROMIUM_EXECUTABLE to an absolute path');
 const root=path.resolve(__dirname,'..'), browser=await chromium.launch({executablePath,headless:true,
  args:['--disable-background-networking','--disable-component-update','--enable-precise-memory-info']});
 const results=[];
 try {
  for(const count of [100,1000,5000]){
   const samples=[];
   for(let run=0;run<3;run++){
    const page=await browser.newPage({viewport:{width:360,height:800}});
    try{
     await page.route('**/*',route=>route.abort());
     await page.setContent('<!doctype html><html lang="en"><head><title>Timeline benchmark</title></head><body><div id="root"></div></body></html>');
     await page.evaluate(()=>{window.acquireVsCodeApi=()=>({postMessage(){}});});
     await page.addStyleTag({path:path.join(root,'media/style.css')});
     await page.addScriptTag({path:path.join(root,'media/main.js')});
     await page.waitForSelector('.empty-state');
     const sample=await page.evaluate(async count=>{
      const now=Date.now(),events=Array.from({length:count},(_,i)=>({id:'bench-'+i,sequence:i+3,
       timestamp:now-(count-i)*1000,kind:'modify',path:`src/module-${i%200}.ts`}));
      const start=performance.now();
      window.dispatchEvent(new MessageEvent('message',{data:{type:'history',viewedSessionId:'bench',
       activeSessionId:'bench',recording:true,hasMore:false,projectName:'Benchmark',
       sessions:[{id:'bench',startedAt:now}],checkpoints:[],events}}));
      const deadline=start+30000;
      const expected=Math.min(count,200);
      while(document.querySelectorAll('.event-row').length!==expected||!document.getElementById(`event-bench-${count-1}`)?.hasAttribute('aria-selected')){
       if(performance.now()>deadline)throw new Error('Timeline render timed out');
       await new Promise(resolve=>requestAnimationFrame(resolve));
      }
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return {ms:Math.round(performance.now()-start),rows:document.querySelectorAll('.event-row').length,
       heapBytes:performance.memory?.usedJSHeapSize??null};
     },count);
     assert.equal(sample.rows,Math.min(count,200));samples.push(sample);
    }finally{await page.close();}
   }
   results.push({events:count,medianMs:[...samples].sort((a,b)=>a.ms-b.ms)[1].ms,samples});
  }
  console.log(JSON.stringify({browser:browser.version(),viewport:{width:360,height:800},runs:3,
   basis:'Synthetic webview message through two animation frames after rendering',results},null,2));
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
