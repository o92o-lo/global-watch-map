'use strict';
// Natural hazards: USGS earthquakes, GDACS disaster alerts, NASA EONET events.

const { fetchJson, safeUrl, clip } = require('../util');

// ── USGS earthquakes ────────────────────────────────────────────────────────
async function runQuakes() {
  const [day, week] = await Promise.all([
    fetchJson('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson', { timeout: 20000 }),
    fetchJson('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson', { timeout: 20000 }).catch(() => ({ features: [] })),
  ]);
  const seen = new Set();
  const items = [];
  for (const f of [...(day.features || []), ...(week.features || [])]) {
    if (!f || !f.geometry || seen.has(f.id)) continue;
    seen.add(f.id);
    const p = f.properties || {};
    const [lon, lat, depth] = f.geometry.coordinates;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(p.mag)) continue;
    if (p.type && p.type !== 'earthquake') continue;
    const mag = Math.round(p.mag * 10) / 10;
    items.push({
      id: 'q' + f.id,
      kind: 'quake',
      cat: 'disaster',
      title: `M${mag.toFixed(1)} 地震 · ${p.place || ''}`,
      time: p.time,
      source: 'USGS',
      url: safeUrl(p.url),
      lat,
      lon,
      place: p.place || '',
      precision: 'point',
      mag,
      depth: Number.isFinite(depth) ? Math.round(depth) : null,
      tsunami: p.tsunami ? 1 : 0,
      alert: p.alert || '',
      felt: Number(p.felt) || 0,
      sev: mag >= 7 ? 3 : mag >= 6 ? 2 : mag >= 5 ? 1 : 0,
    });
  }
  items.sort((a, b) => b.time - a.time);
  return { items, count: items.length, note: `M4.5+ ${items.filter((i) => i.mag >= 4.5).length} 起` };
}

// ── GDACS ───────────────────────────────────────────────────────────────────
const GDACS_TYPE = { EQ: ['quakeAlert', '地震'], TC: ['cyclone', '熱帶氣旋'], FL: ['flood', '洪水'], VO: ['volcano', '火山'], DR: ['drought', '乾旱'], WF: ['wildfire', '野火'], TS: ['tsunami', '海嘯'] };
const GDACS_LEVEL = { Red: 3, Orange: 2, Green: 1 };
const LEVEL_ZH = { Red: '紅色警報', Orange: '橙色警報', Green: '綠色' };

async function runGdacs() {
  const json = await fetchJson('https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP', { timeout: 30000 });
  const items = [];
  for (const f of json.features || []) {
    const p = f.properties || {};
    const g = f.geometry;
    if (!g || g.type !== 'Point') continue;
    const [lon, lat] = g.coordinates;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const type = GDACS_TYPE[p.eventtype];
    if (!type) continue;
    const level = p.alertlevel || 'Green';
    // Green earthquakes duplicate the USGS layer; keep only real alerts.
    if (p.eventtype === 'EQ' && level === 'Green') continue;
    const sevText = p.severitydata && p.severitydata.severitytext ? String(p.severitydata.severitytext).trim() : '';
    const name = p.eventname ? `${type[1]} ${p.eventname}` : `${type[1]} · ${p.country || ''}`;
    items.push({
      id: `g${p.eventtype}${p.eventid}`,
      kind: type[0],
      cat: 'disaster',
      title: `${name}（${LEVEL_ZH[level] || level}）`,
      summary: clip([p.description, sevText && !/^Magnitude 0\b/.test(sevText) ? sevText : ''].filter(Boolean).join(' · '), 240),
      time: Date.parse((p.datemodified || p.fromdate || '') + 'Z') || Date.now(),
      from: Date.parse((p.fromdate || '') + 'Z') || null,
      source: 'GDACS',
      url: safeUrl(p.url && p.url.report),
      lat,
      lon,
      place: p.country || '',
      precision: 'point',
      level,
      sev: p.eventtype === 'WF' && level === 'Green' ? 0 : GDACS_LEVEL[level] || 1,
    });
  }
  items.sort((a, b) => b.sev - a.sev || b.time - a.time);
  const alerts = items.filter((i) => i.sev >= 2).length;
  return { items, count: items.length, note: alerts ? `橙/紅色警報 ${alerts} 起` : '目前無橙/紅色警報' };
}

// ── NASA EONET ──────────────────────────────────────────────────────────────
const EONET_CAT = {
  severeStorms: ['cyclone', '風暴'],
  volcanoes: ['volcano', '火山活動'],
  wildfires: ['wildfire', '野火'],
  floods: ['flood', '洪水'],
  landslides: ['landslide', '山崩'],
  dustHaze: ['dust', '沙塵'],
  drought: ['drought', '乾旱'],
  tempExtremes: ['temp', '極端氣溫'],
  snow: ['snow', '暴雪'],
  earthquakes: ['quakeAlert', '地震'],
  manmade: ['manmade', '人為事件'],
  waterColor: ['water', '水色異常'],
};

async function runEonet() {
  const json = await fetchJson('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=20', { timeout: 30000 });
  const items = [];
  const tracks = [];
  for (const e of json.events || []) {
    const catId = e.categories && e.categories[0] ? e.categories[0].id : '';
    const type = EONET_CAT[catId];
    if (!type) continue; // icebergs etc. are not shown
    const pts = (e.geometry || []).filter((g) => g.type === 'Point' && Array.isArray(g.coordinates));
    if (!pts.length) continue;
    const last = pts[pts.length - 1];
    const [lon, lat] = last.coordinates;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const kts = type[0] === 'cyclone' && last.magnitudeUnit === 'kts' ? last.magnitudeValue : null;
    const src = e.sources && e.sources[0] ? e.sources[0] : null;
    items.push({
      id: 'e' + e.id,
      kind: type[0],
      cat: 'disaster',
      title: `${type[1]} · ${e.title}`,
      summary: kts ? `最大風速約 ${kts} 節（${Math.round(kts * 1.852)} km/h）` : last.magnitudeValue ? `${last.magnitudeValue} ${last.magnitudeUnit || ''}` : '',
      time: Date.parse(last.date) || Date.now(),
      source: 'NASA EONET' + (src ? ` / ${src.id}` : ''),
      url: safeUrl(src && src.url) || safeUrl(e.link),
      lat,
      lon,
      place: e.title,
      precision: 'point',
      kts,
      sev: type[0] === 'cyclone' ? (kts >= 96 ? 3 : kts >= 64 ? 2 : 1) : type[0] === 'volcano' ? 2 : 1,
    });
    if (type[0] === 'cyclone' && pts.length > 1) {
      tracks.push({
        id: 'e' + e.id,
        name: e.title,
        points: pts.map((g) => ({ lon: g.coordinates[0], lat: g.coordinates[1], t: Date.parse(g.date) || 0, kts: g.magnitudeUnit === 'kts' ? g.magnitudeValue : null })),
      });
    }
  }
  items.sort((a, b) => b.time - a.time);
  return { items, tracks, count: items.length, note: tracks.length ? `追蹤中氣旋 ${tracks.length} 個` : '' };
}

module.exports = {
  quakes: { id: 'quakes', label: 'USGS 地震', intervalMs: 2 * 60 * 1000, run: runQuakes },
  gdacs: { id: 'gdacs', label: 'GDACS 災害警報', intervalMs: 10 * 60 * 1000, run: runGdacs },
  eonet: { id: 'eonet', label: 'NASA EONET 自然事件', intervalMs: 15 * 60 * 1000, run: runEonet },
};
