/* global self, caches, fetch, URL, location */
const SHELL = 'bookworm-shell-v1'
const DATA = 'bookworm-data-v1'
const FONTS = 'bookworm-fonts-v1'
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com']
const SERVER_PAGES = ['/mcp', '/.well-known/', '/healthz']
const SESSION = '/api/auth/get-session'
const SIGN_OUT = '/api/auth/sign-out'
const MAX_DATA_ENTRIES = 300

function assetsOf(html) {
  return [...html.matchAll(/["'](\/assets\/[^"']+)["']/g)].map((match) => match[1])
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const response = await fetch('/')
      const html = await response.clone().text()
      const cache = await caches.open(SHELL)
      await cache.put('/', response)
      await cache.addAll(assetsOf(html))
      await self.skipWaiting()
    })()
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (![SHELL, DATA, FONTS].includes(name)) await caches.delete(name)
      }
      await self.clients.claim()
    })()
  )
})

function keep(event, cacheName, key, response) {
  const copy = response.clone()
  event.waitUntil(caches.open(cacheName).then((cache) => cache.put(key, copy)))
}

async function cached(cacheName, key, error) {
  const response = await caches.open(cacheName).then((cache) => cache.match(key))
  if (response) return response
  throw error
}

async function cacheFirst(event, cacheName) {
  const hit = await caches.open(cacheName).then((cache) => cache.match(event.request))
  if (hit) return hit
  const response = await fetch(event.request)
  if (response.ok || response.type === 'opaque') keep(event, cacheName, event.request, response)
  return response
}

async function networkFirst(event, cacheName) {
  try {
    const response = await fetch(event.request)
    if (response.ok) keep(event, cacheName, event.request, response)
    return response
  } catch (error) {
    return cached(cacheName, event.request, error)
  }
}

// Every page of the app is the same HTML. When a deploy changes it, the assets it no longer
// names are dropped.
async function refreshShell(response) {
  const cache = await caches.open(SHELL)
  const html = await response.clone().text()
  const previous = await cache.match('/')
  await cache.put('/', response)
  if (previous && (await previous.text()) === html) return
  const wanted = new Set(assetsOf(html))
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith('/assets/') && !wanted.has(pathname)) await cache.delete(request)
  }
}

async function page(event) {
  try {
    const response = await fetch(event.request)
    if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
      event.waitUntil(refreshShell(response.clone()))
    }
    return response
  } catch (error) {
    return cached(SHELL, '/', error)
  }
}

async function trim(cache) {
  const keys = await cache.keys()
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_DATA_ENTRIES))) {
    await cache.delete(key)
  }
}

// What the API last answered is kept for reading offline, and dropped once the session is gone.
async function data(event, isSession) {
  let response
  try {
    response = await fetch(event.request)
  } catch (error) {
    return cached(DATA, event.request, error)
  }
  const signedOut =
    response.status === 401 ||
    (isSession && response.ok && (await response.clone().json()) === null)
  if (signedOut) {
    event.waitUntil(caches.delete(DATA))
  } else if (response.ok) {
    const copy = response.clone()
    event.waitUntil(
      caches.open(DATA).then(async (cache) => {
        await cache.put(event.request, copy)
        await trim(cache)
      })
    )
  }
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET') {
    if (url.origin === location.origin && url.pathname === SIGN_OUT) {
      event.waitUntil(caches.delete(DATA))
    }
    return
  }
  if (FONT_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(event, FONTS))
    return
  }
  if (url.origin !== location.origin) return
  const { pathname } = url
  if (pathname.startsWith('/api/')) {
    const isSession = pathname === SESSION
    if (isSession || !(pathname.startsWith('/api/auth/') || pathname.startsWith('/api/export/'))) {
      event.respondWith(data(event, isSession))
    }
    return
  }
  if (request.mode === 'navigate') {
    if (!SERVER_PAGES.some((prefix) => pathname.startsWith(prefix))) event.respondWith(page(event))
    return
  }
  event.respondWith(
    pathname.startsWith('/assets/') ? cacheFirst(event, SHELL) : networkFirst(event, SHELL)
  )
})
