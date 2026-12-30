// Place search for the online version: the list is a plain file, searched in the page.
// (The local version asks its server instead: /api/place.)
import { getJson } from './util.js';

let list = null;
let loading = null;

const norm = (s) => String(s || '').toLowerCase().replace(/臺/g, '台').trim();

export async function searchPlaces(query, limit = 6) {
  const q = norm(query);
  if (!q || (q.length < 2 && !/[\u3400-\u9fff]/.test(q))) return [];
  if (!list) {
    loading = loading || getJson('api/places.json', 15000);
    try {
      list = await loading;
    } finally {
      loading = null;
    }
  }
  const hits = [];
  for (const p of list) {
    let best = 0;
    for (const k of p.k) {
      if (k === q) { best = 3; break; }
      if (k.startsWith(q)) best = Math.max(best, 2);
      else if (q.length >= 2 && k.includes(q)) best = Math.max(best, 1);
    }
    if (best) hits.push({ s: best + (p.b || 0), p });
  }
  hits.sort((a, b) => b.s - a.s || b.p.pop - a.p.pop);
  const out = [];
  for (const { p } of hits) {
    if (out.some((o) => Math.abs(o.lat - p.lat) < 0.3 && Math.abs(o.lon - p.lon) < 0.3)) continue;
    out.push({ name: p.name, en: p.en, sub: p.sub, lat: p.lat, lon: p.lon, zoom: p.zoom });
    if (out.length >= limit) break;
  }
  return out;
}
