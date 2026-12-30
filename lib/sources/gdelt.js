'use strict';
// GDELT 2.0 event stream: a new machine-coded file of world events every 15
// minutes. We keep the violent-conflict, protest and military-posture rows
// and aggregate them into hotspots per place.

const zlib = require('zlib');
const { fetchRaw, fetchText, log, domainOf, safeUrl, clip } = require('../util');
const store = require('../store');
const geo = require('../geo');

const BASE = 'https://data.gdeltproject.org/gdeltv2/';
const KEEP_HOURS = 72; // rolling window kept in memory
const BACKFILL_HOURS = 72; // fetched after a cold start
const STEP = 15 * 60 * 1000;

// CAMEO root codes we keep, mapped to a layer.
const KIND = { 14: 'protest', 15: 'posture', 18: 'assault', 19: 'armed', 20: 'mass' };

let events = []; // compact rows, newest last
let done = new Set(); // file timestamps (ms) already processed
let latestTs = 0;
let version = 0;
let loaded = false;
const aggCache = new Map();

function init() {
  if (loaded) return;
  loaded = true;
  const saved = store.load('gdelt', null);
  if (saved && Array.isArray(saved.events)) {
    events = saved.events;
    done = new Set(saved.done || []);
    latestTs = saved.latestTs || 0;
    prune();
    log('gdelt', `restored ${events.length} events from cache`);
  }
}

function prune() {
  const cutoff = Date.now() - KEEP_HOURS * 3600 * 1000;
  events = events.filter((e) => e.t >= cutoff);
  for (const ts of done) if (ts < cutoff - STEP) done.delete(ts);
}

