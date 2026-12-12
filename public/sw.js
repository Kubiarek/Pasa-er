const CACHE_NAME = "pasazer-shell-v5";
const SHELL_URLS = ["/icons/icon-192.png", "/icons/icon-512.png"];

const OFFLINE_HTML = `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>Pasażer — brak połączenia</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0b0d10; color: #f3f4f6; display: grid; place-items: center; min-height: 100vh; padding: 24px; }
    .card { max-width: 380px; background: #14171d; border: 1px solid rgba(255,255,255,0.08); border-radius: 20px; padding: 28px; text-align: center; }
    h1 { font-size: 19px; margin: 0 0 10px; letter-spacing: -0.02em; }
    p { font-size: 14px; color: #9ca3af; line-height: 1.5; margin: 0 0 20px; }
    .btn { display: inline-block; background: #10b981; color: #fff; text-decoration: none; border-radius: 12px; padding: 10px 18px; font-weight: 600; font-size: 14px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Brak połączenia z internetem</h1>
    <p>Pasażer potrzebuje połączenia z siecią, aby pobrać bieżące odjazdy i pozycje pojazdów ZDiTM Szczecin.</p>
    <a class="btn" href="">Spróbuj ponownie</a>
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

// Obsługa kliknięcia w aktywne powiadomienie przejazdu (styl Bolt: „Nie zdążyłem” / „Zakończ” / otwórz trasę)
self.addEventListener("notificationclick", (event) => {
  const action = event.action;
  const isOngoingTrip = event.notification.tag === "pasazer-active-trip";

  if (action === "stop") {
    event.notification.close();
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: "PASAZER_STOP_ACTIVE_TRIP" });
        }
      }),
    );
    return;
  }

  // Dla aktywnego przejazdu NIE zamykamy powiadomienia po kliknięciu, żeby zostało przypięte na pasku (Android/Desktop)!
  if (!isOngoingTrip) {
    event.notification.close();
  }

  const targetUrl =
    action === "missed"
      ? "/zaplanowane?missed=1"
      : isOngoingTrip
        ? "/zaplanowane?active=1"
        : (event.notification.data?.url || "/zaplanowane");
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          if (action === "missed") {
            client.postMessage({ type: "PASAZER_TRIGGER_MISSED" });
          } else if (isOngoingTrip) {
            client.postMessage({ type: "PASAZER_OPEN_ACTIVE_TRIP" });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    }),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Nigdy nie cache'ujemy /api/* w SW — dane na żywo ZDiTM zawsze lecą prosto z serwera.
  if (url.pathname.startsWith("/api/")) return;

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

  if (url.pathname.startsWith("/icons/")) {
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
