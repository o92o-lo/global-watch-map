// Weather layers: precipitation radar (RainViewer), satellite imagery and
// global rain estimate (NASA GIBS), temperature field, city weather and the
// day/night line. Also the "weather at this point" popup.

import { RASTER_ANCHOR } from './basemap.js';
import { esc, getJson, fmtClock, fmtCoord, timeAgo, tempColor, wmo, windDir, wrapLon } from './util.js';

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';

/** GIBS serves the newest image under the time "default"; the bucket defeats caching every 10 minutes. */
function gibsUrl(layer, level, ext) {
  const bucket = Math.floor(Date.now() / 600000);
  return `${GIBS}/${layer}/default/default/GoogleMapsCompatible_Level${level}/{z}/{y}/{x}.${ext}?v=${bucket}`;
}

const GIBS_LAYERS = {
  'sat-ir': [
    ['Himawari_AHI_Band13_Clean_Infrared', 6, 'png'],
    ['GOES-West_ABI_Band13_Clean_Infrared', 6, 'png'],
    ['GOES-East_ABI_Band13_Clean_Infrared', 6, 'png'],
  ],
  'sat-color': [
    ['GOES-West_ABI_GeoColor', 7, 'png'],
    ['GOES-East_ABI_GeoColor', 7, 'png'],
  ],
  imerg: [['IMERG_Precipitation_Rate_30min', 6, 'png']],
  viirs: [['VIIRS_NOAA20_CorrectedReflectance_TrueColor', 9, 'jpg']],
};

/** 'Etc/GMT-1' (Open-Meteo's name for open sea) reads better as 'UTC+1'. */
function tzLabel(tz) {
  const m = /^Etc\/GMT([+-])(\d+)$/.exec(tz || '');
  if (m) return 'UTC' + (m[1] === '-' ? '+' : '−') + m[2];
  if (tz === 'GMT' || tz === 'Etc/GMT' || tz === 'Etc/UTC') return 'UTC';
  return tz || '';
}

export class Weather {
  constructor(map) {
    this.map = map;
    this.opacity = { radar: 0.8, 'sat-ir': 0.7, 'sat-color': 0.9, imerg: 0.75, viirs: 1, temp: 0.55 };
    this.on = {};
    this.radar = { frames: [], index: -1, playing: false, loading: false, timer: 0, added: new Set(), host: '' };
    this.onRadarChange = () => {};
    this.cities = [];
  }

  // ── NASA GIBS rasters ─────────────────────────────────────────────────────
  setGibs(group, on) {
    const map = this.map;
    this.on[group] = on;
    GIBS_LAYERS[group].forEach(([layer, level, ext], i) => {
      const id = `${group}-${i}`;
      if (on && !map.getSource(id)) {
        map.addSource(id, { type: 'raster', tiles: [gibsUrl(layer, level, ext)], tileSize: 256, maxzoom: level, attribution: 'NASA EOSDIS GIBS' });
        map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': this.opacity[group], 'raster-fade-duration': 300 } }, group === 'viirs' ? 'sat-anchor' : 'wx-anchor');
      } else if (map.getLayer(id)) {
        const src = map.getSource(id);
        if (on && src && src.setTiles) src.setTiles([gibsUrl(layer, level, ext)]); // may have been off for hours
        map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
      }
    });
  }

  refreshGibs(only) {
    for (const [group, layers] of Object.entries(GIBS_LAYERS)) {
      if (!this.on[group] || (only ? group !== only : group === 'viirs')) continue;
      layers.forEach(([layer, level, ext], i) => {
        const src = this.map.getSource(`${group}-${i}`);
        if (src && src.setTiles) src.setTiles([gibsUrl(layer, level, ext)]);
      });
    }
  }

  setOpacity(group, value) {
    this.opacity[group] = value;
    const map = this.map;
    if (group === 'radar') {
      const cur = this.radar.frames[this.radar.index];
      if (cur && map.getLayer(`radar-${cur.time}`)) map.setPaintProperty(`radar-${cur.time}`, 'raster-opacity', value);
    } else if (group === 'temp') {
      if (map.getLayer('temp')) map.setPaintProperty('temp', 'raster-opacity', value);
    } else {
      (GIBS_LAYERS[group] || []).forEach((_, i) => {
        if (map.getLayer(`${group}-${i}`)) map.setPaintProperty(`${group}-${i}`, 'raster-opacity', value);
      });
    }
  }

