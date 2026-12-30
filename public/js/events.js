// Important events (curated Wikipedia items + news headlines) and natural
// hazards (earthquakes, disaster alerts, storms, volcanoes, wildfires).

import { esc, safeHref, timeAgo, fmtLocal, CAT, HAZARD } from './util.js';

const empty = { type: 'FeatureCollection', features: [] };

export class Events {
  constructor(map) {
    this.map = map;
    this.raw = { news: [], wiki: [], quakes: [], gdacs: [], eonet: [], tracks: [] };
    this.byId = new Map();
    this.on = { wiki: true, news: true, quakes: true, gdacs: true, eonet: true };
    this.cats = null; // Set of categories to show, or null for all
    this.minMag = 4.5;
    this.pulses = [];
  }

  init() {
    const map = this.map;
    map.addSource('tracks', { type: 'geojson', data: empty });
    map.addLayer({ id: 'track-line', type: 'line', source: 'tracks', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': HAZARD.cyclone.color, 'line-width': 1.8, 'line-opacity': 0.75, 'line-dasharray': [1, 1.6] } });
    map.addLayer({ id: 'track-pt', type: 'circle', source: 'tracks', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 2.6, 'circle-color': HAZARD.cyclone.color, 'circle-opacity': 0.8 } });

    map.addSource('hazards', { type: 'geojson', data: empty });
    map.addLayer({
      id: 'quake-pt', type: 'circle', source: 'hazards', filter: ['==', ['get', 'kind'], 'quake'],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'],
          1, ['interpolate', ['exponential', 1.6], ['get', 'mag'], 2.5, 1.5, 5, 4, 6.5, 9, 8, 18],
          7, ['interpolate', ['exponential', 1.6], ['get', 'mag'], 2.5, 4, 5, 9, 6.5, 18, 8, 34]],
        'circle-color': HAZARD.quake.color,
        'circle-opacity': ['interpolate', ['linear'], ['get', 'age'], 0, 0.75, 24, 0.4, 168, 0.18],
        'circle-stroke-color': '#e3d6ff',
        'circle-stroke-width': ['interpolate', ['linear'], ['get', 'age'], 0, 1.4, 24, 0.7, 168, 0.3],
        'circle-stroke-opacity': 0.85,
      },
    });
    map.addLayer({
      id: 'hazard-minor', type: 'circle', source: 'hazards', filter: ['all', ['!=', ['get', 'kind'], 'quake'], ['<', ['get', 'sev'], 1]],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 2.2, 6, 5], 'circle-color': ['match', ['get', 'kind'], 'wildfire', HAZARD.wildfire.color, HAZARD.flood.color], 'circle-opacity': 0.75, 'circle-stroke-color': 'rgba(8,12,20,0.7)', 'circle-stroke-width': 0.6 },
    });
    map.addLayer({
      id: 'hazard-pt', type: 'symbol', source: 'hazards', filter: ['all', ['!=', ['get', 'kind'], 'quake'], ['>=', ['get', 'sev'], 1]],
      layout: {
        'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.62, 6, 0.9],
        'icon-allow-overlap': true, 'symbol-sort-key': ['get', 'sev'],
      },
    });

    map.addSource('events', {
      type: 'geojson', data: empty, cluster: true, clusterRadius: 34, clusterMaxZoom: 14,
      clusterProperties: { conflict: ['+', ['case', ['==', ['get', 'cat'], 'conflict'], 1, 0]], sev: ['max', ['get', 'sev']] },
    });
    const isConflict = ['>=', ['/', ['get', 'conflict'], ['get', 'point_count']], 0.5];
    map.addLayer({
      id: 'events-cluster', type: 'circle', source: 'events', filter: ['has', 'point_count'],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['get', 'point_count'], 2, 10, 10, 14, 40, 19, 150, 25],
        'circle-color': ['case', isConflict, 'rgba(255,81,72,0.9)', 'rgba(53,214,180,0.9)'],
        'circle-stroke-color': ['case', isConflict, 'rgba(255,81,72,0.3)', 'rgba(53,214,180,0.3)'],
        'circle-stroke-width': 5,
      },
    });
    map.addLayer({
      id: 'events-count', type: 'symbol', source: 'events', filter: ['has', 'point_count'],
      layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-allow-overlap': true },
      paint: { 'text-color': '#08101c' },
    });
    map.addLayer({
      id: 'events-pt', type: 'symbol', source: 'events', filter: ['!', ['has', 'point_count']],
      layout: { 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.7, 6, 0.95], 'icon-allow-overlap': true },
    });
  }

  get interactiveLayers() {
    return ['events-pt', 'events-cluster', 'hazard-pt', 'quake-pt', 'hazard-minor'];
  }

  setData(raw) {
    this.raw = raw;
    this.byId.clear();
    for (const k of ['news', 'wiki', 'quakes', 'gdacs', 'eonet']) for (const it of raw[k] || []) this.byId.set(it.id, it);
    this.render();
  }

  set(name, on) {
    this.on[name] = on;
    this.render();
  }

  setCats(cats) {
    this.cats = cats;
    this.render();
  }

  setMinMag(m) {
    this.minMag = m;
    this.render();
  }

  render() {
    const map = this.map;
    if (!map.getSource('events')) return;
    const now = Date.now();
    const pt = (it, props) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [it.lon, it.lat] }, properties: { id: it.id, sev: it.sev || 0, ...props } });
    const located = (it) => Number.isFinite(it.lat) && Number.isFinite(it.lon);

    const ev = [];
    for (const k of ['wiki', 'news']) {
      if (!this.on[k]) continue;
      for (const it of this.raw[k] || []) {
        if (!located(it)) continue;
        if (this.cats && !this.cats.has(it.cat)) continue;
        const cat = CAT[it.cat] ? it.cat : 'other';
        ev.push(pt(it, { layer: 'event', cat, icon: `cat-${cat}${it.sev >= 3 ? '-hi' : ''}` }));
      }
    }
    map.getSource('events').setData({ type: 'FeatureCollection', features: ev });

    const hz = [];
    if (this.on.quakes) {
      for (const it of this.raw.quakes || []) {
        if (it.mag < this.minMag) continue;
        hz.push(pt(it, { layer: 'hazard', kind: 'quake', mag: it.mag, age: Math.max(0, (now - it.time) / 3600000) }));
      }
    }
    for (const k of ['gdacs', 'eonet']) {
      if (!this.on[k]) continue;
      for (const it of this.raw[k] || []) {
        if (!located(it)) continue;
        const kind = HAZARD[it.kind] ? it.kind : 'manmade';
        const lvl = it.level === 'Red' ? '-red' : it.level === 'Orange' ? '-orange' : '';
        hz.push(pt(it, { layer: 'hazard', kind, icon: `hz-${kind}${lvl}` }));
      }
    }
    map.getSource('hazards').setData({ type: 'FeatureCollection', features: hz });

    const tr = [];
    if (this.on.eonet) {
      for (const t of this.raw.tracks || []) {
        // Keep the line continuous across the antimeridian.
        const coords = [];
        let prev = null;
        for (const p of t.points) {
          let lon = p.lon;
          if (prev !== null) {
            while (lon - prev > 180) lon -= 360;
            while (lon - prev < -180) lon += 360;
          }
          prev = lon;
          coords.push([lon, p.lat]);
        }
        tr.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: { id: t.id } });
        for (const c of coords.slice(0, -1)) tr.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { id: t.id } });
      }
    }
    map.getSource('tracks').setData({ type: 'FeatureCollection', features: tr });
    this.renderPulses(now);
  }

  /** A few animated rings mark what is both fresh and significant. */
  renderPulses(now) {
    for (const m of this.pulses) m.remove();
    this.pulses = [];
    const list = [];
    if (this.on.quakes) for (const q of this.raw.quakes || []) if (q.mag >= 5.5 && q.mag >= this.minMag && now - q.time < 6 * 3600000) list.push([q, HAZARD.quake.color]);
    for (const k of ['gdacs', 'eonet']) if (this.on[k]) for (const h of this.raw[k] || []) if (h.sev >= 2 && now - h.time < 12 * 3600000) list.push([h, h.level === 'Red' ? '#ff4b4b' : '#ff9a3d']);
    for (const k of ['wiki', 'news']) if (this.on[k]) for (const e of this.raw[k] || []) if (e.sev >= 3 && Number.isFinite(e.lat) && now - e.time < 3 * 3600000 && (!this.cats || this.cats.has(e.cat))) list.push([e, (CAT[e.cat] || CAT.other).color]);
    for (const [it, color] of list.slice(0, 14)) {
      const el = document.createElement('div');
      el.className = 'pulse';
      el.style.setProperty('--c', color);
      this.pulses.push(new maplibregl.Marker({ element: el }).setLngLat([it.lon, it.lat]).addTo(this.map));
    }
  }

  // ── Popups ────────────────────────────────────────────────────────────────
  itemHtml(it) {
    if (!it) return '';
    if (it.kind === 'quake') {
      return `
        <div class="pop">
          <div class="pop-kicker" style="--c:${HAZARD.quake.color}">地震 · USGS</div>
          <div class="pop-title"><span class="mag">M${it.mag.toFixed(1)}</span> ${esc(it.place)}</div>
          <div class="pop-meta">${esc(fmtLocal(it.time))}（${esc(timeAgo(it.time))}）${it.depth !== null ? ` · 深度 ${it.depth} km` : ''}${Number(it.felt) > 0 ? ` · ${Number(it.felt)} 人回報有感` : ''}</div>
          ${it.tsunami ? '<div class="pop-flag">已發布海嘯相關訊息，請查看官方公告</div>' : ''}
          ${this.linkList([{ url: it.url, name: 'USGS 事件頁面' }])}
        </div>`;
    }
    const hazard = it.kind !== 'news' && it.kind !== 'wiki';
    const def = hazard ? HAZARD[it.kind] || HAZARD.manmade : CAT[it.cat] || CAT.other;
    const links = it.links && it.links.length ? it.links : [{ url: it.url, name: it.kind === 'news' ? `閱讀原文（${it.source}）` : it.source }];
    return `
      <div class="pop">
        <div class="pop-kicker" style="--c:${def.color}">${esc(def.label)} · ${esc(it.source || '')}</div>
        ${it.topic ? `<div class="pop-topic">${esc(it.topic)}</div>` : ''}
        <div class="pop-title${it.title.length > 90 ? ' long' : ''}">${esc(it.title)}</div>
        ${it.summary ? `<div class="pop-body">${esc(it.summary)}</div>` : ''}
        <div class="pop-meta">${it.dateOnly ? esc(it.dateOnly) : `${esc(fmtLocal(it.time))}（${esc(timeAgo(it.time))}）`}${it.place ? ' · ' + esc(it.place) : ''}${it.precision === 'country' ? '（國家級定位）' : ''}</div>
        ${this.linkList(links)}
      </div>`;
  }

  linkList(links) {
    const li = links.map((l) => {
      const href = safeHref(l.url);
      return href ? `<li><a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(l.name || '來源')} ↗</a></li>` : '';
    }).join('');
    return li ? `<ul class="links inline">${li}</ul>` : '';
  }

  clusterHtml(ids, total = ids.length) {
    const items = ids.map((id) => this.byId.get(id)).filter(Boolean).sort((a, b) => b.sev - a.sev || b.time - a.time);
    if (!items.length) return '';
    const SHOW = 60;
    const rows = items.slice(0, SHOW).map((it) => {
      const def = CAT[it.cat] || CAT.other;
      const href = safeHref(it.url);
      const title = href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(it.title)}</a>` : esc(it.title);
      return `<li><span class="dot" style="background:${def.color}"></span><div>${title}<span class="src">${esc(def.label)} · ${esc(it.source)} · ${it.dateOnly ? esc(it.dateOnly) : esc(timeAgo(it.time))}${it.place ? ' · ' + esc(it.place) : ''}</span></div></li>`;
    }).join('');
    return `
      <div class="pop">
        <div class="pop-kicker" style="--c:#35d6b4">此處 ${Math.max(total, items.length)} 則事件</div>
        <ul class="links list">${rows}</ul>
        ${Math.max(total, items.length) > SHOW ? `<div class="pop-note">先列出最重要的 ${SHOW} 則，其餘 ${Math.max(total, items.length) - SHOW} 則可在右側「即時動態」搜尋地名查看</div>` : ''}
      </div>`;
  }
}
