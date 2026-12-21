import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const app = read("app.js");
const section = (start, end) => {
  const a = app.indexOf(start), b = app.indexOf(end, a);
  assert(a >= 0 && b > a, start);
  return app.slice(a, b);
};
const source = section("function escapeForPrompt", "async function callModel")
  + section("function chooseMode", "function setRun")
  + section("function shuffle", "function demoResponse");

for (const [depth, count] of Object.entries({s0:1, s1:3, s2:5, s3:8})) {
  const calls = [];
  const ctx = vm.createContext({
    state: {settings:{depth}, memory:[{type:"REQUIREMENT",text:"goal-123"}, {type:"DRAFT",text:"private-456"}]},
    BLIND_MEMORY_TYPES: new Set(["FACT","REQUIREMENT","PREFERENCE"]),
    cancelRequested:false, setRun(){},
    async callModel(system, user) {
      calls.push({system,user});
      return "answer-" + calls.length;
    }
  });
  vm.runInContext(source,ctx);
  const out = await ctx.runSwarm("task-789");
  assert.equal(calls.length,count);
  assert.equal(out.final,"answer-" + count);
  assert.equal(out.verificationPerformed,depth !== "s0");
  assert.equal(calls.filter(c=>c.system.includes("Хранитель цели")).length, Number(depth==="s3"));
  for (const {system,user} of calls) {
    assert.match(system,/Не меняй цель/);
    assert.match(user,/task-789/);
    assert.match(user,/goal-123/);
    assert.doesNotMatch(user,/private-456/);
  }
  for(const c of calls.slice(0,out.candidates.length)) assert.doesNotMatch(c.user,/answer-/);
  if(depth==="s3") {
    assert.equal(out.goalKeeperCandidate,3);
    assert.match(calls[2].system,/останови доработку/);
    assert.match(calls[3].user,/answer-3/);
    assert.doesNotMatch(calls[3].user,/Хранитель цели/);
    assert.match(calls[7].user,/answer-7/);
    assert.match(calls[7].system,/Сохрани обязательные проверки/);
  }
  console.log(depth, count, "OK");
}
const version = app.match(/const APP_VERSION = "([^"]+)"/)[1];
assert(read("index.html").includes("app.js?v="+version));
const sw = read("service-worker.js");
for(const name of ["app.js","vision-worker.js"]) assert(sw.includes(name+"?v="+version));
assert(sw.includes("swarm-one-shell-v"+version));
assert(app.includes("swarm-one-shell-v"+version));
