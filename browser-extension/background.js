const NATIVE_HOST_NAME = 'com.wintheme.studio.media_bridge';
const MAX_FAVICON_BYTES = 96 * 1024;
const MAX_FAVICON_CACHE = 32;
const TAB_SNAPSHOT_TTL_MS = 12_000;
const MAX_TAB_SNAPSHOTS = 6;
let port = null;

/** @type {Map<string, string | null>} */
const faviconCache = new Map();
/** @type {Map<string, Promise<string | null>>} */
const faviconPending = new Map();
/** @type {Map<string | number, { snapshot: any; seenAt: number; activeTab: boolean }>} */
const tabSnapshots = new Map();

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function resolveFaviconDataUrl(faviconUrl) {
  if (!faviconUrl || typeof faviconUrl !== 'string') return null;
  if (faviconUrl.startsWith('data:image/')) {
    return faviconUrl.length <= 128_000 ? faviconUrl : null;
  }

  let cacheKey = faviconUrl;
  try {
    cacheKey = new URL(faviconUrl).origin;
  } catch {
    return null;
  }

  if (faviconCache.has(cacheKey)) {
    return faviconCache.get(cacheKey) ?? null;
  }
  if (faviconPending.has(cacheKey)) {
    return faviconPending.get(cacheKey);
  }

  const job = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(faviconUrl, {
        credentials: 'omit',
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      if (!res.ok) return null;
      const mime = (res.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
      if (!mime.startsWith('image/')) return null;

      const buf = await res.arrayBuffer();
      if (buf.byteLength === 0 || buf.byteLength > MAX_FAVICON_BYTES) return null;

      return `data:${mime};base64,${arrayBufferToBase64(buf)}`;
    } catch {
      return null;
    }
  })()
    .then((dataUrl) => {
      if (faviconCache.size >= MAX_FAVICON_CACHE) {
        const oldest = faviconCache.keys().next().value;
        if (oldest !== undefined) faviconCache.delete(oldest);
      }
      faviconCache.set(cacheKey, dataUrl);
      faviconPending.delete(cacheKey);
      return dataUrl;
    });

  faviconPending.set(cacheKey, job);
  return job;
}

function ensurePort() {
  if (port) return port;
  try {
    port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    port.onDisconnect.addListener(() => {
      port = null;
    });
  } catch {
    port = null;
  }
  return port;
}

function scoreEntry(entry) {
  const s = entry.snapshot;
  const playingScore = s.paused ? 0 : 100;
  const audibleScore = !s.paused && s.is_audible !== false ? 50 : 0;
  const activeScore = entry.activeTab ? 5 : 0;
  return playingScore + audibleScore + activeScore;
}

function flushSnapshots() {
  const now = Date.now();
  for (const [key, entry] of tabSnapshots.entries()) {
    if (now - entry.seenAt > TAB_SNAPSHOT_TTL_MS) {
      tabSnapshots.delete(key);
    }
  }
  if (tabSnapshots.size === 0) return;

  const sorted = Array.from(tabSnapshots.values()).sort((a, b) => {
    const diff = scoreEntry(b) - scoreEntry(a);
    if (diff !== 0) return diff;
    return b.seenAt - a.seenAt;
  });

  const primary = sorted[0].snapshot;
  const nativePort = ensurePort();
  if (!nativePort) return;
  try {
    nativePort.postMessage({
      ...primary,
      tab_snapshots: sorted.slice(0, MAX_TAB_SNAPSHOTS).map((e) => e.snapshot),
    });
  } catch {
    port = null;
  }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'wintheme-media-update' || !message.payload) return;

  const tabKey = sender?.tab?.id ?? 'default';
  const activeTab = Boolean(sender?.tab?.active);
  const { favicon_url: faviconUrl, ...rest } = message.payload;

  Promise.resolve(faviconUrl ? resolveFaviconDataUrl(faviconUrl) : null).then((faviconDataUrl) => {
    const snapshot = {
      ...rest,
      favicon_data_url: faviconDataUrl,
    };
    tabSnapshots.set(tabKey, { snapshot, seenAt: Date.now(), activeTab });
    flushSnapshots();
  });
});
