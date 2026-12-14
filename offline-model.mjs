import {MODEL_FILES} from "./model-artifacts.mjs";

export const MODEL_ID = "Qwen2.5-0.5B-Instruct-q4f16_1-MLC";
export const MODEL_KEY = "qwen25-05b-q4f16-webllm-0285-32ff081-v1";
export const MODEL_ROOT = "./__swarm_model__/" + MODEL_KEY + "/resolve/assets/";
const LEGACY = "https://huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC/resolve/main/";

const fail = (code, message) => Object.assign(new Error(message), {code});
export function errorState(error) {
  if (error?.code) return error.code;
  const text = error?.name + " " + error?.message;
  if (/quota|disk full/i.test(text)) return "storage-full";
  if (/DeviceLost|device (was )?lost|out.of.memory|allocation|RangeError/i.test(text)) return "memory-or-gpu";
  if (/WebGPUNotAvailable|ShaderF16|feature.*not supported|WebGPU.*available/i.test(text)) return "no-webgpu";
  return "init-failed";
}
export async function inspectModel({cacheStorage, base, fetchFile, digest, prepare = false, files = MODEL_FILES, onProgress = () => {}}) {
  const size = files.reduce((n, file) => n + file.bytes, 0);
  let index = 0, missing = 0, corrupt = 0, bytes = 0;
  const models = new Map();
  const sha256 = async data => Array.from(new Uint8Array(await digest("SHA-256", data)), b => b.toString(16).padStart(2, "0")).join("");
  const valid = async (data, spec) => data?.byteLength === spec.bytes && await sha256(data) === spec.sha256;
  const get = async response => response?.ok ? response.arrayBuffer() : null;
  let storedNames = await cacheStorage.keys();
  async function cache(name, create) {
    if (!models.has(name) && (create || storedNames.includes(name))) models.set(name, await cacheStorage.open(name));
    return models.get(name);
  }
  for (const spec of files) {
    const url = new URL(MODEL_ROOT + spec.file, base).href;
    const cacheName = "webllm/" + spec.scope;
    const store = await cache(cacheName, prepare);
    const response = await store?.match(url);
    let data = await get(response);
    if (!await valid(data, spec)) {
      const badPinnedCopy = Boolean(response);
      if (response) await store.delete(url); // discard only this pinned artifact
      // An existing v0.8.2 cache can be promoted offline if its bytes match the pinned release.
      // Keep old keys intact for rollback; this may use temporary additional disk space.
      const legacyUrl = spec.scope === "wasm" ? spec.source : new URL(spec.file, LEGACY).href;
      data = await get(await store?.match(legacyUrl));
      if (!await valid(data, spec)) {
        if (!prepare) {
          if (badPinnedCopy) corrupt++; else missing++;
          continue;
        }
        data = await get(await fetchFile(spec.source));
        if (!await valid(data, spec)) throw fail("invalid-asset", "Не совпала контрольная сумма: " + spec.file);
      }
      await store.put(url, new Response(data, { headers: { "content-type": spec.type } }));
    }
    bytes += spec.bytes;
    onProgress({index: ++index, count: files.length, bytes, total: size});
  }
  return {state: corrupt ? "corrupt" : missing === files.length ? "missing" : missing ? "partial" : "downloaded", bytes};
}

export function createLocalModel({ inspect, load, gpuAvailable, onChange = () => {} }) {
  let pending = null, engine = null;
  let state = {download: "unknown", engine: "idle", offline: "unverified"};
  const update = patch => { state = {...state, ...patch}; onChange({...state}); };
  const getState = () => ({...state});
  function start({prepare = false} = {}) {
    if (pending) return pending;
    if (engine) return Promise.resolve(engine);
    update({engine: "checking", error: null});
    pending = Promise.resolve().then(async () => {
      try {
        const result = await inspect(prepare);
        update({download: result.state});
        if (result.state !== "downloaded") {
          update({engine: "idle"});
          return null;
        }
        if (!gpuAvailable()) throw fail("no-webgpu", "WebGPU недоступен.");
        update({engine: "initializing"});
        engine = await load();
        if (!engine) throw fail("init-failed", "WebLLM не вернул движок.");
        update({engine: "initialized"});
        return engine;
      } catch (error) {
        const code = errorState(error);
        const download = (state.download !== "downloaded" && prepare)
          ? (code === "invalid-asset" ? "corrupt" : "partial")
          : state.download;
        update({download, engine:"failed", error:code});
        throw error;
      } finally { pending = null; }
    });
    return pending;
  }
  async function invalidate(error) {
    const old = engine;
    engine = null;
    update({engine:"failed", error:errorState(error)});
    try { await old?.unload?.(); } catch {}
  }
  return {start, getState, invalidate};
}
