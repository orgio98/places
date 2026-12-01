// 방문 장소 아카이브 - 오프라인 지원용 서비스 워커
// index.html 과 같은 폴더에 올려 주세요.
//
// 동작 방식
//  - 앱 화면(index.html, icon.png): 온라인이면 항상 최신 파일을 받고, 오프라인이거나 응답이 느리면 기기에 저장해 둔 파일로 연다.
//  - 지도·사진 정보 라이브러리(Leaflet, exifr): 기기에 저장해 둔 파일을 쓴다.
//  - GitHub 동기화, 지역명 조회, 지도 배경 타일: 건드리지 않는다 (인터넷이 있어야 동작).

const VERSION = 'v1'; // 라이브러리 목록을 바꾸면 숫자를 올린다
const CACHE_PREFIX = 'places-archive-';
const CACHE = CACHE_PREFIX + VERSION;
const NETWORK_TIMEOUT_MS = 4000;

const APP_SHELL = ['./', './index.html', './icon.png'];

const LIB_HOSTS = ['unpkg.com', 'cdn.jsdelivr.net'];
const LIB_FILES = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  'https://cdn.jsdelivr.net/npm/exifr/dist/lite.umd.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 하나가 실패해도(예: icon.png 없음) 나머지는 저장한다
    await Promise.all(APP_SHELL.map(async (path) => {
      try {
        const res = await fetch(path, { cache: 'reload' });
        if (res.ok) await cache.put(path, res);
      } catch (e) { /* 오프라인 설치 등: 다음 접속 때 채워진다 */ }
    }));
    await Promise.all(LIB_FILES.map(async (url) => {
      try {
        const res = await fetch(url, { mode: 'cors' });
        if (res.ok) await cache.put(url, res);
      } catch (e) { /* 다음에 실제로 쓰일 때 저장된다 */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((n) => n.startsWith(CACHE_PREFIX) && n !== CACHE)
      .map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    const scopePath = new URL(self.registration.scope).pathname;
    if (!url.pathname.startsWith(scopePath)) return;
    if (url.pathname.endsWith('/sw.js')) return;
    event.respondWith(networkFirst(req));
    return;
  }

  if (LIB_HOSTS.includes(url.hostname)) {
    event.respondWith(libraryCacheFirst(req));
  }
  // 그 밖의 요청(GitHub API, 지역명 조회, 지도 타일 등)은 브라우저가 평소대로 처리
});

// 앱 화면: 최신 파일 우선, 안 되면 저장해 둔 파일
async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  let cached = await cache.match(req, { ignoreSearch: true });
  if (!cached && req.mode === 'navigate') cached = await cache.match('./index.html');

  const network = fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
    return res;
  });

  if (!cached) return network; // 저장해 둔 것이 없으면 네트워크 결과를 그대로 사용

  network.catch(() => {}); // 시간 초과 뒤에 실패해도 오류로 남지 않게
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS));
  try {
    const res = await Promise.race([network, timeout]);
    if (res && res.ok) return res;
  } catch (e) { /* 오프라인 */ }
  return cached;
}

// 라이브러리: 저장해 둔 파일 우선
async function libraryCacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  try {
    const res = await fetch(req.url, { mode: 'cors' });
    if (res.ok) cache.put(req.url, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    return fetch(req);
  }
}
