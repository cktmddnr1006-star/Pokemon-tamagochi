/* ==========================================================================
   sw.js — 포켓몬 다마고치 서비스 워커
   앱 셸은 설치 시 선캐시, 공식 아트워크는 런타임 캐시(LRU 700장)
   ========================================================================== */
const VERSION = 'v1.0.22';
const SHELL = 'ptm-shell-' + VERSION;
const ART = 'ptm-art-' + VERSION;

const SHELL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './js/types.js',
  './js/data.js',
  './js/content.js',
  './js/gacha.js',
  './js/state.js',
  './js/sfx.js',
  './js/bgm.js',
  './js/battle.js',
  './js/ui.js',
  './js/screens.js',
  './js/app.js',
  './data/pokemon_db.json',
  './assets/field-meadow.webp',
  './assets/field-lake.webp',
  './assets/field-cave.webp',
  './assets/field-volcano.webp',
  './assets/field-plant.webp',
  './assets/field-nightforest.webp',
  './assets/field-sky.webp',
  './assets/field-ruins.webp',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png'
];

const ART_HOSTS = ['raw.githubusercontent.com', 'cdn.jsdelivr.net'];
const ART_MAX = 700;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await Promise.all(SHELL_FILES.map(async (url) => {
      try {
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (res && res.ok) await cache.put(url, res);
      } catch (err) { /* 일부 실패해도 설치는 계속 */ }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(k => k !== SHELL && k !== ART)
      .map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function trimCache(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  if (keys.length > max) {
    for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 공식 아트워크: 캐시에 있으면 즉시, 없으면 네트워크로 그대로 통과
  // (페이지 쪽 PMG.cacheArt가 성공한 이미지를 캐시에 채워 오프라인에서도 보입니다)
  if (ART_HOSTS.indexOf(url.hostname) !== -1 && url.pathname.indexOf('sprites') !== -1) {
    event.respondWith((async () => {
      const cache = await caches.open(ART);
      const hit = await cache.match(req);
      if (hit) return hit;
      return fetch(req);
    })());
    return;
  }

  if (url.origin !== self.location.origin) return;

  /* 10차 패치 — 2인 협동 레이드 방 API 는 절대 캐시하지 않고 항상 네트워크로 통과한다
     (방 상태·보스 HP 는 실시간이므로 캐시가 끼면 두 폰이 다른 HP 를 보게 된다) */
  if (url.pathname.indexOf('/api/') === 0) {
    event.respondWith(fetch(req).catch(() => new Response(
      JSON.stringify({ ok: false, error: '서버에 연결할 수 없어요.' }),
      { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } })));
    return;
  }

  // 앱 셸: 캐시 우선 → 네트워크 → 캐시 저장
  event.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) {
      if (req.mode === 'navigate' || url.pathname.endsWith('.json')) {
        fetch(req).then((res) => { if (res && res.ok) cache.put(req, res); }).catch(() => {});
      }
      return hit;
    }
    try {
      const res = await fetch(req);
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    } catch (err) {
      if (req.mode === 'navigate') {
        const fallback = await cache.match('./index.html');
        if (fallback) return fallback;
      }
      return new Response('오프라인입니다. 한 번 실행한 뒤에는 오프라인에서도 동작합니다.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});
