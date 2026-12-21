const VERSION = "swarm-one-shell-v0.8.3-goal.1";
const PREVIOUS_SHELLS = new Set([VERSION, "swarm-one-shell-v0.8.3", "swarm-one-v0.8.2"]);
const SHELL = [
  "./index.html", "./styles.css", "./app.js?v=0.8.3-goal.1", "./dev-share.js?v=2",
  "./offline-model.mjs", "./runtime-policy.mjs", "./model-artifacts.mjs",
  "./vision-worker.js?v=0.8.3-goal.1", "./vendor/web-llm-0.2.85.mjs",
  "./manifest.webmanifest", "./assets/icon.svg", "./assets/icon-180.png",
  "./assets/icon-192.png", "./assets/icon-512.png"
];
const at = path => new URL(path, self.registration.scope).href;
const shellURLs = new Set(SHELL.map(at));
const modelPrefix = at("./__swarm_model__/");

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(SHELL.map(p => new Request(at(p), {cache: "reload"})));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (/^swarm-one-(shell-)?v\d/.test(k) && !PREVIOUS_SHELLS.has(k)) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});
self.addEventListener("message", event => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data?.type === "SWARM_SHELL_STATUS" && event.ports[0]) {
    event.waitUntil((async () => {
      const flags = await Promise.all([...shellURLs].map(url => caches.match(url,{cacheName:VERSION})));
      event.ports[0].postMessage({version: VERSION, complete: flags.every(x => x?.ok)});
    })());
  }
});
self.addEventListener("fetch", event => {
  const {request} = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.href.startsWith(modelPrefix)) {
    // Virtual model paths MUST NEVER reach the server, even on a cache miss.
    event.respondWith((async () => {
      for (const cacheName of ["webllm/config", "webllm/wasm", "webllm/model"]) {
        const saved = await caches.match(request, {cacheName});
        if (saved?.ok) return saved;
      }
      return new Response("Pinned local model asset not in cache", {status: 503});
    })());
    return;
  }
  if (request.mode === "navigate" && (url.pathname === new URL(self.registration.scope).pathname || url.pathname === new URL(at("./index.html")).pathname)) {
    event.respondWith(caches.match(at("./index.html"), {cacheName:VERSION}).then(r => r?.ok ? r : fetch(request)));
    return;
  }
  if (shellURLs.has(url.href)) {
    event.respondWith(caches.match(request, {cacheName:VERSION}).then(r => r?.ok ? r : fetch(request)));
  } else if (url.searchParams.get("v") === "0.8.3") {
    event.respondWith(caches.match(request, {cacheName:"swarm-one-shell-v0.8.3"}).then(r => r?.ok ? r : fetch(request)));
  } else if (url.searchParams.get("v") === "0.8.2" || url.href === at("./dev-share.js?v=1")) {
    // Existing documents in the previous version can finish while this version takes control.
    event.respondWith(caches.match(request, {cacheName:"swarm-one-v0.8.2"}).then(r => r?.ok ? r : fetch(request)));
  }
});
