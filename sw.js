/* Black Apron 対策 — オフライン用サービスワーカー
   2026-12-14：問題データ（.enc）には、ここでは触らない。index.html が自分で扱う：
     端末に置く場所はキャッシュ "bp-data"（名前に番号を付けない）。名前は「app.enc?v=番号.中身のしるし.鍵のしるし」「assets.enc?v=中身のしるし.鍵のしるし」で、
     ぴったり同じ名前のものが端末にあれば通信しない。無ければ通信で取り、開けたものを「その中身から作った名前」で置く。
     → 更新のたびに写真（約6MB）を取り直さない。ふだんの起動では .enc を通信で取らない。
   それまで（v60〜）は、ここで .enc をネット優先で取り、版を見ない名前で保存していた（開くたびに 10MB を書き直し、更新のたびに全部を取り直していた）。
   もっと前（〜BUILD 35）は、版を見ないでキャッシュ優先だったので、内容を更新しても端末に古いデータが残り続けた。
   いまの形は「キャッシュ優先」だが、名前に版が入っているので、古い中身が出ることは無い（index.html は下のとおり毎回ネット優先）。 */
const CACHE = "bp-cache-v556";
const DATA = "bp-data";   // index.html が .enc を置くキャッシュ。ここでは「消さない」だけ
const LOCAL = ["./index.html", "./manifest.webmanifest",
               "./icon-180.png", "./icon-192.png", "./icon-512.png", "./icon-512-maskable.png"];
/* Babel は不要になった（app.enc の中身が変換済みJSのため）。
   キャッシュに残っている旧世代は activate の掃除で CACHE ごと消える */
const CDN = [
  "https://unpkg.com/react@18.3.1/umd/react.production.min.js",
  "https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js",
];

/* 保存してよいレスポンスか（リダイレクト・エラー・認証画面は保存しない） */
const cacheable = (res) =>
  res && res.ok && !res.redirected && res.type !== "opaqueredirect";

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all([...LOCAL, ...CDN].map(async (u) => {
      try {
        /* React（版の入った URL。中身は変わらない）は、前のキャッシュにあれば写すだけ（更新のたびに取り直さない）。
           読み込むときは index.html の integrity が中身を確かめる */
        if (CDN.includes(u)) { const had = await caches.match(u); if (had && cacheable(had)) { await c.put(u, had); return; } }
        // cache:"reload" でブラウザのHTTPキャッシュを迂回し、必ず最新を取る
        let res = null;
        try { res = await fetch(u, { cache: "reload" }); } catch (err) {}
        /* 取れなかったら、前のキャッシュの写しで間に合わせる（電波の悪い所で入れ替わっても、次に電波の無い所で開けるように。
           前のキャッシュは activate で消えるので、ここで写さないと index.html が端末から無くなる。
           index.html は、開くたびにネット優先で取り直すので、古い写しが残り続けることは無い） */
        if (!cacheable(res)) res = await caches.match(u, { ignoreVary: true });
        if (cacheable(res)) await c.put(u, res);
      } catch (err) {}
    }));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    /* 番号つきの前のキャッシュを消す。"bp-data"（index.html が置いた .enc）は残す。
       前の形（〜BUILD 534）のキャッシュは、番号つきなので、ここで消える */
    const keys = await caches.keys();
    /* 前の形のキャッシュにある .enc は、"bp-data" に同じ名前のファイルがまだ無いときだけ移す
       （更新の途中で通信が切れても、次に電波の無い所で開いたときに、前の版で開けるように。新しい版が置けたら index.html が消す） */
    try {
      const d = await caches.open(DATA), have = (await d.keys()).map((r) => new URL(r.url).pathname);
      for (const k of keys) {
        if (k === CACHE || k === DATA) continue;
        const oc = await caches.open(k);
        for (const req of await oc.keys()) {
          const u = new URL(req.url);
          if (!u.pathname.endsWith(".enc") || have.includes(u.pathname)) continue;
          const res = await oc.match(req);
          if (res) { await d.put(u.origin + u.pathname, res); have.push(u.pathname); }
        }
      }
    } catch (err) {}
    await Promise.all(keys.filter((k) => k !== CACHE && k !== DATA).map((k) => caches.delete(k)));
    self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  /* Access の認証まわりには一切触らない */
  if (url.pathname.startsWith("/cdn-cgi/") || url.hostname.endsWith("cloudflareaccess.com")) return;
  /* 利用状況の集計（Cloudflare Web Analytics）のスクリプトは保存せず、毎回そのまま取りに行く */
  if (url.hostname.endsWith("cloudflareinsights.com")) return;
  /* バリスタバトルのサーバー（battle-worker、workers.dev）は部屋の状態なので保存せず、毎回そのまま取りに行く（v99） */
  if (url.hostname.endsWith("workers.dev")) return;

  /* ページ本体はネット優先。リダイレクトはブラウザに委ねる */
  if (req.mode === "navigate") {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.redirected) return Response.redirect(res.url, 302);
        if (cacheable(res)) {
          const c = await caches.open(CACHE);
          c.put("./index.html", res.clone()).catch(() => {});
        }
        return res;
      } catch (err) {
        const hit = await caches.match("./index.html", { ignoreVary: true });
        return hit || Response.error();
      }
    })());
    return;
  }

  /* 問題データ（.enc）には触らない。index.html が "bp-data" から出し、無ければ自分で取りに行く（頭の説明） */
  if (url.pathname.endsWith(".enc")) return;

  /* それ以外（JS・画像）はキャッシュ優先 */
  e.respondWith((async () => {
    const hit = await caches.match(req, { ignoreVary: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (cacheable(res)) {
        const c = await caches.open(CACHE);
        c.put(req, res.clone()).catch(() => {});
      }
      return res;
    } catch (err) {
      return Response.error();
    }
  })());
});
