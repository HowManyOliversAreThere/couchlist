// Lets the app open without a connection. List data is handled by the app itself (src/app/offline.ts).
const SHELL = "shell";
const POSTERS = "posters";
const MAX_POSTERS = 600;
const ICONS = ["/icon.svg", "/manifest.webmanifest"];

/** Saves the current page and its scripts and styles, then drops files from older versions. */
async function saveShell() {
  const page = await fetch("/", { cache: "no-cache" });
  if (!page.ok) return;
  const html = await page.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  const cache = await caches.open(SHELL);
  // Fonts are only named inside the stylesheets.
  for (const sheet of files.filter((file) => file.endsWith(".css"))) {
    const css = await (await fetch(sheet)).text();
    files.push(...[...css.matchAll(/url\((\/assets\/[^)]+?\.woff2)\)/g)].map((m) => m[1]));
  }
  const missing = [];
  for (const file of [...files, ...ICONS]) if (!(await cache.match(file))) missing.push(file);
  await cache.addAll(missing);
  // The page goes in last, so a saved page always has its files.
  await cache.put("/", page);
  const keep = new Set(["/", ...files, ...ICONS]);
  for (const request of await cache.keys()) {
    if (!keep.has(new URL(request.url).pathname)) await cache.delete(request);
  }
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(saveShell());
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

async function openPage(request) {
  const saved = await caches.match("/", { cacheName: SHELL });
  const fresh = fetch(request);
  if (!saved) return fresh;
  // Prefer the latest version, but don't leave someone on a bad connection waiting.
  const slow = new Promise((resolve) => setTimeout(resolve, 3000, saved));
  return Promise.race([fresh.catch(() => saved), slow]);
}

async function openPoster(request) {
  const cache = await caches.open(POSTERS);
  const saved = await cache.match(request.url);
  if (saved) return saved;
  try {
    // Without CORS the response is opaque, which browsers count as several megabytes of storage.
    const fresh = await fetch(request.url, { mode: "cors", credentials: "omit" });
    if (fresh.ok) {
      await cache.put(request.url, fresh.clone());
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_POSTERS)).map((key) => cache.delete(key)));
    }
    return fresh;
  } catch {
    return fetch(request);
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET") return;
  if (url.origin === "https://image.tmdb.org") {
    event.respondWith(openPoster(request));
  } else if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
    // The API, including the Google sign-in redirect, always goes to the network.
  } else if (request.mode === "navigate") {
    event.respondWith(openPage(request));
    event.waitUntil(saveShell().catch(() => {}));
  } else if (url.pathname.startsWith("/assets/") || ICONS.includes(url.pathname)) {
    event.respondWith(caches.match(request, { cacheName: SHELL }).then((saved) => saved ?? fetch(request)));
  }
});
