// オフライン閲覧用の service worker。
// scripts/build-index.mjs が BUILD（内容のハッシュ）と FILES（全ガイドと assets）を埋めて _site/sw.js に書き出す。
const BUILD = "dev";
const FILES = [];
const CACHE = "tg-" + BUILD;

// 足りないファイルだけ取りに行く。1 本の失敗で全体を止めない（一覧ページの「すべてオフライン保存」で再試行できる）
async function precache() {
  const cache = await caches.open(CACHE);
  await Promise.allSettled(FILES.map(async (f) => {
    if (await cache.match(f)) return;
    const res = await fetch(f, { cache: "reload" });
    if (res.ok) await cache.put(f, res);
  }));
}

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(precache());
});

// デプロイが変わったら（BUILD が変わったら）古いキャッシュを消す
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("tg-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("message", (e) => {
  if (e.data === "cache-all") e.waitUntil(precache());
});

// キャッシュ優先で表示し、裏でネットワークから取り直してキャッシュを更新する
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const update = fetch(req).then((res) => {
      if (res.ok) e.waitUntil(cache.put(req, res.clone()));
      return res;
    });
    if (!hit) return update;
    e.waitUntil(update.catch(() => {}));
    return hit;
  }));
});
