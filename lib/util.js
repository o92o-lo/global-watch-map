'use strict';
// Shared helpers: HTTP fetch with timeout/retry, small text utilities, logging.

const UA = 'Mozilla/5.0 (compatible; GlobalWatchMap/1.0; personal local dashboard)';

function log(tag, ...args) {
  const t = new Date().toISOString().slice(11, 19);
  console.log(`[${t}] ${String(tag).padEnd(8)}`, ...args);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Fetch a URL. Returns { status, buffer }. Throws on network error, timeout
 * or a non-2xx status (unless allow404 and the status is 404).
 */
async function fetchRaw(url, { timeout = 25000, headers = {}, retries = 1, allow404 = false } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeout),
      });
      if (res.status === 404 && allow404) return { status: 404, buffer: Buffer.alloc(0) };
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const buffer = Buffer.from(await res.arrayBuffer());
      return { status: res.status, buffer };
    } catch (e) {
      lastErr = e;
      // Do not hammer a server that said "too many requests" or "forbidden".
      if (e.status === 429 || e.status === 403 || e.status === 401) break;
      if (attempt < retries) await sleep(800 * (attempt + 1));
    }
  }
  const msg = lastErr && lastErr.name === 'TimeoutError' ? 'timeout' : (lastErr && lastErr.message) || 'fetch failed';
  const err = new Error(msg);
  err.status = lastErr && lastErr.status;
  throw err;
}

async function fetchText(url, opts) {
  const { buffer } = await fetchRaw(url, opts);
  return buffer.toString('utf8');
}

async function fetchJson(url, opts) {
  const text = await fetchText(url, { ...opts, headers: { Accept: 'application/json', ...((opts && opts.headers) || {}) } });
  return JSON.parse(text);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };

function decodeEntities(s) {
  if (!s) return '';
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    const v = ENTITIES[code.toLowerCase()];
    return v === undefined ? m : v;
  });
}

function stripHtml(s) {
  if (!s) return '';
  let t = decodeEntities(String(s).replace(/<[^>]*>/g, ' '));
  // Feeds often entity-escape their HTML, so markup can show up only after decoding.
  if (/<\/?[a-z][^>]*>/i.test(t)) t = decodeEntities(t.replace(/<\/?[a-z][^>]*>/gi, ' '));
  return t.replace(/\s+/g, ' ').trim();
}

function hash(str) {
  // FNV-1a 32-bit, as a short base36 id.
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function clip(s, n) {
  if (!s) return '';
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
}

function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Only http(s) links are ever passed on to the browser. */
function safeUrl(url) {
  if (typeof url !== 'string') return '';
  const u = url.trim();
  return /^https?:\/\//i.test(u) ? u : '';
}

module.exports = { UA, log, sleep, fetchRaw, fetchText, fetchJson, decodeEntities, stripHtml, hash, clip, domainOf, safeUrl };
