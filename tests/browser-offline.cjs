/* Desktop verification harness. Does NOT provide physical iPhone evidence.
   Node + Playwright required. Optional REAL_ARTIFACTS_DIR points at separately downloaded model assets. */
const {chromium}=require("playwright");
const {createServer}=require("node:http");
const {readFile,mkdtemp,rm,stat}=require("node:fs/promises");
const {createReadStream}=require("node:fs");
const {createHash}=require("node:crypto");
const {join,resolve,extname,basename}=require("node:path");
const {tmpdir}=require("node:os");
const assert=require("node:assert/strict");
const root=resolve(__dirname,"..");
const types={".js":"application/javascript",".mjs":"application/javascript",".html":"text/html; charset=utf-8",".json":"application/json",".webmanifest":"application/manifest+json",".css":"text/css",".wasm":"application/wasm",".svg":"image/svg+xml",".png":"image/png"};
const bopts={args:["--no-sandbox","--enable-unsafe-webgpu","--use-angle=swiftshader","--enable-unsafe-swiftshader"], headless:true};
if (process.env.BROWSER_EXECUTABLE) bopts.executablePath=process.env.BROWSER_EXECUTABLE;
const sha=b=>createHash("sha256").update(b).digest("hex");
const mockFile={file:"tiny.bin",scope:"model",type:"application/octet-stream",bytes:4,sha256:sha("abcd")};
const fixtureModel=`export const prebuiltAppConfig={model_list:[{model_id:'Qwen2.5-0.5B-Instruct-q4f16_1-MLC'}]};
export class MLCEngine{
 async reload(){globalThis.fixtureLoads=(globalThis.fixtureLoads||0)+1;
 const fail=localStorage.getItem('TEST_GPU_FAILURE'); if(fail) throw Error(fail);}
 get chat(){return {completions:{create: async()=>({choices:[{message:{content:'Ответ тестового движка'}}]})}}}
}`;
async function main(){
const actual=!!process.env.REAL_ARTIFACTS_DIR;
const files=actual?(await import("../model-artifacts.mjs")).MODEL_FILES:[mockFile];
let downloads=0, syntheticServerRequests=0;
const server=createServer(async (req,res)=>{
 try {
  const u=new URL(req.url,"http://127.0.0.1");const path=u.pathname;
  if(path.includes("/__swarm_model__/"))syntheticServerRequests++;
  if(!path.startsWith("/swarm-one/")){res.writeHead(404).end();return;}
  const name=path.slice("/swarm-one/".length)||"index.html";
  if(name==="model-artifacts.mjs") {
   res.writeHead(200,{"content-type":types[".mjs"]}).end("export const MODEL_FILES="+ JSON.stringify(files.map(file=>({...file,source:"./fixtures/"+file.file}))));
   return;
  }
  if(name.startsWith("fixtures/")) {
   downloads++;
   if(!actual){res.writeHead(200).end("abcd");return;}
   const filename=basename(name); assert.ok(files.some(f=>f.file===filename));
   const file=join(process.env.REAL_ARTIFACTS_DIR,filename);
   res.writeHead(200,{"content-type":types[extname(file)]||"application/octet-stream","content-length":(await stat(file)).size});
   createReadStream(file).pipe(res);return;
  }
  if(name==="vendor/web-llm-0.2.85.mjs"&&!actual){res.writeHead(200,{"content-type":types[".mjs"]}).end(fixtureModel);return;}
  assert.ok(!name.includes(".."));
  const body=await readFile(join(root,name));
  res.writeHead(200,{"content-type":types[extname(name)]||"application/octet-stream"}).end(body);
 } catch {res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const url=`http://127.0.0.1:${server.address().port}/swarm-one/`;
const dir=await mkdtemp(join(tmpdir(),"swarm-browser-"));
let ctx,page;let attemptedDiagnostics=0;
async function open(offline=false) {
 ctx=await chromium.launchPersistentContext(dir,bopts);
 await ctx.route("https://ntfy.sh/**",route=>{attemptedDiagnostics++;return route.fulfill({status:200,body:"test"});});
 if(!actual) await ctx.addInitScript(()=>Object.defineProperty(navigator,"gpu",{value:{requestAdapter:async()=>({features:new Set(["shader-f16"])})},configurable:true}));
 await ctx.setOffline(offline);
 page=ctx.pages()[0]||await ctx.newPage();
 page.on("pageerror",x=>console.log("BROWSER ERROR",x.message));
 if(actual)page.on("console",x=>{if(x.type()==="error"||x.type()==="warning")console.log(x.type(),x.text().slice(0,400));});
 await page.goto(url+(offline?"":"#debug=synthetic_test_topic_1234567"));
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
}
const prefs=async()=>await page.locator('[data-target="settings"]').click();
const modelText=()=>page.locator("#modelNote").innerText();
const waitText=async(pattern)=>{await page.waitForFunction(p=>new RegExp(p).test(document.querySelector("#modelNote").textContent),pattern,{timeout:150000});};
const idb=async()=>await page.evaluate(()=>new Promise((resolve,reject)=>{
 const r=indexedDB.open("swarm-one");
 r.onsuccess=()=>{const q=r.result.transaction("kv").objectStore("kv").get("state");q.onsuccess=()=>resolve(q.result);q.onerror=reject;};
 r.onerror=reject;
}));
const chat=async txt=>{await page.locator('[data-target="chat"]').click();await page.locator('#promptInput').fill(txt);await page.locator('#sendButton').click();await page.waitForFunction(()=>document.querySelector(".message.assistant")&& !document.querySelector("#sendButton").disabled);};
try {
 await open(false);
 if(actual)console.log("adapter", await page.evaluate(async()=>{let a=await navigator.gpu?.requestAdapter();return {exists:!!a,f16:a?.features.has("shader-f16"),info:a?.info?.description||""}}));
 await waitText("модель не скачана");
 await prefs();await page.locator("#prepareModelButton").click();await waitText("модель запущена|не удалось запустить|не хватило памяти|нет подходящего WebGPU|не прошли проверку|загрузка модели неполная");
 console.log("online prepare:",await modelText(),"; downloads =",downloads);
 assert.equal(downloads,files.length);
 const assetCount=await page.evaluate(async()=> {
   let n=0;for(const ns of ["webllm/config","webllm/model","webllm/wasm"])n+=(await (await caches.open(ns)).keys()).length;return n;
 });
 assert.equal(assetCount,files.length);
 if(actual && !(await modelText()).includes("модель запущена")) {
   await ctx.close();await open(true);
   await waitText("модель запущена|не удалось запустить|не хватило памяти|нет подходящего WebGPU");
   console.log("cold offline, real WebLLM assets, GPU limitation:",await modelText());
   assert.equal(downloads,files.length);assert.equal(syntheticServerRequests,0);
   console.log("REAL ASSETS VALIDATED / REAL INFERENCE NOT CONFIRMED");return;
 }
 await chat(actual?"Скажи только: готово":"Первый синтетический тест");
 assert.equal((await idb()).ledger.at(-1).verificationScope,"none");
 await ctx.close();await open(true);
 await waitText("модель запущена");assert.equal((await idb()).chats.length,2);
 await chat(actual?"Сколько будет 2 плюс 3?":"Второй синтетический тест");
 const stored=await idb();
 assert.equal(stored.chats.length,4);assert.equal(stored.ledger.at(-1).status,"complete");
 console.log("cold offline completed",stored.chats.at(-1).text.slice(0,130));
 await prefs();await page.locator("#depthSelect").selectOption("s1");
 await chat("Третий тест в режиме S1");
 assert.equal((await idb()).ledger.at(-1).verificationPerformed,true);
 if(!actual) {
  await page.evaluate(async()=>{const c=await caches.open("webllm/model");const [k]=await c.keys();await c.put(k,new Response("wxyz"));});
  await ctx.close();await open(true);
  await waitText("кэш модели повреждён");assert.equal((await idb()).chats.length,6);
  await ctx.close();await open(false);
  await waitText("модель не скачана");
  await prefs();await page.locator("#prepareModelButton").click();await waitText("модель запущена");
  await page.evaluate(()=>localStorage.setItem("TEST_GPU_FAILURE","GPU out of memory"));
  await ctx.close();await open(true);await waitText("не хватило памяти");assert.equal((await idb()).chats.length,6);
  await page.evaluate(()=>{localStorage.removeItem("TEST_GPU_FAILURE");localStorage.setItem("swarm-text-init:qwen25-05b-q4f16-webllm-0285-32ff081-v1","1");});
  await ctx.close();await open(true);await waitText("предыдущий запуск прерван");
  assert.equal(await page.evaluate(()=>globalThis.fixtureLoads||0),0);
  await prefs();await page.locator("#prepareModelButton").click();await waitText("модель запущена");
  await ctx.close();await open(false);await waitText("модель запущена");
  assert.equal(attemptedDiagnostics,0);
  await prefs();await page.locator("#localOnlyToggle").uncheck();await chat("Сетевой тест после явного переключения");
  assert.ok(attemptedDiagnostics>0);
  await prefs();await page.locator("#localOnlyToggle").check();const baseline=attemptedDiagnostics;
  await chat("Повторная проверка localOnly");assert.equal(attemptedDiagnostics,baseline);
 }
 assert.equal(syntheticServerRequests,0);
 console.log(actual?"REAL DESKTOP INFERENCE PASS":"MOCK BROWSER PASS: persistence, cold restore, S0/S1, corruption, GPU failure and diagnostic egress");
}finally{
 if(ctx)await ctx.close();
 await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});
}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
