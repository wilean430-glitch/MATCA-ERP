const port=Number(process.argv[2]);
const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();const target=tabs.find(x=>x.url?.startsWith('http://127.0.0.1:'));if(!target)throw Error('No local QA tab');
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise(resolve=>ws.onopen=resolve);
const result=await new Promise(resolve=>{ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id===1)resolve(m.result?.result?.value)};ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:'({state:document.visibilityState,life:window.qaLife,mounts:window.mounts,draft:document.querySelector("input")?.value})',returnByValue:true}}));});
console.log(JSON.stringify(result));ws.close();
