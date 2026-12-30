'use strict';
// Wikipedia "Portal:Current events": a human-curated daily list of the
// world's notable events. Each item is located via the coordinates of the
// Wikipedia articles it links to.

const { fetchJson, log, hash, clip, safeUrl, sleep } = require('../util');
const store = require('../store');
const geo = require('../geo');

const API = 'https://en.wikipedia.org/w/api.php';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = 4;

const CATS = [
  [/armed conflict|attack/i, 'conflict'],
  [/disaster|accident/i, 'disaster'],
  [/politic|election/i, 'politics'],
  [/international relation/i, 'intl'],
  [/law|crime/i, 'crime'],
  [/business|econom/i, 'economy'],
  [/health|environment/i, 'health'],
  [/science|technology/i, 'science'],
  [/art|culture/i, 'culture'],
  [/sport/i, 'sports'],
];

let coordCache = null; // title -> {lat, lon, type, dim} | time of the last lookup that found no coordinates
const RETRY_MISS = 6 * 3600 * 1000; // new articles often gain coordinates within hours
const seenAt = new Map(); // item id -> when this run of the server first saw it
let coordDirty = false;

function loadCoords() {
  if (!coordCache) coordCache = store.load('wiki-coords', {});
}

/** Convert a line of wikitext to plain text plus the titles it links to. */
function parseLine(raw) {
  const links = [];
  const sources = [];
  let s = raw;
  s = s.replace(/<ref[^>]*>[\s\S]*?<\/ref>|<ref[^>]*\/>/gi, '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  // External links: [url (Source)] → remembered as the item's sources.
  s = s.replace(/\[(https?:\/\/[^\s\]]+)(?:\s+((?:\[\[[^\]]*\]\]|[^\]])*))?\]/g, (m, url, label) => {
    const name = (label || '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/''+/g, '').replace(/^\(|\)$/g, '').trim();
    sources.push({ url: safeUrl(url), name: clip(name, 40) });
    return '';
  });
  // Templates are dropped (nested ones inside-out).
  for (let i = 0; i < 4 && /\{\{[^{}]*\}\}/.test(s); i++) s = s.replace(/\{\{[^{}]*\}\}/g, '');
  // Wiki links.
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (m, target, label) => {
    const t = target.split('#')[0].trim();
    if (t && !/^(File|Image|Category):/i.test(t)) links.push(t.replace(/_/g, ' '));
    return label !== undefined && label !== '' ? label : target;
  });
  s = s.replace(/'''?/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/\s+([.,;:])/g, '$1').trim();
  return { text: s, links, sources: sources.filter((x) => x.url) };
}

function parsePage(wikitext, dayTs, dateLabel) {
  const items = [];
  let cat = 'other';
  let catLabel = '';
  const stack = []; // parent topics by depth
  for (const lineRaw of wikitext.split('\n')) {
    const line = lineRaw.trim();
    if (!line) continue;
    let m;
    if ((m = /^'''(.+?)'''$/.exec(line)) || (m = /^;\s*(.+)$/.exec(line))) {
      catLabel = m[1].replace(/\[\[|\]\]/g, '').trim();
      cat = (CATS.find(([re]) => re.test(catLabel)) || [null, 'other'])[1];
      stack.length = 0;
      continue;
    }
    m = /^(\*+)\s*(.*)$/.exec(line);
    if (!m) continue;
    const depth = m[1].length;
    const parsed = parseLine(m[2]);
    stack.length = depth - 1;
    if (!parsed.sources.length) {
      // A heading bullet such as "[[Gaza war]]": context for the items below it.
      stack[depth - 1] = parsed;
      continue;
    }
    if (parsed.text.length < 20) continue;
    const parents = stack.filter(Boolean);
    items.push({
      text: parsed.text,
      links: parsed.links,
      parentLinks: parents.flatMap((p) => p.links),
      topic: parents.length ? parents[parents.length - 1].text : '',
      sources: parsed.sources.slice(0, 3),
      cat,
      catLabel,
      dayTs,
      dateLabel,
    });
  }
  return items;
}

async function resolveCoords(titles) {
  loadCoords();
  const nowTs = Date.now();
  const need = [...new Set(titles)].filter((t) => {
    if (!Object.hasOwn(coordCache, t)) return true;
    const v = coordCache[t];
    return (!v || typeof v === 'number') && nowTs - (v || 0) > RETRY_MISS;
  });
  for (let i = 0; i < need.length; i += 50) {
    const chunk = need.slice(i, i + 50);
    const url = `${API}?action=query&format=json&formatversion=2&redirects=1&prop=coordinates&coprop=type%7Cdim&colimit=max&titles=${encodeURIComponent(chunk.join('|'))}`;
    let json;
    try {
      await sleep(400); // be gentle with the Wikipedia API
      try {
        json = await fetchJson(url, { timeout: 25000 });
      } catch (e) {
        if (e.status !== 429) throw e;
        await sleep(5000);
        json = await fetchJson(url, { timeout: 25000 });
      }
    } catch (e) {
      log('wiki', 'coordinate lookup failed:', e.message);
      continue;
    }
    const q = json.query || {};
    const alias = new Map(); // from -> to
    for (const n of q.normalized || []) alias.set(n.from, n.to);
    const redirects = new Map();
    for (const r of q.redirects || []) redirects.set(r.from, r.to);
    const pages = new Map();
    for (const p of q.pages || []) {
      const c = (p.coordinates || [])[0];
      pages.set(p.title, c ? { lat: c.lat, lon: c.lon, type: c.type || '', dim: Number(c.dim) || 0 } : 0);
    }
    for (const t of chunk) {
      let k = alias.get(t) || t;
      k = redirects.get(k) || k;
      const v = pages.get(k);
      coordCache[t] = v || nowTs;
    }
    coordDirty = true;
  }
  if (coordDirty) {
    coordDirty = false;
    // Keep the cache from growing without bound.
    const keys = Object.keys(coordCache);
    if (keys.length > 6000) for (const k of keys.slice(0, keys.length - 5000)) delete coordCache[k];
    store.save('wiki-coords', coordCache);
  }
}

function specificity(c) {
  // Lower is more specific.
  const t = (c.type || '').toLowerCase();
  let rank = 1;
  if (t === 'country') rank = 4;
  else if (t === 'adm1st' || t === 'state') rank = 3;
  else if (t === 'adm2nd' || t === 'isle' || t === 'waterbody' || t === 'mountain') rank = 2;
  if (!t && c.dim > 400000) rank = 3;
  return rank * 1e7 + (c.dim || 20000);
}

function locate(item) {
  const pick = (links) => {
    let best = null;
    for (const t of links) {
      const c = Object.hasOwn(coordCache, t) ? coordCache[t] : null;
      if (!c || typeof c !== 'object') continue;
      if (Math.abs(c.lat) < 0.01 && Math.abs(c.lon) < 0.01) continue;
      const s = specificity(c);
      if (!best || s < best.s) best = { s, c, t };
    }
    return best;
  };
  const b = pick(item.links) || pick(item.parentLinks);
  if (b) {
    const rank = Math.floor(b.s / 1e7);
    return { lat: b.c.lat, lon: b.c.lon, place: b.t, precision: rank >= 4 ? 'country' : rank >= 3 ? 'region' : 'city' };
  }
  const g = geo.geotag(item.text, item.topic);
  return g ? { lat: g.lat, lon: g.lon, place: g.place, precision: g.precision } : null;
}

async function run() {
  const now = Date.now();
  const all = [];
  let pagesOk = 0;
  for (let d = 0; d < DAYS; d++) {
    const day = new Date(now - d * 86400000);
    const y = day.getUTCFullYear();
    const mo = day.getUTCMonth();
    const dd = day.getUTCDate();
    const title = `Portal:Current events/${y} ${MONTHS[mo]} ${dd}`;
    const url = `${API}?action=parse&format=json&formatversion=2&prop=wikitext&page=${encodeURIComponent(title)}`;
    try {
      if (d) await sleep(400);
      const json = await fetchJson(url, { timeout: 25000 });
      if (json.error || !json.parse) continue; // today's page may not exist yet
      const dayTs = Date.UTC(y, mo, dd);
      all.push(...parsePage(json.parse.wikitext || '', dayTs, `${y}-${String(mo + 1).padStart(2, '0')}-${String(dd).padStart(2, '0')}`));
      pagesOk++;
    } catch (e) {
      log('wiki', `${title}: ${e.message}`);
    }
  }
  if (!pagesOk) throw new Error('no current-events pages could be read');

  await resolveCoords(all.flatMap((it) => it.links.concat(it.parentLinks)));

  if (seenAt.size > 4000) seenAt.clear();
  const items = all.map((it, idx) => {
    const loc = locate(it);
    // Items carry a date only; place them at midday (or now, for today) and keep page order.
    const id = 'w' + hash(it.dateLabel + it.text);
    if (!seenAt.has(id)) seenAt.set(id, now);
    const t = Math.min(it.dayTs + 12 * 3600 * 1000, seenAt.get(id)) - (idx % 500) * 1000;
    return {
      id,
      kind: 'wiki',
      cat: it.cat,
      title: it.text,
      topic: it.topic,
      time: t,
      dateOnly: it.dateLabel,
      source: 'Wikipedia 時事',
      url: it.sources[0] ? it.sources[0].url : 'https://en.wikipedia.org/wiki/Portal:Current_events',
      links: it.sources,
      lat: loc ? loc.lat : null,
      lon: loc ? loc.lon : null,
      place: loc ? loc.place : '',
      precision: loc ? loc.precision : '',
      sev: it.cat === 'conflict' || it.cat === 'disaster' ? 2 : 1,
    };
  });
  return { items, count: items.length, note: `${pagesOk} 天、${items.filter((i) => i.lat !== null).length} 則已定位` };
}

module.exports = { id: 'wiki', label: '維基百科時事', intervalMs: 10 * 60 * 1000, run };
