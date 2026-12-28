import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectServerDownload, serverDownload, serverDownloadPath, stableCatalogFetch, availableClients, platformOptions } from '../src/server-downloads.js';
const base='https://updates.vimp.app';
const tag='v0.4.0';
const name='VI-MP-server-v0.4.0-linux-x64.tar.gz';
const asset=(n=name)=>({name:n,size:4091101,digest:'sha256:'+'a'.repeat(64),browser_download_url:`${base}/download/${tag}/${n}`});
const catalog=(a=[asset()])=>({tag_name:tag,prerelease:false,assets:a});
const request=(target,method='GET')=>new Request('https://vimp.app/download/server/'+target,{method});
const mock=(c)=>async(url,opts)=>{ assert.equal(url,base+'/v1/latest/stable'); assert.equal(opts.redirect,'error'); return Response.json(c); };
test('each platform and signed verification file resolves exact published filename',()=>{
 for(const [target,n] of Object.entries({win64:'VI-MP-server-v0.4.0-win64.zip','linux-x64':name,'linux-arm64':'VI-MP-server-v0.4.0-linux-arm64.tar.gz',checksums:'SHA256SUMS.txt',signature:'SHA256SUMS.txt.sig'})) assert.equal(selectServerDownload(catalog([asset(n)]),target),base+'/download/'+tag+'/'+n);
});
test('new stable version needs no website deployment',()=>{
 const next='v0.5.1', n='VI-MP-server-v0.5.1-linux-x64.tar.gz';
 assert.equal(selectServerDownload({tag_name:next,prerelease:false,assets:[{...asset(n),browser_download_url:base+'/download/'+next+'/'+n}]},'linux-x64'),base+'/download/'+next+'/'+n);
});
test('rejects beta, malformed tag, duplicates, unexpected or absent assets, bad digest, bad size, foreign origin',()=>{
 for(const c of [{...catalog(),prerelease:true},{...catalog(),tag_name:'v0.4.0-beta.4'},{...catalog(),tag_name:'../../admin'},catalog([]),catalog([asset(),asset()]),catalog([asset('unrelated.zip')]),catalog([{...asset(),digest:'sha256:no'}]),catalog([{...asset(),size:0}]),catalog([{...asset(),browser_download_url:'https://evil.test/'+name}]),catalog([{...asset(),browser_download_url:base+'/download/'+tag+'/'+name+'?x=1'}])]) assert.equal(selectServerDownload(c,'linux-x64'),null);
 assert.equal(selectServerDownload(catalog(),'__proto__'),null);
});
test('GET and HEAD route, canonical 302 and no cached location', async()=>{
 for(const method of ['GET','HEAD']) {
  const r=await serverDownload(request('linux-x64',method),mock(catalog()));
  assert.equal(r.status,302);assert.equal(r.headers.get('location'),base+'/download/'+tag+'/'+name);assert.equal(r.headers.get('cache-control'),'no-store');
 }
});
test('unknown routes never fetch; known POST fails without fetch',async()=>{
 const f=async()=>assert.fail('unexpected fetch');
 assert.equal((await serverDownload(request('unknown'),f)).status,404);
 assert.equal((await serverDownload(request('linux-x64','POST'),f)).status,405);
 assert.equal(serverDownloadPath('/download/server/linux-x64'),true);
 assert.equal(serverDownloadPath('/download/server'),true);
 assert.equal(serverDownloadPath('/download'),false);
 assert.equal(serverDownloadPath('/download/beta'),false);
});
test('upstream failures and missing artifact give 503 and never redirect',async()=>{
 for(const f of [mock(catalog([])),async()=>new Response('bad',{status:502}),async()=>{throw Error('timeout')},async()=>new Response('bad')]){
  const r=await serverDownload(request('linux-x64'),f); assert.equal(r.status,503); assert.equal(r.headers.get('location'),null);
 }
});

test("service binding calls the exact public stable catalogue with receiver intact", async()=>{
 const binding={fetch(url,opts){assert.equal(this,binding);assert.equal(url,base+"/v1/latest/stable");assert.equal(opts.method,"GET");return Response.json(catalog());}};
 const response=await serverDownload(request("linux-x64"),stableCatalogFetch({UPDATES:binding}));
 assert.equal(response.status,302);assert.equal(response.headers.get("location"),base+"/download/"+tag+"/"+name);
});

test("complete published snapshot is used only if live lookup fails",async()=>{
 const c=catalog([asset('VI-MP-server-v0.4.0-win64.zip'),asset(name),asset('VI-MP-server-v0.4.0-linux-arm64.tar.gz'),asset('SHA256SUMS.txt'),asset('SHA256SUMS.txt.sig')]);
 const failed=await serverDownload(request('linux-x64'),async()=>new Response('bad',{status:503}),async()=>c);
 assert.equal(failed.status,302);assert.equal(failed.headers.get('x-vimp-catalog-source'),'snapshot');assert.equal(failed.headers.get('x-vimp-catalog-status'),'http-503');
 assert.equal((await serverDownload(request('linux-x64'),mock(c),()=>assert.fail('fallback used'))).headers.get('x-vimp-catalog-source'),'live');
 assert.equal((await serverDownload(request('linux-x64'),async()=>new Response('bad',{status:503}),async()=>catalog())).status,503);
});

test("platforms expose only actual client artifacts and mark preview builds",()=>{
 const mac=asset('VI-MP-Launcher-v0.4.0-macos-universal-preview.zip'), server=asset('VI-MP-server-v0.4.0-linux-x64.tar.gz'), linux=asset('VI-MP-v0.4.0-linux-x64.tar.gz');
 assert.deepEqual(Object.keys(availableClients(catalog([mac,server]))),['macos']);
 assert.equal(availableClients(catalog([mac])).macos.preview,true);
 assert.equal(availableClients(catalog([linux]))['linux-x64'].preview,false);
 assert.deepEqual(availableClients(catalog([{...mac,browser_download_url:'https://evil.test/file'}])),{});
 assert.deepEqual(availableClients({...catalog([mac]),prerelease:true}),{});
 assert.deepEqual(availableClients(catalog([server])),{});
});
test("catalog availability explicitly removes missing Linux and returns validated Mac asset",async()=>{
 const c=catalog([asset('VI-MP-server-v0.4.0-win64.zip'),asset(name),asset('VI-MP-server-v0.4.0-linux-arm64.tar.gz'),asset('SHA256SUMS.txt'),asset('SHA256SUMS.txt.sig'),asset('VI-MP-Launcher-v0.4.0-macos-universal-preview.zip')]);
 const req=new Request('https://vimp.app/download/platforms.json');
 const r=await platformOptions(req,mock(c));assert.equal(r.status,200);assert.deepEqual(Object.keys((await r.json()).platforms),['macos']);
 const cached=await platformOptions(req,async()=>new Response('bad',{status:503}),async()=>c);assert.equal(cached.headers.get('x-vimp-catalog-source'),'snapshot');
});
