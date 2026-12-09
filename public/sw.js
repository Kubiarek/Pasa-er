const CACHE_NAME = "pasazer-shell-v2";
const SHELL_URLS = ["/", "/na-zywo", "/icons/icon-192.png", "/icons/icon-512.png"];

const OFFLINE_HTML = `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Pasażer — brak połączenia</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #f7f8f6; color: #14211d; display: grid; place-items: center; min-height: 100vh; padding: 24px; }
    .card { max-width: 380px; background: #fff; border: 1px solid #dce3de; border-radius: 24px; padding: 28px; text-align: center; }
    h1 { font-size: 20px; margin: 0 0 10px; }
    p { font-size: 14px; color: #52615b; line-height: 1.5; margin: 0 0 18px; }
    button { background: #29725a; color: #fff; border: 0; border-radius: 12px; padding: 10px 18px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Brak połączenia z internetem</h1>
    <p>Pasażer potrzebuje połączenia z siecią, aby pobrać bieżące odjazdy i pozycje pojazdów ZDiTM Szczecin.</p>
    <button onclick="location.reload()">Spróbuj ponownie</button>
  </div>
</body>
</html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Nigdy nie cache'ujemy /api/* w SW — dane na żywo ZDiTM zawsze lecą prosto z serwera.
  if (url.pathname.startsWith("/api/")) return;

  // Nawigacje HTML: NetworkFirst z bezpiecznym fallbackiem offline (nigdy nie zwraca undefined!).
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cached = (await caches.match(request)) || (await caches.match("/"));
          return (
            cached ||
            new Response(OFFLINE_HTML, {
              status: 503,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            })
          );
        }),
    );
    return;
  }

  // Statyczne zasoby (_next/static, ikony): StaleWhileRevalidate.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
            }
            return response;
          })
          .catch(() => cached || new Response("", { status: 504 }));
        return cached || networkFetch;
      }),
    );
  }
});
