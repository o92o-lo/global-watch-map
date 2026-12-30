// Conflict layers from GDELT: violent-conflict hotspots, heat map, per-country
// intensity, protests and military posture.

import { esc, safeHref, timeAgo, fmtLocal } from './util.js';

const KIND = {
  armed: { label: '武裝衝突', color: '#ff5148' },
  assault: { label: '襲擊', color: '#ff8a3d' },
  mass: { label: '大規模暴力', color: '#ff3d9a' },
  protest: { label: '抗議示威', color: '#ffb23f' },
  posture: { label: '軍事動態', color: '#f08bd0' },
};

const empty = { type: 'FeatureCollection', features: [] };

function shortPlace(p) {
  return String(p || '').split(',')[0].trim();
}

export class Conflict {
  constructor(map) {
    this.map = map;
    this.data = null;
    this.minN = 2;
    this.lang = 'zh';
    this.on = { hotspots: true, heat: false, countries: false, protest: false, posture: false };
  }

  init() {
    const map = this.map;
    map.addSource('countries', { type: 'geojson', data: 'data/countries.geojson' });
    map.addLayer({ id: 'conflict-countries', type: 'fill', source: 'countries', layout: { visibility: 'none' }, paint: { 'fill-color': 'rgba(0,0,0,0)', 'fill-outline-color': 'rgba(0,0,0,0)' } }, 'wx-anchor-top');

    for (const id of ['conflict', 'protest', 'posture']) map.addSource(id, { type: 'geojson', data: empty });

    map.addLayer({
      id: 'conflict-heat', type: 'heatmap', source: 'conflict', maxzoom: 9, layout: { visibility: 'none' },
      paint: {
        'heatmap-weight': ['interpolate', ['linear'], ['get', 'n'], 1, 0.08, 10, 0.4, 60, 1],
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 1, 0.9, 6, 2.2],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 1, 14, 4, 26, 8, 46],
        'heatmap-opacity': 0.72,
        'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(255,81,72,0)', 0.15, 'rgba(160,30,60,0.45)', 0.4, 'rgba(235,60,60,0.75)', 0.7, 'rgba(255,140,60,0.9)', 1, 'rgba(255,236,150,0.95)'],
      },
    });

    const radius = (base) => ['interpolate', ['linear'], ['zoom'],
      1, ['interpolate', ['linear'], ['sqrt', ['get', 'n']], 1, 2.2 * base, 4, 5 * base, 12, 11 * base, 22, 18 * base],
      7, ['interpolate', ['linear'], ['sqrt', ['get', 'n']], 1, 5 * base, 4, 9 * base, 12, 17 * base, 22, 26 * base]];

    map.addLayer({
      id: 'posture-pt', type: 'circle', source: 'posture', layout: { visibility: 'none' },
      paint: { 'circle-radius': radius(0.9), 'circle-color': 'rgba(240,139,208,0.12)', 'circle-stroke-color': KIND.posture.color, 'circle-stroke-width': 1.4 },
    });
    map.addLayer({
      id: 'protest-pt', type: 'circle', source: 'protest', layout: { visibility: 'none' },
      paint: { 'circle-radius': radius(0.85), 'circle-color': KIND.protest.color, 'circle-opacity': 0.5, 'circle-stroke-color': 'rgba(255,220,160,0.85)', 'circle-stroke-width': 0.8 },
    });
    map.addLayer({
      id: 'conflict-glow', type: 'circle', source: 'conflict', filter: ['>=', ['get', 'n'], 6],
      paint: { 'circle-radius': radius(1.9), 'circle-color': '#ff5148', 'circle-opacity': 0.16, 'circle-blur': 0.9 },
    });
    map.addLayer({
      id: 'conflict-pt', type: 'circle', source: 'conflict',
      paint: {
        'circle-radius': radius(1),
        'circle-color': ['match', ['get', 'kind'], 'assault', KIND.assault.color, 'mass', KIND.mass.color, KIND.armed.color],
        'circle-opacity': ['interpolate', ['linear'], ['get', 'age'], 0, 0.82, 24, 0.55, 72, 0.4],
        'circle-stroke-color': 'rgba(255,225,215,0.9)',
        'circle-stroke-width': ['interpolate', ['linear'], ['get', 'n'], 1, 0.4, 20, 1.2],
      },
    });
    map.addLayer({
      id: 'conflict-label', type: 'symbol', source: 'conflict', filter: ['>=', ['get', 'n'], 12],
      layout: {
        'text-field': ['format', ['get', 'short'], {}, ' ', {}, ['to-string', ['get', 'n']], { 'font-scale': 0.85, 'text-color': '#ffb4ad' }],
        'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-offset': [0, 1.1], 'text-anchor': 'top',
        'symbol-sort-key': ['-', 0, ['get', 'n']], 'text-max-width': 9,
      },
      paint: { 'text-color': '#ffe3df', 'text-halo-color': 'rgba(20,6,8,0.92)', 'text-halo-width': 1.5 },
    });
    this.applyVisibility();
  }

  setLang(lang) {
    this.lang = lang;
    if (this.data) this.setData(this.data);
  }

  setData(data) {
    this.data = data;
    const now = data.latest || Date.now();
    const fc = (list, group) => ({
      type: 'FeatureCollection',
      features: list.map((h, i) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [h.lon, h.lat] },
        properties: { layer: group, idx: i, n: h.n, kind: h.kind, short: this.lang === 'en' ? shortPlace(h.place) : h.zh || shortPlace(h.place), age: Math.max(0, (now - h.last) / 3600000) },
      })),
    });
    const map = this.map;
    map.getSource('conflict').setData(fc(data.conflict, 'conflict'));
    map.getSource('protest').setData(fc(data.protest, 'protest'));
    map.getSource('posture').setData(fc(data.posture, 'posture'));
    this.paintCountries();
  }

  paintCountries() {
    const map = this.map;
    if (!this.data || !map.getLayer('conflict-countries')) return;
    const entries = Object.entries(this.data.countries || {}).filter(([k, n]) => k && n >= 3);
    if (!entries.length) {
      map.setPaintProperty('conflict-countries', 'fill-color', 'rgba(0,0,0,0)');
      return;
    }
    const max = Math.max(...entries.map(([, n]) => n));
    const expr = ['match', ['get', 'fips']];
    for (const [fips, n] of entries) {
      // Compressed scale: a handful of reports is barely tinted, the busiest country is strongest.
      const f = Math.pow(n / max, 0.42);
      expr.push(fips, `rgba(255,72,62,${(0.03 + f * 0.55).toFixed(3)})`);
    }
    expr.push('rgba(0,0,0,0)');
    map.setPaintProperty('conflict-countries', 'fill-color', expr);
  }

  setMinN(n) {
    this.minN = n;
    this.applyVisibility();
  }

  set(name, on) {
    this.on[name] = on;
    this.applyVisibility();
  }

  applyVisibility() {
    const map = this.map;
    const vis = (id, on) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    vis('conflict-pt', this.on.hotspots);
    vis('conflict-glow', this.on.hotspots);
    vis('conflict-label', this.on.hotspots);
    vis('conflict-heat', this.on.heat);
    vis('conflict-countries', this.on.countries);
    vis('protest-pt', this.on.protest);
    vis('posture-pt', this.on.posture);
    const f = ['>=', ['get', 'n'], this.minN];
    if (map.getLayer('conflict-pt')) map.setFilter('conflict-pt', f);
    if (map.getLayer('conflict-glow')) map.setFilter('conflict-glow', ['>=', ['get', 'n'], Math.max(6, this.minN)]);
    if (map.getLayer('conflict-label')) map.setFilter('conflict-label', ['>=', ['get', 'n'], Math.max(12, this.minN)]);
    if (map.getLayer('protest-pt')) map.setFilter('protest-pt', f);
    if (map.getLayer('posture-pt')) map.setFilter('posture-pt', f);
  }

  get interactiveLayers() {
    return ['conflict-pt', 'protest-pt', 'posture-pt'];
  }

  visibleCount() {
    return this.data ? this.data.conflict.filter((h) => h.n >= this.minN).length : 0;
  }

  popupHtml(group, idx) {
    const h = this.data && this.data[group] && this.data[group][idx];
    if (!h) return '';
    const k = KIND[group === 'conflict' ? h.kind : group] || KIND.armed;
    const chips = h.codes.map((c) => `<span class="chip">${esc(c.label)} <b>${c.n}</b></span>`).join('');
    const links = h.links.map((l) => {
      const href = safeHref(l.url);
      if (!href) return '';
      return `<li><a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(l.title || l.domain)}</a><span class="src">${esc(l.domain)} · ${esc(l.label)} · ${esc(timeAgo(l.t))}</span></li>`;
    }).join('');
    return `
      <div class="pop">
        <div class="pop-kicker" style="--c:${k.color}">${esc(k.label)}${h.approx ? ' · 位置為區域級' : ''}</div>
        <div class="pop-title">${h.zh && this.lang !== 'en' ? esc(h.zh) + ' <small>' + esc(shortPlace(h.place)) + '</small>' : esc(h.place)}</div>
        <div class="pop-meta">${h.country ? esc(h.country) + ' · ' : ''}近 ${this.data.hours} 小時 <b>${h.n}</b> 篇報導、<b>${h.mentions}</b> 次提及 · 最新 ${esc(fmtLocal(h.last))}</div>
        <div class="chips">${chips}</div>
        ${h.actors.length ? `<div class="pop-actors">涉及：${h.actors.map(esc).join('、')}</div>` : ''}
        <ul class="links">${links}</ul>
        <div class="pop-foot">GDELT 以機器判讀全球新聞後自動編碼，位置與分類可能有誤，請以原始報導為準。</div>
      </div>`;
  }
}