  // ── Radar (RainViewer) ────────────────────────────────────────────────────
  // RainViewer allows about 500 tiles a minute, so: large (512 px) tiles, only
  // the frame on screen is kept loaded, and the other frames are fetched one
  // by one when the animation is started.
  async loadRadar() {
    const json = await getJson('https://api.rainviewer.com/public/weather-maps.json');
    const frames = (json.radar && json.radar.past) || [];
    if (!frames.length) throw new Error('no radar frames');
    const r = this.radar;
    const wasLatest = r.index === r.frames.length - 1 || r.index < 0;
    const oldTime = r.frames[r.index] ? r.frames[r.index].time : 0;
    r.host = json.host;
    // Drop layers for frames that have aged out.
    const keep = new Set(frames.map((f) => f.time));
    for (const t of [...r.added]) {
      if (!keep.has(t)) {
        if (this.map.getLayer(`radar-${t}`)) this.map.removeLayer(`radar-${t}`);
        if (this.map.getSource(`radar-${t}`)) this.map.removeSource(`radar-${t}`);
        r.added.delete(t);
      }
    }
    r.frames = frames;
    let idx = frames.length - 1;
    if (!wasLatest) {
      const found = frames.findIndex((f) => f.time === oldTime);
      if (found >= 0) idx = found;
    }
    r.index = -1;
    if (this.on.radar) this.showFrame(idx);
    else r.index = idx;
    this.onRadarChange();
  }

  addFrame(i) {
    const r = this.radar;
    const f = r.frames[i];
    if (!f || r.added.has(f.time)) return;
    const id = `radar-${f.time}`;
    this.map.addSource(id, {
      type: 'raster',
      tiles: [`${r.host}${f.path}/512/{z}/{x}/{y}/2/1_1.png`],
      tileSize: 512,
      maxzoom: 6,
      attribution: '<a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>',
    });
    this.map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-opacity-transition': { duration: 0 } } }, 'wx-anchor-top');
    r.added.add(f.time);
  }

  /** Hidden frames stay loaded only while the animation runs. */
  frameVisibility() {
    const r = this.radar;
    const cur = r.frames[r.index];
    for (const t of r.added) {
      const id = `radar-${t}`;
      if (!this.map.getLayer(id)) continue;
      const keep = this.on.radar && (r.playing || (cur && cur.time === t));
      this.map.setLayoutProperty(id, 'visibility', keep ? 'visible' : 'none');
    }
  }

  showFrame(i) {
    const r = this.radar;
    if (!r.frames.length) return;
    i = Math.max(0, Math.min(r.frames.length - 1, i));
    this.addFrame(i);
    const next = r.frames[i];
    // Hide every other frame, not just the last one shown: after a refresh the old index is gone.
    for (const t of r.added) if (t !== next.time && this.map.getLayer(`radar-${t}`)) this.map.setPaintProperty(`radar-${t}`, 'raster-opacity', 0);
    r.index = i;
    this.frameVisibility();
    if (this.map.getLayer(`radar-${next.time}`)) this.map.setPaintProperty(`radar-${next.time}`, 'raster-opacity', this.on.radar ? this.opacity.radar : 0);
    this.onRadarChange();
  }

  setRadar(on) {
    this.on.radar = on;
    const r = this.radar;
    if (!on) {
      this.play(false);
      this.frameVisibility();
    } else if (r.frames.length) {
      this.showFrame(r.index < 0 ? r.frames.length - 1 : r.index);
    }
    this.onRadarChange();
  }

