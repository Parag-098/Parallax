// Local visual fixture for the built webview. All data is synthetic.
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const html=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/style.css"><style>
body{margin:0;background:#252526;display:flex;justify-content:center}
#root{width:min(420px,100vw);height:100vh;overflow:auto;border:1px solid #555}
:root{--vscode-font-family:Segoe UI,Arial,sans-serif;--vscode-font-size:13px;--vscode-foreground:#ddd;
--vscode-editor-background:#1e1e1e;--vscode-sideBar-background:#252526;--vscode-descriptionForeground:#aaa;
--vscode-focusBorder:#007fd4;--vscode-button-background:#0e639c;--vscode-button-foreground:white;
--vscode-button-secondaryBackground:#3a3d41;--vscode-button-secondaryForeground:#fff;
--vscode-input-background:#3c3c3c;--vscode-input-foreground:#eee;--vscode-panel-border:#454545;
--vscode-list-activeSelectionBackground:#094771;--vscode-textLink-foreground:#4daafc}
</style></head><body class="vscode-dark"><div id="root"></div><script>
window.acquireVsCodeApi=()=>({postMessage(m){
const reply=(data)=>setTimeout(()=>window.dispatchEvent(new MessageEvent('message',{data})),20);
const now=Date.now(),id='12345678-1234-4123-8123-123456789abc';
if(m.type==='refresh')reply({type:'history',viewedSessionId:'visual-session',activeSessionId:'visual-session',
projectName:'Calculator',recording:true,sessions:[{id:'visual-session',startedAt:now-3600000}],
checkpoints:[],events:[{id:'a',sequence:3,timestamp:now-30000,kind:'modify',path:'src/calculator.ts'},
{id:'b',sequence:4,timestamp:now-10000,kind:'save',path:'src/calculator.ts'}]});
if(m.type==='load-workspace-tools')reply({type:'workspace-tools',sessionId:m.sessionId,requestId:m.requestId,tools:{
experiments:[{id,name:'Parser trial',phase:'after',status:'ready',createdAt:now-60000,
verification:{profileId:'tests',status:'failed',durationMs:1700}}],
notes:[{id,text:'Use a bounded parser for historical files.',category:'decision',createdAt:now-10000,evidence:'Event #3'}],
unavailableNotes:0,moreNotes:false}});
if(m.type==='load-overview')reply({type:'workspace-overview',sessionId:m.sessionId,requestId:m.requestId,
overview:{state:'changed',storage:{bytes:1048576,incomplete:false},recentFailures:1,
latestVerification:{profileId:'tests',status:'failed'}}});
if(m.type==='load-unified')reply({type:'unified-page',sessionId:m.sessionId,requestId:m.requestId,page:{rows:[],incomplete:false,unavailable:[]}});
}});
</script><script src="/main.js"></script></body></html>`;
const assets={'/main.js':'application/javascript','/style.css':'text/css'};
http.createServer((req,res)=>{
 if(req.url==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
  res.end('<!doctype html><html><head><title>Parallax sidebar preview</title><style>html,body{height:100%;margin:0;background:#252526}body{display:flex;justify-content:center}iframe{width:min(420px,100vw);height:100vh;border:0;border-inline:1px solid #555}</style></head><body><iframe title="Parallax sidebar" src="/panel"></iframe></body></html>');return;}
 if(req.url==='/panel'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(html);return;}
 if(!assets[req.url]){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'content-type':assets[req.url]});
 fs.createReadStream(path.join(root,'media',req.url.slice(1))).pipe(res);
}).listen(4173,'127.0.0.1',()=>process.stdout.write('Visual preview at http://127.0.0.1:4173/\n'));
