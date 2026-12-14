import test from "node:test";
import assert from "node:assert/strict";
import {createHash, webcrypto} from "node:crypto";
import {readFile} from "node:fs/promises";
import {createLocalModel, inspectModel, MODEL_ROOT} from "../offline-model.mjs";
import {permitsRemoteDiagnostics, safeDiagnosticEvent, verificationSummary} from "../runtime-policy.mjs";

const hash = data => createHash("sha256").update(data).digest("hex");
const testFile = (file, scope, value) => ({file, scope, bytes:Buffer.byteLength(value), sha256:hash(value), type:"application/octet-stream", source:"https://upstream.test/"+file, value});
const files = [testFile("model.wasm","wasm","wasm"),testFile("params_shard_0.bin","model","aaaa"),testFile("params_shard_1.bin","model","bbbb")];
const base = "https://example.test/swarm/";
const virtual = name => new URL(MODEL_ROOT+name, base).href;
function caches() {
  const namespaces = new Map();
  return {keys:async()=>[...namespaces.keys()], open:async n=> {
    if (!namespaces.has(n)) namespaces.set(n,new Map());
    const m=namespaces.get(n);
    return {match:async u=>m.get(u)?.clone(),put:async(u,r)=>m.set(u,r.clone()),delete:async u=>m.delete(u)};
  }};
}
const setup = (cacheStorage, prepare=false, fetchFile = () => { throw Error("offline: no fetch permitted"); }) =>
  inspectModel({cacheStorage, prepare, files, base, fetchFile, digest:webcrypto.subtle.digest.bind(webcrypto.subtle)});
