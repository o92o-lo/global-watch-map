'use strict';
// Global Watch Map: local server.
// Serves the map page and keeps a set of live data sources fresh in the
// background. Zero dependencies: run with `node server.js`.

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const { log } = require('./lib/util');
const geo = require('./lib/geo');
const gdelt = require('./lib/sources/gdelt');
const wiki = require('./lib/sources/wiki');
const news = require('./lib/sources/news');
const hazards = require('./lib/sources/hazards');
const weather = require('./lib/sources/weather');

const PORT = parseInt(process.env.PORT, 10) || 8787;
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC = path.join(__dirname, 'public');
const DATA = path.join(__dirname, 'data');

// ── Background sources ──────────────────────────────────────────────────────
const SOURCES = [news, wiki, hazards.quakes, hazards.gdacs, hazards.eonet, gdelt, weather];
const results = {}; // id -> last successful result
const status = {}; // id -> health record

for (const s of SOURCES) {
  status[s.id] = { id: s.id, label: s.label, ok: null, running: false, lastOk: 0, lastTry: 0, error: '', count: 0, note: '', intervalMs: s.intervalMs, fails: 0 };
}

async function runSource(s) {
  const st = status[s.id];
  if (st.running) return;
  st.running = true;
  st.lastTry = Date.now();
  let delay = s.intervalMs;
  try {
    const r = await s.run();
    results[s.id] = r;
    st.ok = true;
    st.lastOk = Date.now();
    st.error = '';
    st.fails = 0;
    st.count = r.count || 0;
    st.note = r.note || '';
    if (r.again) delay = r.again;
  } catch (e) {
    st.ok = false;
    st.fails++;
    st.error = e.message || String(e);
    log(s.id, 'failed:', st.error);
    // Retry sooner at first, then settle back to the normal interval.
    delay = Math.min(s.intervalMs, 30000 * Math.min(st.fails, 8));
  } finally {
    st.running = false;
    st.next = Date.now() + delay;
    setTimeout(() => runSource(s), delay).unref();
  }
}

// ── HTTP helpers ────────────────────────────────────────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.geojson': 'application/geo+json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

function send(req, res, code, body, type, extra = {}) {
  const headers = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...extra };
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const compressible = /json|text|javascript|svg/.test(type);
  if (compressible && buf.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    buf = zlib.gzipSync(buf, { level: 5 });
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  }
  headers['Content-Length'] = buf.length;
  res.writeHead(code, headers);
  res.end(req.method === 'HEAD' ? undefined : buf);
}

function sendJson(req, res, obj, code = 200) {
  send(req, res, code, JSON.stringify(obj), MIME['.json'], { 'Cache-Control': 'no-store' });
}

function serveFile(req, res, root, rel) {
  const full = path.normalize(path.join(root, rel));
  if (full !== root && !full.startsWith(root + path.sep)) return send(req, res, 403, 'Forbidden', MIME['.txt']);
  fs.readFile(full, (err, buf) => {
    if (err) return send(req, res, 404, 'Not found', MIME['.txt']);
    const type = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
    send(req, res, 200, buf, type, { 'Cache-Control': path.basename(root) === 'data' || /^[\\/]?vendor[\\/]/.test(rel) ? 'public, max-age=3600' : 'no-cache' });
  });
}

// ── API ─────────────────────────────────────────────────────────────────────
function apiEvents() {
  const pick = (id) => (results[id] && results[id].items) || [];
  return {
    time: Date.now(),
    news: pick('news'),
    wiki: pick('wiki'),
    quakes: pick('quakes'),
    gdacs: pick('gdacs'),
    eonet: pick('eonet'),
    tracks: (results.eonet && results.eonet.tracks) || [],
  };
}

function apiStatus() {
  return {
    time: Date.now(),
    started: STARTED,
    sources: SOURCES.map((s) => {
      const st = status[s.id];
      return { id: st.id, label: st.label, ok: st.ok, running: st.running, lastOk: st.lastOk, lastTry: st.lastTry, error: st.error, count: st.count, note: st.note, intervalMs: st.intervalMs, next: st.next || 0 };
    }),
  };
}

const STARTED = Date.now();

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return send(req, res, 400, 'Bad request', MIME['.txt']);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, 'Method not allowed', MIME['.txt']);
  let p;
  try {
    p = decodeURIComponent(url.pathname);
  } catch {
    return send(req, res, 400, 'Bad request', MIME['.txt']); // malformed %-encoding
  }
  try {
    if (p === '/api/events') return sendJson(req, res, apiEvents());
    if (p === '/api/conflict') {
      const hours = Math.min(72, Math.max(1, parseInt(url.searchParams.get('hours'), 10) || 24));
      return sendJson(req, res, gdelt.aggregate(hours));
    }
    if (p === '/api/weather') return sendJson(req, res, weather.current());
    if (p === '/api/status') return sendJson(req, res, apiStatus());
    if (p === '/api/place') return sendJson(req, res, { results: geo.search(String(url.searchParams.get('q') || '').slice(0, 60)) });
    if (p.startsWith('/api/')) return sendJson(req, res, { error: 'unknown endpoint' }, 404);
    if (p.startsWith('/data/')) return serveFile(req, res, DATA, p.slice(6));
    return serveFile(req, res, PUBLIC, p === '/' ? 'index.html' : p.slice(1));
  } catch (e) {
    log('http', p, e.stack || e.message);
    return sendJson(req, res, { error: 'server error' }, 500);
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n連接埠 ${PORT} 已被占用。地圖可能已經在執行：http://localhost:${PORT}\n（或用 PORT=8790 node server.js 改用其他連接埠）\n`);
    process.exit(1);
  }
  throw e;
});

server.listen(PORT, HOST, () => {
  console.log(`\n  全球即時態勢圖  →  http://localhost:${PORT}\n  （按 Ctrl+C 結束）\n`);
  geo.load();
  if (process.env.GWM_OPEN === '1' && process.platform === 'win32') {
    // Opened by start.bat: show the page once the server is listening.
    require('child_process').exec('start "" http://localhost:' + PORT);
  }
  // Stagger the first runs slightly so the log stays readable.
  SOURCES.forEach((s, i) => setTimeout(() => runSource(s), 200 + i * 400));
});

process.on('unhandledRejection', (e) => log('error', e && e.stack ? e.stack : e));
// One bad request or one odd upstream payload must not take the whole dashboard down.
process.on('uncaughtException', (e) => {
  if (e && e.code === 'EADDRINUSE') throw e;
  log('error', e && e.stack ? e.stack : e);
});