  play(on) {
    const r = this.radar;
    clearTimeout(r.timer);
    r.playing = !!on && r.frames.length > 1 && !!this.on.radar;
    r.loading = false;
    if (r.playing) {
      // Fetch the frames one at a time, then start stepping through them.
      r.loading = true;
      let i = 0;
      const preload = () => {
        if (!r.playing) return;
        while (i < r.frames.length && r.added.has(r.frames[i].time)) i++;
        if (i < r.frames.length) {
          this.addFrame(i);
          r.timer = setTimeout(preload, 380);
          return;
        }
        r.loading = false;
        this.onRadarChange();
        const step = () => {
          const last = r.frames.length - 1;
          const next = r.index >= last ? 0 : r.index + 1;
          this.showFrame(next);
          r.timer = setTimeout(step, next === last ? 1800 : 450);
        };
        r.timer = setTimeout(step, 900);
      };
      this.frameVisibility();
      preload();
    } else {
      this.frameVisibility();
    }
    this.onRadarChange();
  }

  // ── Temperature field ─────────────────────────────────────────────────────
  setTempData(grid) {
    this.grid = grid;
    if (this.on.temp) this.drawTemp();
  }

  setTemp(on) {
    this.on.temp = on;
    if (on) this.drawTemp();
    else if (this.map.getLayer('temp')) this.map.setLayoutProperty('temp', 'visibility', 'none');
  }