function tsToName(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}00`;
}

function nameToTs(name) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(name);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : 0;
}

/** Extract the first file from a ZIP archive (GDELT archives hold one CSV). */
function unzipFirst(buf) {
  // End-of-central-directory record: signature 0x06054b50, searched from the end.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(cdOffset) !== 0x02014b50) throw new Error('bad zip directory');
  const method = buf.readUInt16LE(cdOffset + 10);
  const compSize = buf.readUInt32LE(cdOffset + 20);
  const localOffset = buf.readUInt32LE(cdOffset + 42);
  if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('bad zip entry');
  const nameLen = buf.readUInt16LE(localOffset + 26);
  const extraLen = buf.readUInt16LE(localOffset + 28);
  const start = localOffset + 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + compSize);
  if (method === 0) return data;
  if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: 96 * 1024 * 1024 });
  throw new Error('unsupported zip method ' + method);
}

function parseFile(csv, fileTs) {
  const out = [];
  const lines = csv.split('\n');
  for (const line of lines) {
    if (!line) continue;
    const f = line.split('\t');
    if (f.length < 61) continue;
    const root = parseInt(f[28], 10);
    const kind = KIND[root];
    if (!kind) continue;
    const lat = parseFloat(f[56]);
    const lon = parseFloat(f[57]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    // Skip articles that merely recall old events: the event day must be recent.
    const sd = f[1];
    const eventDay = Date.UTC(+sd.slice(0, 4), +sd.slice(4, 6) - 1, +sd.slice(6, 8));
    if (!(fileTs - eventDay < 3 * 86400000) || eventDay - fileTs > 86400000) continue;
    const url = safeUrl(f[60]);
    if (!url) continue;
    out.push({
      t: fileTs,
      k: kind,
      c: f[26], // CAMEO event code
      la: Math.round(lat * 1000) / 1000,
      lo: Math.round(lon * 1000) / 1000,
      p: f[52], // place name
      f: f[53], // FIPS country
      g: parseInt(f[51], 10) || 0, // 1 country, 2/5 state, 3/4 city
      m: parseInt(f[31], 10) || 1, // mentions
      u: url,
      a1: f[6] || '',
      a2: f[16] || '',
    });
  }
  return out;
}

async function fetchFile(ts) {
  const url = `${BASE}${tsToName(ts)}.export.CSV.zip`;
  const { status, buffer } = await fetchRaw(url, { timeout: 30000, retries: 1, allow404: true });
  if (status === 404) return []; // GDELT occasionally skips a slot
  return parseFile(unzipFirst(buffer).toString('utf8'), ts);
}

async function run() {
  init();
  const txt = await fetchText(BASE + 'lastupdate.txt', { timeout: 20000 });
  const m = /(\d{14})\.export\.CSV\.zip/.exec(txt);
  if (!m) throw new Error('lastupdate.txt unreadable');
  latestTs = nameToTs(m[1]);

  const want = [];
  for (let ts = latestTs; ts > latestTs - BACKFILL_HOURS * 3600 * 1000; ts -= STEP) {
    if (!done.has(ts)) want.push(ts);
  }
  // Newest first, at most 40 files per run so the first result shows up quickly.
  const batch = want.slice(0, 40);
  let added = 0;
  let failed = 0;
  const queue = batch.slice();
  const worker = async () => {
    while (queue.length) {
      const ts = queue.shift();
      try {
        const rows = await fetchFile(ts);
        events.push(...rows);
        done.add(ts);
        added += rows.length;
      } catch (e) {
        failed++;
        if (failed <= 2) log('gdelt', `file ${tsToName(ts)} failed: ${e.message}`);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  if (batch.length) {
    events.sort((a, b) => a.t - b.t);
    prune();
    version++;
    aggCache.clear();
    store.save('gdelt', { events, done: [...done], latestTs });
  }
  const remaining = want.length - batch.length + failed;
  return {
    count: events.length,
    note: `最新檔 ${tsToName(latestTs).replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2}).*/, '$3日 $4:$5Z')}` + (remaining > 0 ? `，回補中（剩 ${remaining} 檔）` : ''),
    again: remaining > 0 && failed < batch.length ? 4000 : 0, // ask the scheduler for a quick follow-up run
  };
}

// CAMEO code → Traditional Chinese description.
const CAMEO = {
  14: '抗議示威', 140: '抗議示威', 141: '示威遊行', 142: '絕食抗議', 143: '罷工或抵制', 144: '封路阻撓', 145: '暴力抗議、騷亂',
  15: '展示武力', 150: '展示軍警力量', 151: '提高警戒', 152: '提高軍事戒備', 153: '動員警力', 154: '動員武裝部隊', 155: '網路行動',
  18: '襲擊', 180: '非常規暴力', 181: '綁架、劫持、扣押人質', 182: '人身攻擊', 183: '爆炸攻擊', 184: '以平民為人盾', 185: '暗殺未遂', 186: '暗殺',
  19: '武裝衝突', 190: '動用常規軍事武力', 191: '封鎖、限制行動', 192: '佔領領土', 193: '輕武器交火', 194: '砲擊、裝甲攻擊', 195: '空中武器攻擊', 196: '違反停火',
  20: '大規模暴力', 200: '非常規大規模暴力', 201: '大規模驅逐', 202: '大規模屠殺', 203: '種族清洗', 204: '動用大規模毀滅性武器',
};
function cameoLabel(code) {
  const c = String(code || '');
  return CAMEO[parseInt(c.slice(0, 3), 10)] || CAMEO[parseInt(c.slice(0, 2), 10)] || '衝突事件';
}

/** Turn an article URL into something readable when the slug carries the headline. */
function slugTitle(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean).map((p) => {
      try { return decodeURIComponent(p); } catch { return p; }
    });
    let best = '';
    for (const p of parts) {
      const s = p.replace(/\.(html?|php|aspx?|shtml|cms|ece|stm)$/i, '');
      const words = s.split(/[-_+]+/).filter((w) => /[a-zA-Z\u00c0-\u024f\u0400-\u04ff\u3400-\u9fff]{2,}/.test(w));
      if (words.length >= 4 && s.length > best.length) best = s;
    }
    if (!best) return '';
    let t = best.replace(/[-_+]+/g, ' ').replace(/\b[0-9a-f]{8,}\b/gi, '').replace(/\b\d{5,}\b/g, '').replace(/\s+/g, ' ').trim();
    if (t.length < 15) return '';
    t = t[0].toUpperCase() + t.slice(1);
    return clip(t, 110);
  } catch {
    return '';
  }
}

const VIOLENT = new Set(['armed', 'assault', 'mass']);

/**
 * Aggregate the last `hours` of events into hotspots.
 * group: 'conflict' (armed + assault + mass), 'protest' or 'posture'.
 */
function aggregate(hours) {
  init();
  const key = `${hours}:${version}`;
  if (aggCache.has(key)) return aggCache.get(key);
  const cutoff = (latestTs || Date.now()) - hours * 3600 * 1000;
  const groups = { conflict: new Map(), protest: new Map(), posture: new Map() };
  const countries = new Map(); // fips -> Set(url) of violent events

  for (const e of events) {
    if (e.t < cutoff) continue;
    const group = VIOLENT.has(e.k) ? 'conflict' : e.k;
    if (group === 'conflict' && e.f) {
      const cf = geo.canonFips(e.f);
      let s = countries.get(cf);
      if (!s) countries.set(cf, (s = new Set()));
      s.add(e.u);
    }
    if (e.g === 1) continue; // country-level geocoding: counted per country only
    const gk = `${e.la},${e.lo}`;
    const map = groups[group];
    let h = map.get(gk);
    if (!h) {
      h = { lat: e.la, lon: e.lo, place: e.p, fips: e.f, approx: e.g === 2 || e.g === 5, urls: new Map(), kinds: {}, codes: {}, mentions: 0, last: 0, actors: {} };
      map.set(gk, h);
    }
    h.mentions += e.m;
    if (e.t > h.last) h.last = e.t;
    h.kinds[e.k] = (h.kinds[e.k] || 0) + 1;
    h.codes[e.c] = (h.codes[e.c] || 0) + 1;
    for (const a of [e.a1, e.a2]) if (a) h.actors[a] = (h.actors[a] || 0) + 1;
    const prev = h.urls.get(e.u);
    if (!prev || e.t > prev.t) h.urls.set(e.u, { t: e.t, c: e.c, k: e.k, m: (prev ? prev.m : 0) + e.m });
    else prev.m += e.m;
  }

  const finish = (map, limit) => {
    const list = [];
    for (const h of map.values()) {
      const urls = [...h.urls.entries()].sort((a, b) => b[1].t - a[1].t || b[1].m - a[1].m);
      const topCodes = Object.entries(h.codes).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => ({ label: cameoLabel(c), n }));
      const kind = Object.entries(h.kinds).sort((a, b) => b[1] - a[1])[0][0];
      const country = geo.countryByFips(h.fips);
      list.push({
        lat: h.lat,
        lon: h.lon,
        place: h.place,
        fips: h.fips,
        country: country ? country.zh || country.name : '',
        zh: h.approx ? '' : geo.zhForPlace(h.place, h.lat, h.lon),
        approx: h.approx,
        n: h.urls.size, // distinct articles
        mentions: h.mentions,
        last: h.last,
        kind,
        kinds: h.kinds,
        codes: topCodes,
        actors: Object.entries(h.actors).sort((a, b) => b[1] - a[1]).slice(0, 4).map((x) => x[0]),
        links: urls.slice(0, 6).map(([u, v]) => ({ url: u, title: slugTitle(u), domain: domainOf(u), label: cameoLabel(v.c), t: v.t })),
      });
    }
    list.sort((a, b) => b.n - a.n || b.mentions - a.mentions);
    return list.slice(0, limit);
  };

  const countryList = {};
  for (const [fips, set] of countries) countryList[fips] = set.size;

  const result = {
    hours,
    latest: latestTs,
    eventCount: events.length,
    conflict: finish(groups.conflict, 2500),
    protest: finish(groups.protest, 1200),
    posture: finish(groups.posture, 800),
    countries: countryList,
  };
  aggCache.set(key, result);
  if (aggCache.size > 8) aggCache.delete(aggCache.keys().next().value);
  return result;
}

module.exports = { id: 'gdelt', label: 'GDELT 衝突事件', intervalMs: 5 * 60 * 1000, run, aggregate };