const source = url => new Response(files.find(f=>f.source===url).value);
test("empty, partial, fully downloaded, cold check with no fetch", async () => {
  const storage=caches(); assert.equal((await setup(storage)).state,"missing");
  await assert.rejects(setup(storage,true,url=>url.endsWith("_1.bin") ? Promise.reject(Error("network interrupted")) : source(url)), /interrupted/);
  assert.equal((await setup(storage)).state,"partial");
  let urls=[]; assert.equal((await setup(storage,true,url=>{urls.push(url);return source(url)})).state,"downloaded");
  assert.deepEqual(urls,[files[2].source]); assert.equal((await setup(storage)).state,"downloaded");
});
test("same-length corruption invalidates only bad asset, then explicit prepare repairs",async()=>{
  const storage=caches();await setup(storage,true,source);
  const c=await storage.open("webllm/model"); await c.put(virtual(files[1].file), new Response("zzzz"));
  assert.equal((await setup(storage)).state,"corrupt");
  assert.equal(await (await c.match(virtual(files[2].file))).text(),"bbbb");
  let urls=[]; await setup(storage,true,url=>{urls.push(url);return source(url)});
  assert.deepEqual(urls,[files[1].source]);
});
test("bad response or incorrect checksum never published into native cache",async()=>{
  const storage=caches();
  await assert.rejects(setup(storage,true,()=>new Response("evil")),e=>e.code==="invalid-asset");
  assert.equal((await setup(storage)).state,"missing");
});
test("cleared model artifacts leave unrelated namespace untouched",async()=>{
  const storage=caches(); await setup(storage,true,source);
  const c=await storage.open("unrelated");
  await c.put("safe",new Response("keep"));
  const md=await storage.open("webllm/model"); await md.delete(virtual(files[1].file));
  assert.equal((await setup(storage)).state,"partial");
  assert.equal(await (await c.match("safe")).text(),"keep");
});
test("initialized != offline verified; competing starts share one promise",async()=>{
  let inspectCount=0,loads=0, release;
  const gate=new Promise(r=>release=r);
  const m=createLocalModel({inspect:async()=>{inspectCount++;await gate;return {state:"downloaded"}},gpuAvailable:()=>true,load:async()=>({instance:++loads})});
  const a=m.start(); assert.equal(a,m.start({prepare:true}));release();
  assert.equal((await a).instance,1);
  assert.deepEqual([inspectCount,loads,m.getState().offline],[1,1,"unverified"]);
});
test("missing WebGPU never calls loader and preserves downloaded state",async()=>{
  const m=createLocalModel({inspect:async()=>({state:"downloaded"}),gpuAvailable:()=>false,load:()=>assert.fail()});
  await assert.rejects(m.start(),e=>e.code==="no-webgpu");
  assert.deepEqual([m.getState().download,m.getState().error],["downloaded","no-webgpu"]);
});
test("GPU/OOM failure after download retains files, permits retry",async()=>{
  let calls=0;
  const m=createLocalModel({inspect:async()=>({state:"downloaded"}),gpuAvailable:()=>true,load:async()=>{if (++calls===1) throw Error("Out of memory");return {unload(){}};}});
  await assert.rejects(m.start(),/memory/);assert.equal(m.getState().error,"memory-or-gpu");
  assert.equal(m.getState().download,"downloaded");await m.start();
  await m.invalidate(Error("GPU device lost"));assert.equal(m.getState().engine,"failed");
  assert.ok(await m.start());
});
test("localOnly fails closed before hydration and never leaks legacy payload",()=>{
  const args={hydrated:true,localOnly:false,online:true,topic:"x".repeat(22)};
  assert.equal(permitsRemoteDiagnostics(args),true);
  for (const patch of [{localOnly:true},{localOnly:null},{hydrated:false},{topic:"short"},{online:false}]) assert.equal(permitsRemoteDiagnostics({...args,...patch}),false);
  assert.deepEqual(safeDiagnosticEvent({stage:"failure",details:{filename:"private",task:"private",mode:"s0",progress:5,stack:"private"},ua:"private",page:"url#debug=private"}),{stage:"failure",details:{mode:"s0",progress:5}});
});
test("S0, demo, vision-preview and empty verification do not imply local verification",()=>{
  for (const flags of [{mode:"s0",verificationPerformed:true},{demo:true},{visionOnly:true},{verificationPerformed:false}]) {
    const r=verificationSummary({mode:"s2",verificationPerformed:true,verification:"done",...flags});
    assert.equal(r.verified,false);assert.equal(r.scope,"none");
  }
  assert.equal(verificationSummary({mode:"s1",verificationPerformed:true}).verified,true);
});
test("shell manifest covers HTML, PWA manifest icons and JS module sources",async()=>{
  const read=p=>readFile(new URL("../"+p,import.meta.url),"utf8");
  const [html,worker,app,offline,share,manifest]=await Promise.all(["index.html","service-worker.js","app.js","offline-model.mjs","dev-share.js","manifest.webmanifest"].map(read));
  const links=[...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map(m=>m[1]);
  const imports=[app,offline,share].flatMap(source=>[...source.matchAll(/from "(\.\/[^"]+)"/g)].map(m=>m[1]));
  for (const key of [...links,...imports,...JSON.parse(manifest).icons.map(i=>i.src),"./vendor/web-llm-0.2.85.mjs","./vision-worker.js?v=0.8.3"]) assert.ok(worker.includes('"'+key+'"'),key);
});
test("v0.8.2 legacy artifact keys migrate offline only if exact, without deleting rollback data",async()=>{
  const storage=caches();
  for(const f of files) {
    const old=f.scope==="wasm"?f.source:"https://huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC/resolve/main/"+f.file;
    const c=await storage.open("webllm/"+f.scope);await c.put(old,new Response(f.value));
  }
  assert.equal((await setup(storage)).state,"downloaded");
  assert.ok(await (await storage.open("webllm/wasm")).match(files[0].source));
  assert.ok(await (await storage.open("webllm/wasm")).match(virtual(files[0].file)));
});
test("synchronous inspection failure releases the pending attempt",async()=>{
  let count=0;
  const m=createLocalModel({inspect:()=>{if(!count++) throw Error("storage");return {state:"downloaded"}},gpuAvailable:()=>true,load:async()=>({})});
  await assert.rejects(m.start(),/storage/);
  assert.ok(await m.start());
});
