// Local headless browser smoke, no live site or user browser. Run explicitly:
// CHROME_BIN=/path/to/chrome node test/config-reference.browser.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { validateCatalog } from "../public/config.js";

const publicDir=fileURLToPath(new URL("../public/",import.meta.url));
const chromePath=process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const artifactDir=process.env.CONFIG_TEST_ARTIFACT_DIR;
const fixture = process.env.CONFIG_TEST_SYNTHETIC==="1";
const synth=(scope,key,status="active")=>({scope,key,status,group:"QA",default:"false",type:"boolean",description:"Synthetic browser fixture only",example:"test "+key,reload:"Restart"});
const raw=fixture?{schemaVersion:1,releases:[{version:"1.2.3",channel:"stable",entries:[synth("server.cfg","fixture_server"),synth("vimp.ini","fixture_client")]},{version:"1.2.4-beta.1",channel:"beta",entries:[synth("server.cfg","fixture_server"),synth("vimp.ini","fixture_client"),synth("server.cfg","fixture_planned","planned")]}]}:JSON.parse(await readFile(path.join(publicDir,"data/config-reference.json"),"utf8"));
const releases=validateCatalog(raw), stable=releases.find(r=>r.channel==="stable")||releases[0], beta=releases.find(r=>r.channel==="beta")||releases[0];
const profile=await mkdtemp(path.join(os.tmpdir(),"vimp-config-browser-"));
let chrome, ws, id=0, pending=new Map(), errors=[];
const mime={".html":"text/html",".js":"text/javascript",".json":"application/json",".css":"text/css",".png":"image/png",".ico":"image/x-icon"};
let failData=false;
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,"http://localhost"), pathname=url.pathname;
  if(pathname==="/data/config-reference.json"){res.writeHead(failData?503:200,{"content-type":"application/json"});return res.end(failData?"{}":JSON.stringify(raw));}
  if(pathname.startsWith("/download")){res.writeHead(404);return res.end();}
  let rel=pathname==="/"?"index.html":decodeURIComponent(pathname.slice(1)); if(!path.extname(rel))rel+=".html";
  const target=path.resolve(publicDir,rel); if(!target.startsWith(path.resolve(publicDir)+path.sep))throw Error();
  const data=await readFile(target);res.writeHead(200,{"content-type":mime[path.extname(target)]||"application/octet-stream"});res.end(data);
 }catch{res.writeHead(404);res.end();}
});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,msg) {for(let i=0;i<100;i++){try{const r=await fn();if(r)return r;}catch{}await sleep(100);}throw Error("Timeout: "+msg);}
try{
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const origin="http://127.0.0.1:"+server.address().port;
 chrome=spawn(chromePath,["--headless=new","--disable-gpu","--no-first-run","--no-default-browser-check","--disable-background-networking","--disable-features=Translate,MediaRouter","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
 const port=await until(async()=>{const f=await readFile(path.join(profile,"DevToolsActivePort"),"utf8");return Number(f.split("\n")[0]);},"Chrome port");
 const targets=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();
 ws=new WebSocket(targets.find(t=>t.type==="page").webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 ws.onmessage=e=>{const v=JSON.parse(e.data); if(v.id){const p=pending.get(v.id);if(p){pending.delete(v.id);v.error?p.reject(Error(JSON.stringify(v.error))):p.resolve(v.result);}}else if(v.method==="Runtime.exceptionThrown"){errors.push(v.params.exceptionDetails.text);}};
 const cmd=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}));});
 const ev=async expression=>{const r=await cmd("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
 const nav=async href=>{await cmd("Page.navigate",{url:origin+href});await until(()=>ev("document.readyState==='complete'"),href);};
 const load=()=>until(()=>ev("document.querySelector('#config-search')&&!document.querySelector('#config-search').disabled"),"configuration catalog");
 const click=sel=>ev("document.querySelector("+JSON.stringify(sel)+").click()");
 const value=(sel,v,event="change")=>ev("(()=>{const el=document.querySelector("+JSON.stringify(sel)+");el.value="+JSON.stringify(v)+";el.dispatchEvent(new Event("+JSON.stringify(event)+",{bubbles:true}));})()");
 const count=()=>ev("document.querySelectorAll('.config-card').length");
 const capture=async name=>{if(artifactDir){const data=await cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});await writeFile(path.join(artifactDir,name+".png"),Buffer.from(data.data,"base64"));}};
 await cmd("Page.enable"); await cmd("Runtime.enable");
 await cmd("Emulation.setDeviceMetricsOverride",{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await nav("/host#3-servercfg");
 assert.equal(await ev("document.querySelector('.config-guide-cta a').getAttribute('href')"),"/config?scope=server.cfg");
 assert.equal(await ev("document.querySelectorAll('#server-downloads a').length>=3"),true);
 await click(".config-guide-cta a"); await load();
 assert.equal(await ev("location.pathname"),"/config"); assert.equal(await ev("document.querySelector('#config-scope').value"),"server.cfg");
 assert.equal(await ev("document.querySelector('#config-release').value"),stable.version);
 assert.equal(await count(),stable.entries.filter(e=>e.scope==="server.cfg").length);
 await value("#config-release",beta.version);
 assert.equal(await count(),beta.entries.filter(e=>e.scope==="server.cfg").length);
 const requested=beta.entries.find(e=>e.scope==="server.cfg" && e.status==="active" && e.example);
 await value("#config-search",requested.key,"input");
 assert.equal(await ev("Array.from(document.querySelectorAll('.config-card h4')).some(x=>x.textContent==="+JSON.stringify(requested.key)+")"),true);
 await value("#config-group",requested.group);
 await value("#config-status","active");
 const cardSelector="#"+await ev("CSS.escape("+JSON.stringify("setting-"+encodeURIComponent(requested.scope)+"-"+encodeURIComponent(requested.key))+")");
 assert.equal(await ev("!!document.querySelector("+JSON.stringify(cardSelector)+")"),true);
 const matching=await ev("document.querySelector("+JSON.stringify(cardSelector+" dd code")+").textContent");
 assert.equal(matching,requested.default===""?'"" (empty)':requested.default);
 // Virtual clipboard avoids changing the user’s system clipboard. Test the exact argument and failure path.
 await ev("Object.defineProperty(navigator.clipboard, 'writeText', {configurable:true,value:async text=>{window.__qaCopied=text;}})");
 await click(cardSelector+" .config-copy");
 await until(()=>ev("document.querySelector('#config-copy-status').textContent.includes('Copied')"),"copy status");
 assert.equal(await ev("window.__qaCopied"),requested.example);
 await ev("Object.defineProperty(navigator.clipboard, 'writeText', {configurable:true,value:async()=>{throw Error('denied');}})");
 await click(cardSelector+" .config-copy");
 await until(()=>ev("document.querySelector('#config-copy-status').textContent.includes('Clipboard unavailable')"),"clipboard fallback");
 await capture("desktop-search");
 const share=await ev("document.querySelector("+JSON.stringify(cardSelector+" h4 a")+").getAttribute('href')");
 await nav(share);await load();assert.equal(await until(()=>ev("document.querySelector("+JSON.stringify(cardSelector)+")?.classList.contains('config-highlight')"),"deep link highlight"),true);
 await value("#config-search","__no_match_qa__","input");assert.equal(await count(),0);assert.equal(await ev("!!document.querySelector('.config-empty')"),true);
 await click("#config-reset");assert.equal(await count(),beta.entries.length);
 await click('[data-config-scope="vimp.ini"]');assert.equal(await count(),beta.entries.filter(e=>e.scope==="vimp.ini").length);
 assert.equal(await ev("document.querySelector('[data-config-scope=\"vimp.ini\"]').getAttribute('aria-pressed')"),"true");
 await capture("desktop-client-filter");
 if(beta.entries.some(e=>e.status==="planned")){await click("#config-reset");await value("#config-status","planned");assert.equal(await ev("document.querySelectorAll('.config-copy').length"),0);}
 await cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
 await nav("/config?version="+encodeURIComponent(stable.version)+"&scope=server.cfg&lang=es");await load();
 assert.equal(await until(()=>ev("document.querySelector('#config-title').textContent==='Referencia de configuración'"),"Spanish title"),true);
 assert.equal(await ev("document.documentElement.scrollWidth<=innerWidth"),true);
 assert.equal(await ev("document.querySelector('.config-grid').getBoundingClientRect().width<=innerWidth"),true);
 await capture("mobile-config");
 await ev("document.querySelector('.config-card').scrollIntoView({block:'start',behavior:'instant'})");await capture("mobile-settings");
 failData=true;await nav("/config");await until(()=>ev("!!document.querySelector('.config-error')"),"error view");assert.equal(await count(),0);
 assert.equal(await ev("document.querySelector('#config-search').disabled"),true);
 assert.deepEqual(errors,[]);
 console.log("PASS headless desktop/mobile: host CTA, downloads, exact releases, scope/category/status/search/default, clipboard argument and rejection, deep link, reset, planned/no-copy, Spanish, no overflow, fail-closed.");
}finally{
 if(ws)ws.close();
 if(chrome){chrome.kill("SIGTERM");await Promise.race([new Promise(r=>chrome.once("exit",r)),sleep(5000)]);}
 await new Promise(r=>server.close(r));
 await rm(profile,{recursive:true,force:true,maxRetries:3});
}