  drawTemp() {
    const g = this.grid;
    const map = this.map;
    if (!g) return;
    const W = 720;
    const H = 560;
    const LAT = 84;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(W, H);
    const yTop = Math.log(Math.tan(Math.PI / 4 + (LAT * Math.PI) / 360));
    const sample = (gx, gy) => {
      const i0 = Math.floor(gx) % g.nx;
      const i1 = (i0 + 1) % g.nx;
      const j0 = Math.max(0, Math.min(g.ny - 2, Math.floor(gy)));
      const fx = gx - Math.floor(gx);
      const fy = Math.max(0, Math.min(1, gy - j0));
      const a = j0 * g.nx;
      const b = a + g.nx;
      const v = [g.temp[a + i0], g.temp[a + i1], g.temp[b + i0], g.temp[b + i1]];
      if (v.some((x) => x === null || x === undefined)) return null;
      return v[0] * (1 - fx) * (1 - fy) + v[1] * fx * (1 - fy) + v[2] * (1 - fx) * fy + v[3] * fx * fy;
    };
    for (let y = 0; y < H; y++) {
      // Rows are evenly spaced in Web Mercator, so the picture lines up with the map.
      const my = yTop - (2 * yTop * (y + 0.5)) / H;
      const lat = (2 * Math.atan(Math.exp(my)) - Math.PI / 2) * (180 / Math.PI);
      const gy = (lat - g.lat0) / g.d;
      for (let x = 0; x < W; x++) {
        const lon = -180 + (360 * (x + 0.5)) / W;
        const gx = (((lon - g.lon0) / g.d) % g.nx + g.nx) % g.nx;
        const t = sample(gx, gy);
        const o = (y * W + x) * 4;
        if (t === null) continue;
        const c = tempColor(t);
        img.data[o] = c[0];
        img.data[o + 1] = c[1];
        img.data[o + 2] = c[2];
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const url = cv.toDataURL('image/png');
    const coordinates = [[-180, LAT], [180, LAT], [180, -LAT], [-180, -LAT]];
    if (map.getSource('temp')) {
      map.getSource('temp').updateImage({ url, coordinates });
      map.setLayoutProperty('temp', 'visibility', 'visible');
    } else {
      map.addSource('temp', { type: 'image', url, coordinates });
      map.addLayer({ id: 'temp', type: 'raster', source: 'temp', paint: { 'raster-opacity': this.opacity.temp, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, 'wx-anchor');
    }
  }

  // ── City weather labels ───────────────────────────────────────────────────
  initCities() {
    const map = this.map;
    map.addSource('cities', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'cities',
      type: 'symbol',
      source: 'cities',
      minzoom: 2.2,
      layout: {
        'icon-image': ['get', 'icon'],
        'icon-size': 0.82,
        'icon-anchor': 'right',
        'icon-offset': [-2, 0],
        'text-field': ['format', ['get', 'temp'], { 'font-scale': 1.05 }, '\n', {}, ['get', 'label'], { 'font-scale': 0.78, 'text-color': '#9fb0c8' }],
        'text-font': ['Noto Sans Bold'],
        'text-size': 13,
        'text-anchor': 'left',
        'text-justify': 'left',
        'text-line-height': 1.15,
        'text-offset': [0.1, 0],
        'symbol-sort-key': ['-', 0, ['get', 'rank']],
        'text-padding': 6,
      },
      paint: { 'text-color': ['get', 'color'], 'text-halo-color': 'rgba(8,12,20,0.9)', 'text-halo-width': 1.4 },
    });
  }

  setCities(list, lang) {
    this.cities = list || this.cities;
    this.lang = lang || this.lang || 'zh';
    const src = this.map.getSource('cities');
    if (!src) return;
    src.setData({
      type: 'FeatureCollection',
      features: this.cities.map((c) => {
        const [label, icon] = wmo(c.code, c.day);
        const col = tempColor(c.temp).map((v) => Math.round(v * 0.55 + 255 * 0.45));
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
          properties: {
            layer: 'city', name: c.name, zh: c.zh, label: this.lang === 'en' ? c.name : c.zh || c.name,
            temp: `${Math.round(c.temp)}°`, t: c.temp, wind: c.wind, wx: label, icon,
            color: `rgb(${col.join(',')})`, rank: (c.capital ? 2e7 : 0) + (c.pop || 0),
          },
        };
      }),
    });
  }

  // ── Day / night ───────────────────────────────────────────────────────────
  initTerminator() {
    const map = this.map;
    map.addSource('night', { type: 'geojson', data: nightPolygon() });
    map.addLayer({ id: 'night', type: 'fill', source: 'night', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#00030a', 'fill-opacity': 0.3, 'fill-antialias': false } }, 'wx-anchor-top');
    map.addLayer({ id: 'night-line', type: 'line', source: 'night', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#ffd98a', 'line-opacity': 0.28, 'line-width': 1.2, 'line-blur': 1.5 } }, 'wx-anchor-top');
    setInterval(() => {
      if (map.getSource('night')) map.getSource('night').setData(nightPolygon());
    }, 60000);
  }
}

/** Sub-solar point for a moment in time (low-precision almanac formulae). */
function sunPosition(ms) {
  const rad = Math.PI / 180;
  const d = ms / 86400000 - 10957.5; // days since J2000.0
  const g = (357.529 + 0.98560028 * d) * rad;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / rad;
  const decl = Math.asin(Math.sin(e) * Math.sin(L)) / rad;
  const gmst = (((18.697374558 + 24.06570982441908 * d) % 24) + 24) % 24;
  return { lat: decl, lon: wrapLon(ra - gmst * 15) };
}

function nightPolygon(ms = Date.now()) {
  const rad = Math.PI / 180;
  const sun = sunPosition(ms);
  const decl = (Math.abs(sun.lat) < 0.01 ? (sun.lat < 0 ? -0.01 : 0.01) : sun.lat) * rad;
  const ring = [];
  for (let lon = -180; lon <= 180; lon += 2) {
    const ha = (lon - sun.lon) * rad;
    const lat = Math.atan(-Math.cos(ha) / Math.tan(decl)) / rad;
    ring.push([lon, Math.max(-85, Math.min(85, lat))]);
  }
  // Close the shape over the pole that is in darkness.
  const pole = sun.lat > 0 ? -85.05 : 85.05;
  const line = ring.slice();
  ring.push([180, pole], [-180, pole], ring[0]);
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} },
      { type: 'Feature', geometry: { type: 'LineString', coordinates: line }, properties: {} },
    ],
  };
}

// ── Weather at a point ──────────────────────────────────────────────────────
export async function pointWeatherHtml(lat, lon, placeName) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${wrapLon(lon).toFixed(3)}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day' +
    '&hourly=temperature_2m,precipitation_probability,precipitation&forecast_hours=24' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum&forecast_days=4&timezone=auto';
  const j = await getJson(url, 15000);
  const c = j.current;
  const [label] = wmo(c.weather_code, c.is_day);
  const col = tempColor(c.temperature_2m).map(Math.round);
  const temps = j.hourly.temperature_2m;
  const pops = j.hourly.precipitation_probability || [];
  const lo = Math.min(...temps);
  const hi = Math.max(...temps);
  const W = 252;
  const H = 46;
  const x = (i) => (i / (temps.length - 1)) * W;
  const y = (t) => H - 6 - ((t - lo) / Math.max(1, hi - lo)) * (H - 16);
  const path = temps.map((t, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(t).toFixed(1)}`).join('');
  const bars = pops.map((p, i) => (p > 5 ? `<rect x="${(x(i) - 3).toFixed(1)}" y="${(H - (p / 100) * 18).toFixed(1)}" width="6" height="${((p / 100) * 18).toFixed(1)}" rx="1" fill="rgba(90,184,255,.45)"/>` : '')).join('');
  const hours = j.hourly.time;
  const tick = (i) => `<text x="${x(i).toFixed(1)}" y="${H + 11}" text-anchor="${i === 0 ? 'start' : i === hours.length - 1 ? 'end' : 'middle'}">${esc(hours[i].slice(11, 16))}</text>`;
  const days = j.daily.time.map((d, i) => {
    const [dl] = wmo(j.daily.weather_code[i], 1);
    const dt = new Date(d + 'T00:00:00');
    return `<div class="wx-day"><span>${i === 0 ? '今天' : '週' + '日一二三四五六'[dt.getDay()]}</span><span>${esc(dl)}</span><span class="num">${Math.round(j.daily.temperature_2m_min[i])}° / ${Math.round(j.daily.temperature_2m_max[i])}°</span><span class="num dim">${j.daily.precipitation_sum[i] > 0 ? j.daily.precipitation_sum[i].toFixed(1) + ' mm' : '—'}</span></div>`;
  }).join('');
  return `
    <div class="pop wx-pop">
      <div class="pop-kicker" style="--c:#5ab8ff">此處天氣</div>
      <div class="pop-title">${esc(placeName || fmtCoord(lat, wrapLon(lon)))}</div>
      <div class="pop-meta">${placeName ? esc(fmtCoord(lat, wrapLon(lon))) + ' · ' : ''}${esc(tzLabel(j.timezone))} · 當地 ${esc(String(c.time).slice(11, 16))}</div>
      <div class="wx-now">
        <div class="wx-temp" style="color:rgb(${col.join(',')})">${Math.round(c.temperature_2m)}°</div>
        <div class="wx-desc"><b>${esc(label)}</b><span>體感 ${Math.round(c.apparent_temperature)}°</span></div>
      </div>
      <div class="wx-grid">
        <div><span>風</span><b>${esc(windDir(c.wind_direction_10m))}風 ${Math.round(c.wind_speed_10m)} km/h</b></div>
        <div><span>陣風</span><b>${Math.round(c.wind_gusts_10m)} km/h</b></div>
        <div><span>濕度</span><b>${Math.round(c.relative_humidity_2m)}%</b></div>
        <div><span>雲量</span><b>${Math.round(c.cloud_cover)}%</b></div>
        <div><span>氣壓</span><b>${Math.round(c.pressure_msl)} hPa</b></div>
        <div><span>降水</span><b>${c.precipitation > 0 ? c.precipitation.toFixed(1) + ' mm' : '無'}</b></div>
      </div>
      <div class="wx-chart-title">未來 24 小時 · 氣溫 ${Math.round(lo)}°–${Math.round(hi)}° 與降雨機率</div>
      <svg class="wx-chart" viewBox="-2 0 ${W + 4} ${H + 14}" role="img" aria-label="未來 24 小時氣溫與降雨機率">
        ${bars}
        <path d="${path}" fill="none" stroke="#ffd35c" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>
        <circle cx="${x(0)}" cy="${y(temps[0]).toFixed(1)}" r="2.6" fill="#ffd35c"/>
        ${[0, 6, 12, 18, hours.length - 1].map(tick).join('')}
      </svg>
      <div class="wx-days">${days}</div>
      <div class="pop-foot">Open-Meteo 預報模式 · ${esc(timeAgo(Date.now()))}查詢</div>
    </div>`;
}

export { fmtClock };
