'use strict';
// Builds the online (static) version of the map into dist/.
//
// The local version keeps a server running; this one is meant for a scheduled
// job (GitHub Actions): fetch every source once, write the results as plain
// JSON files next to the page, and publish the folder (GitHub Pages).
//
//   node tools/build-static.js            → dist/
//   GWM_PREV_URL=https://…/               → start from the data already published there
//
// What the sources remember between runs (72 hours of GDELT events, the news
// of the last two days, …) is published under state/ and read back next time.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.resolve(process.env.GWM_OUT || path.join(ROOT, 'dist'));
const PREV = (process.env.GWM_PREV_URL || '').replace(/\/?$/, '/').replace(/^\/$/, '');
const CACHE = process.env.GWM_CACHE_DIR || path.join(ROOT, 'cache');
process.env.GWM_CACHE_DIR = CACHE;

const { log, sleep } = require('../lib/util');
const geo = require('../lib/geo');
const gdelt = require('../lib/sources/gdelt');
const wiki = require('../lib/sources/wiki');
const news = require('../lib/sources/news');
const hazards = require('../lib/sources/hazards');
const weather = require('../lib/sources/weather');

const STATE_FILES = ['gdelt', 'news', 'wiki-coords', 'weather-grid', 'weather-cities'];
const SOURCES = [news, wiki, hazards.quakes, hazards.gdacs, hazards.eonet, gdelt, weather];

async function fetchPrev(rel, asText = false) {
  if (!PREV) return null;
  try {
    const res = await fetch(`${PREV}${rel}?t=${Date.now()}`, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) return null;
    return asText ? await res.text() : await res.json();
  } catch {
    return null;
  }
}

function writeJson(rel, data) {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
}

/** Run one source to completion; GDELT asks for follow-up runs while it backfills. */
async function runSource(s) {
  const started = Date.now();
  const st = { id: s.id, label: s.label, ok: false, running: false, lastOk: 0, lastTry: started, error: '', count: 0, note: '', intervalMs: s.intervalMs, next: 0 };
  let result = null;
  try {
    for (let round = 0; round < 20; round++) {
      result = await s.run();
      if (!result.again || Date.now() - started > 8 * 60 * 1000) break;
      await sleep(Math.min(result.again, 1500));
    }
    st.ok = true;
    st.lastOk = Date.now();
    st.count = result.count || 0;
    st.note = result.note || '';
  } catch (e) {
    st.error = e.message || String(e);
    log(s.id, 'failed:', st.error);
  }
  return { st, result };
}

async function main() {
  const t0 = Date.now();
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(CACHE, { recursive: true });

  // 1. Pick up where the last published run stopped.
  let prevEvents = null;
  let prevStatus = null;
  if (PREV) {
    const got = [];
    await Promise.all(STATE_FILES.map(async (name) => {
      const text = await fetchPrev(`state/${name}.json`, true);
      if (text && text.length > 2) {
        fs.writeFileSync(path.join(CACHE, name + '.json'), text);
        got.push(name);
      }
    }));
    [prevEvents, prevStatus] = await Promise.all([fetchPrev('api/events.json'), fetchPrev('api/status.json')]);
    log('build', got.length ? `continuing from published state: ${got.join(', ')}` : 'no published state yet: starting cold');
  }

  if (!geo.load()) throw new Error('data/gazetteer.json is missing or unreadable');

  // 2. Fetch everything once.
  const done = await Promise.all(SOURCES.map(runSource));
  const results = {};
  const sources = [];
  for (const { st, result } of done) {
    if (st.ok) results[st.id] = result;
    else {
      // Keep showing what the last good run published for this source.
      const before = prevStatus && (prevStatus.sources || []).find((x) => x.id === st.id);
      if (before) st.lastOk = before.lastOk || 0;
    }
    sources.push(st);
  }
  const pick = (id) => (results[id] ? results[id].items || [] : (prevEvents && prevEvents[id]) || []);

  // 3. The page itself.
  fs.cpSync(path.join(ROOT, 'public'), OUT, { recursive: true });
  const index = path.join(OUT, 'index.html');
  const html = fs.readFileSync(index, 'utf8');
  if (!html.includes('<head>')) throw new Error('index.html has no <head>');
  fs.writeFileSync(index, html.replace('<head>', '<head>\n  <script>window.GW_STATIC = true;</script>'));
  fs.mkdirSync(path.join(OUT, 'data'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'data', 'countries.geojson'), path.join(OUT, 'data', 'countries.geojson'));
  fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

  // 4. The data the local server would answer with.
  const now = Date.now();
  writeJson('api/events.json', {
    time: now,
    news: pick('news'),
    wiki: pick('wiki'),
    quakes: pick('quakes'),
    gdacs: pick('gdacs'),
    eonet: pick('eonet'),
    tracks: results.eonet ? results.eonet.tracks || [] : (prevEvents && prevEvents.tracks) || [],
  });
  for (const hours of [6, 24, 72]) writeJson(`api/conflict-${hours}.json`, gdelt.aggregate(hours));
  let wx = null;
  try {
    wx = weather.current();
  } catch (e) {
    log('weather', 'nothing to publish:', e.message);
  }
  writeJson('api/weather.json', wx || { grid: null, cities: [], extremes: null });
  writeJson('api/places.json', geo.exportPlaces());
  writeJson('api/status.json', { time: now, started: t0, static: true, sources });

  // 5. Memory for the next run.
  fs.mkdirSync(path.join(OUT, 'state'), { recursive: true });
  for (const name of STATE_FILES) {
    const src = path.join(CACHE, name + '.json');
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(OUT, 'state', name + '.json'));
  }

  const failed = sources.filter((s) => !s.ok).map((s) => s.id);
  log('build', `done in ${Math.round((Date.now() - t0) / 1000)} s → ${OUT}` + (failed.length ? ` (failed: ${failed.join(', ')})` : ''));
  // Publishing a page with one source missing is fine; publishing nothing useful is not.
  if (failed.length === sources.length) throw new Error('every source failed');
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
