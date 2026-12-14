# SWARM One v0.8.3 · Offline recovery candidate
Base: `45beb029d1d392cf41f31cd5903a79d96b07c2d4`. No release, no automatic deployment and no paid dependency. Scope: text model and shell. Vision is a separate optional pipeline; offline Vision is not claimed.

## Investigation and changes
| Finding in 0.8.2 | v0.8.3 implementation |
|---|---|
| Boot restores IndexedDB but not WebLLM; first prompt falls into DEMO. | Boot verifies locally available artifacts, migrates exact matching legacy keys locally, and starts one shared restore; submit waits for it. Automatic restore never downloads missing model files. |
| Concurrent ensureEngine returns null; a GPU/tab crash can repeat on each reopen. | Shared in-flight promise, distinct error states, engine invalidation and an interruption marker that leaves the next retry to the user. Successful initialization clears the marker. |
| Truthy string in S0/DEMO or Vision-only makes UI/Ledger overclaim verification. | Explicit verifier completion in S1–S3 only; Vision-only status separated; pre-existing reports/logs not rewritten. Multiple candidate, Critic, Verifier, Repair, post-check and Judge steps are still present where the original modes used them. |
| Shell misses dev-share and relies on remote WebLLM module/redirects. | Pinned same-origin ESM, all shell and direct imports precached on install; no caching of unvalidated navigation. Model virtual paths are cache-only, not sent to server. Last version's shell retained for existing clients. |
| DEV sent even with localOnly enabled or settings still loading. | Gate requires preferences hydrated and exact localOnly=false, explicit topic and online; remove keepalive and never queue a remote send. Remote and manual-share event payloads are allowlisted; no raw error text, stack, filenames, full URL/hash, user agent, prompt or capsule. |

## Full artifact path
- Text ESM: original NPM `@mlc-ai/web-llm@0.2.85/lib/index.js`, a Rollup bundle. It has no executable ESM static or dynamic external imports. It incorporates runtime/TVM, tokenizer, XGrammar and embedded support WASM; the runtime's model WASM is a separate artifact. The optional source map is not executable. NPM tarball integrity and the bundle hash are in `vendor/README.md`.
- Text model: official [MLC Qwen revision](https://huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC/tree/32ff081fe7e4dfe4ffb167b94c66fdf11e02b8ad). `mlc-chat-config.json`, `tokenizer.json`, `tensor-cache.json`, all 8 shards listed by that manifest, and the separately pinned Qwen2 0.5B q4f16 WebGPU WASM. Total verified inventory: 289,982,565 bytes; largest shard 68,067,328 bytes. `ndarray-cache.json`, merges and alternative tokenizer files are not requested by the pinned runtime/config combination. Hugging Face may redirect to its file transport; SHA-256 + length of the final byte stream, not the redirect target, are checked.
- The package's `hasModelInCache` checks tensor manifest/keys only. This candidate instead checks every artifact. Online explicit preparation fetches only missing/corrupt assets, serially, into CacheStorage namespaces expected by WebLLM: `webllm/config`, `webllm/wasm`, `webllm/model`. Keys have a synthetic same-origin scope and pinned model key. CacheStorage holds one copy for a fresh v0.8.3 install, excluding normal browser implementation overhead. Existing v0.8.2 verified blobs can be carried over by local byte copy; legacy entries are retained so rollback may use nearly double disk space. Eviction or quota failure can still block restoration. No deletion of the `swarm-one` app IndexedDB (chats, settings, capsule, audit). A Recovery Capsule does not include model bytes.
- Restore reads cache and rechecks SHA-256, one file at a time, before asking GPU to initialize. This may cost startup time or temporary memory on iPhone. Text uses `shader-f16` and 2048-token context. An adapter may advertise WebGPU without that feature; an actual engine startup may still fail under memory pressure. Check both cases on target hardware.
- Vision worker has a separate Transformers/ONNX/WebGPU or WASM graph. The worker script is in the shell; its remote runtime/model are not part of this text guarantee.

## Minimal physical-iPhone sign-off
1. Open a separately approved HTTPS test build in Safari and install to Home Screen; run all subsequent steps in that installed instance. Record iPhone model, iOS version, app build, timestamp, and storage persistence result. Do not copy real chats into the evidence.
2. While online, save a synthetic local memory item; prepare text model, wait for both file and initialization statuses. Generate one short S0 answer; confirm report says verification did not run.
3. Force quit the Home Screen app. Enable Airplane Mode, separately confirm Wi‑Fi and cellular data are off. Reopen from Home Screen; no tap on Prepare. Confirm shell opens and the engine initializes. Submit a new synthetic prompt; verify an actual answer, not DEMO. Try one S1 verification and check the existing memory/chat remains.
4. Force quit and repeat once. If it crashes, record the interrupted state and expected manual retry; do not mark ready. In a separate expendable test profile, remove one model cache asset without deleting IndexedDB and repeat; expect the missing/corrupt state and no false verified label.
5. For diagnostic egress, online with a test DEV topic and localOnly=true, observe zero requests to the configured endpoint in Safari Web Inspector/network capture on an attached Mac. Use synthetic data only. Report observations and attach redacted evidence. Only a physical run can satisfy the project Offline Ready gate; this commit does not set that status automatically.

## Reproduce automated checks
```sh
node --test tests/offline.test.mjs
# Optional development dependency only: Playwright and a Chromium executable.
BROWSER_EXECUTABLE=/path/to/chrome-headless-shell node tests/browser-offline.cjs
# Optional genuine artifact check: put each file from model-artifacts.mjs in that directory.
REAL_ARTIFACTS_DIR=/path/to/verified-assets BROWSER_EXECUTABLE=/path/to/chrome-headless-shell node tests/browser-offline.cjs
```
The browser harness hosts a temporary copy under /swarm-one/ and uses an isolated persistent profile. Without REAL_ARTIFACTS_DIR the engine/model fixtures are substituted at the HTTP layer; product source is not switched to a test mode. With the directory configured it serves exact pinned bytes over a local mirror (not a live browser CORS test). Look for a distinct real inference verdict, not merely a successful process exit. Do not publish downloaded model weights or test profiles.

## Work log and results
1. Pinned base and checked repository head; the checkout matched the user-approved SHA. Two independent read-only passes checked dependencies/recovery and the five original faults. No shared analyses until those passes completed.
2. Traced the upstream NPM bundle, WebLLM cache implementation and official Qwen artifact manifest. Downloaded all 12 artifacts locally and checked size/SHA-256; no artifact bytes were committed. Verified npm distribution SRI.
3. Implemented the candidate in an isolated branch; added unit + desktop browser harness. The real runtime first exposed an unsupported WGSL f16 shader (not a missing model download). Added explicit adapter feature detection and preserved the classified UI result instead of overwriting it with the exception.
4. Node: 12 tests passed. Desktop Chromium with a fixture engine: process close/relaunch in one persisted profile with offline mode, new prompts, app data survival, S0/S1 reporting, corrupt cache, simulated GPU OOM/interrupted initialization and opt-in/localOnly diagnostic network counts. Genuine pinned bytes and the real WebLLM package: cached all 12 files, then revalidated files after a cold launch with network disabled and no repeated GET for model files. This desktop GPU lacked shader-f16, so no successful genuine generation was observed. No physical iPhone test.
5. External audit focus: cold migration disk overhead, Safari CacheStorage eviction/quota, real 2048-context allocation with shader-f16, resume/upgrade while multiple tabs are open, production-origin CORS/CDN, and the separately optional Vision path. Historical Ledger entries remain unchanged and may contain pre-0.8.3 indicators.
