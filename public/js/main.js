// Page wiring: the map, the layer panel, polling and popups.

import { $, $$, esc, getJson, getPref, setPref, timeAgo, fmtClock, fmtUtc, TEMP_STOPS } from './util.js';
import { buildStyle, nameField, LABEL_LAYERS, RASTER_ANCHOR } from './basemap.js';
import { addIcons } from './icons.js';
import { WindLayer } from './wind.js';
import { Weather, pointWeatherHtml } from './weather.js';
import { Conflict } from './conflict.js';
import { Events } from './events.js';
import { Feed } from './feed.js';
import { searchPlaces } from './places.js';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let lang = getPref('lang', 'zh');
let hours = getPref('hours', 24);
let lastWeather = null;
let lastEvents = null;
let serverOk = true;
// Online version (GitHub Pages): no server of our own, the data are files that a scheduled job rewrites.
const STATIC = !!window.GW_STATIC;
function dataUrl(url) {
  if (!STATIC) return url;
  const m = /^\/api\/(\w+)(?:\?hours=(\d+))?$/.exec(url);
  if (!m) return url;
  // The minute in the address keeps browsers and the CDN from handing back an old copy.
  return `api/${m[1]}${m[2] ? '-' + m[2] : ''}.json?v=${Math.floor(Date.now() / 60000)}`;
}

const view = getPref('view', null) || { center: [15, 22], zoom: 1.4 };
const map = new maplibregl.Map({
  container: 'map',
  style: buildStyle(lang),
  center: view.center,
  zoom: view.zoom,
  minZoom: 0.7,
  maxZoom: 12,
  dragRotate: false,
  pitchWithRotate: false,
  touchPitch: false,
  attributionControl: false,
  fadeDuration: 150,
});
map.touchZoomRotate.disableRotation();
map.keyboard.disableRotation();
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
map.addControl(new maplibregl.ScaleControl({ maxWidth: 110 }), 'bottom-right');
map.on('moveend', () => setPref('view', { center: map.getCenter().toArray().map((v) => +v.toFixed(3)), zoom: +map.getZoom().toFixed(2) }));

const popup = new maplibregl.Popup({ maxWidth: '340px', className: 'gw-popup', offset: 12, closeButton: true, focusAfterOpen: false });
const wx = new Weather(map);
const conflict = new Conflict(map);
const events = new Events(map);
let wind = null;

const feed = new Feed({
  onSelect(it) {
    if (!Number.isFinite(it.lat)) return;
    const zoom = Math.max(map.getZoom(), it.precision === 'country' ? 3.4 : it.kind === 'quake' ? 4.5 : 5);
    map.flyTo({ center: [it.lon, it.lat], zoom, speed: 1.5, essential: true, offset: [0, 110] });
    openPopup([it.lon, it.lat], [{ label: '事件', color: '#35d6b4', html: () => events.itemHtml(it) }, weatherView({ lng: it.lon, lat: it.lat }, '')]);
    if (window.matchMedia('(max-width: 860px)').matches) document.body.classList.remove('show-feed');
  },
  onFilter(cats) {
    events.setCats(cats);
  },
});

// ── Layer registry ──────────────────────────────────────────────────────────
const GROUPS = [
  { id: 'weather', title: '天氣', color: '#5ab8ff' },
  { id: 'conflict', title: '衝突與動盪', color: '#ff5148' },
  { id: 'events', title: '重大事件', color: '#35d6b4' },
  { id: 'hazards', title: '自然災害', color: '#b693ff' },
];

const LAYERS = [
  { g: 'weather', id: 'radar', name: '雷達降水回波', hint: 'RainViewer · 每 10 分鐘', def: true, opacity: 'radar', apply: (on) => wx.setRadar(on) },
  { g: 'weather', id: 'wind', name: '風場動畫', hint: '10 公尺風 · 逐時更新', def: !reducedMotion, apply: (on) => wind && wind.setEnabled(on) },
  { g: 'weather', id: 'cities', name: '城市天氣', hint: '氣溫與天氣現象', def: true, apply: (on) => vis('cities', on) },
  { g: 'weather', id: 'sat-ir', name: '衛星雲圖（紅外線）', hint: 'GOES、Himawari · 每 10 分鐘', def: false, opacity: 'sat-ir', apply: (on) => wx.setGibs('sat-ir', on) },
  { g: 'weather', id: 'sat-color', name: '衛星雲圖（真實色彩）', hint: 'GOES · 美洲與東太平洋', def: false, opacity: 'sat-color', apply: (on) => wx.setGibs('sat-color', on) },
  { g: 'weather', id: 'imerg', name: '全球降水估計', hint: 'NASA IMERG · 約延遲 4–6 小時', def: false, opacity: 'imerg', apply: (on) => wx.setGibs('imerg', on) },
  { g: 'weather', id: 'temp', name: '氣溫分布', hint: '2 公尺氣溫 · 逐時更新', def: false, opacity: 'temp', apply: (on) => wx.setTemp(on) },
  { g: 'weather', id: 'night', name: '晝夜分界', hint: '目前的黑夜範圍', def: true, apply: (on) => { vis('night', on); vis('night-line', on); } },
  { g: 'weather', id: 'viirs', name: '今日衛星底圖', hint: 'VIIRS 真實色彩 · 每日', def: false, apply: (on) => wx.setGibs('viirs', on) },

  { g: 'conflict', id: 'hotspots', name: '武裝衝突熱點', hint: 'GDELT · 每 15 分鐘', def: true, apply: (on) => conflict.set('hotspots', on) },
  { g: 'conflict', id: 'heat', name: '衝突熱力圖', hint: '報導密度', def: false, apply: (on) => conflict.set('heat', on) },
  { g: 'conflict', id: 'countries', name: '各國衝突強度', hint: '依國家著色', def: false, apply: (on) => conflict.set('countries', on) },
  { g: 'conflict', id: 'protest', name: '抗議示威', hint: '示威、罷工、騷亂', def: false, apply: (on) => conflict.set('protest', on) },
  { g: 'conflict', id: 'posture', name: '軍事動態', hint: '動員、戒備、展示武力', def: false, apply: (on) => conflict.set('posture', on) },

  { g: 'events', id: 'wiki', name: '維基百科時事', hint: '人工編選的每日大事', def: true, apply: (on) => events.set('wiki', on) },
  { g: 'events', id: 'news', name: '國際新聞頭條', hint: '12 個中英文來源 · 每 4 分鐘', def: true, apply: (on) => events.set('news', on) },

  { g: 'hazards', id: 'quakes', name: '地震', hint: 'USGS · 每 2 分鐘', def: true, apply: (on) => events.set('quakes', on) },
  { g: 'hazards', id: 'gdacs', name: '災害警報', hint: 'GDACS · 洪水、氣旋、火山、野火', def: true, apply: (on) => events.set('gdacs', on) },
  { g: 'hazards', id: 'eonet', name: '風暴與火山追蹤', hint: 'NASA EONET', def: true, apply: (on) => events.set('eonet', on) },
];

const SEGMENTS = {
  conflict: [
    { id: 'hours', label: '時間範圍', options: [[6, '6 小時'], [24, '24 小時'], [72, '3 天']], get: () => hours, set: (v) => { hours = v; setPref('hours', v); refreshConflict(); } },
    { id: 'minN', label: '至少幾篇報導', options: [[1, '1'], [2, '2'], [5, '5'], [10, '10']], get: () => getPref('minN', 2), set: (v) => { setPref('minN', v); conflict.setMinN(v); updateStats(); } },
  ],
  hazards: [
    { id: 'minMag', label: '地震規模下限', options: [[2.5, 'M2.5'], [4.5, 'M4.5'], [6, 'M6']], get: () => getPref('minMag', 4.5), set: (v) => { setPref('minMag', v); events.setMinMag(v); } },
  ],
  weather: [
    { id: 'lang', label: '地名語言', options: [['zh', '中文'], ['en', 'English']], get: () => lang, set: (v) => { lang = v; setPref('lang', v); applyLang(); } },
  ],
};

const isOn = (id) => getPref('ly:' + id, LAYERS.find((l) => l.id === id).def);

function vis(layerId, on) {
  if (map.getLayer(layerId)) map.setLayoutProperty(layerId, 'visibility', on ? 'visible' : 'none');
}

function buildLayerPanel() {
  const root = $('#layer-groups');
  root.innerHTML = GROUPS.map((g) => {
    const rows = LAYERS.filter((l) => l.g === g.id).map((l) => `
      <div class="layer" data-layer="${l.id}">
        <label class="layer-row" for="ly-${l.id}">
          <input type="checkbox" id="ly-${l.id}" ${isOn(l.id) ? 'checked' : ''}>
          <span class="switch" aria-hidden="true"></span>
          <span class="layer-name">${l.name}<small>${l.hint}</small></span>
        </label>
        ${l.opacity ? `<input class="opacity" type="range" id="op-${l.id}" min="0.15" max="1" step="0.05" value="${getPref('op:' + l.id, wx.opacity[l.opacity])}" aria-label="${l.name} 不透明度" title="不透明度">` : ''}
      </div>`).join('');
    const segs = (SEGMENTS[g.id] || []).map((s) => `
      <div class="seg" role="group" aria-label="${s.label}">
        <span class="seg-label">${s.label}</span>
        <div class="seg-buttons" data-seg="${s.id}">
          ${s.options.map(([v, label]) => `<button type="button" data-value="${v}" aria-pressed="${String(s.get()) === String(v)}">${label}</button>`).join('')}
        </div>
      </div>`).join('');
    return `<section class="group" style="--g:${g.color}"><h3>${g.title}</h3>${rows}${segs}${g.id === 'weather' ? '<div id="extremes" class="extremes"></div>' : ''}</section>`;
  }).join('');

  root.addEventListener('change', (e) => {
    const cb = e.target.closest('input[type=checkbox]');
    if (!cb) return;
    const l = LAYERS.find((x) => 'ly-' + x.id === cb.id);
    setPref('ly:' + l.id, cb.checked);
    l.apply(cb.checked);
    syncLayerUi();
  });
  root.addEventListener('input', (e) => {
    const r = e.target.closest('input[type=range]');
    if (!r) return;
    const l = LAYERS.find((x) => 'op-' + x.id === r.id);
    setPref('op:' + l.id, +r.value);
    wx.setOpacity(l.opacity, +r.value);
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('.seg-buttons button');
    if (!b) return;
    const segId = b.parentElement.dataset.seg;
    const seg = Object.values(SEGMENTS).flat().find((s) => s.id === segId);
    const raw = b.dataset.value;
    const opt = seg.options.find(([v]) => String(v) === raw);
    for (const x of b.parentElement.children) x.setAttribute('aria-pressed', String(x === b));
    seg.set(opt[0]);
  });
}

function syncLayerUi() {
  for (const l of LAYERS) {
    const row = $(`.layer[data-layer="${l.id}"]`);
    if (row) row.classList.toggle('on', isOn(l.id));
  }
  $('#radar-bar').hidden = !isOn('radar') || !wx.radar.frames.length;
  renderLegend();
}

function applyLang() {
  const field = nameField(lang);
  for (const id of LABEL_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'text-field', field);
  wx.setCities(null, lang);
  conflict.setLang(lang);
  updateStats();
  if (lastWeather) renderExtremes(lastWeather.extremes);
}

// ── Legend ──────────────────────────────────────────────────────────────────
function renderLegend() {
  const parts = [];
  if (isOn('radar') || isOn('imerg')) {
    parts.push(`<div class="lg"><span class="lg-title">降水強度</span><div class="lg-bar" style="background:linear-gradient(90deg,#8fe0ef,#1f8fd0,#0b5aa8,#ffe94a,#ff9a1f,#f0431f,#b30f1f,#ff9cf2)"></div><div class="lg-ticks"><span>弱</span><span>中</span><span>強</span><span>冰雹</span></div></div>`);
  }
  if (isOn('temp')) {
    const lo = TEMP_STOPS[0][0];
    const hi = TEMP_STOPS[TEMP_STOPS.length - 1][0];
    const stops = TEMP_STOPS.map(([t, c]) => `rgb(${c.join(',')}) ${(((t - lo) / (hi - lo)) * 100).toFixed(1)}%`).join(',');
    parts.push(`<div class="lg"><span class="lg-title">氣溫 °C</span><div class="lg-bar" style="background:linear-gradient(90deg,${stops})"></div><div class="lg-ticks"><span>−40</span><span>−20</span><span>0</span><span>20</span><span>40</span></div></div>`);
  }
  if (isOn('wind')) {
    parts.push(`<div class="lg"><span class="lg-title">風速 m/s</span><div class="lg-bar" style="background:linear-gradient(90deg,#78b2ff 0 20%,#a5d4ff 20% 40%,#e8f3ff 40% 62%,#ffd678 62% 82%,#ff805a 82%)"></div><div class="lg-ticks"><span>0</span><span>4</span><span>9</span><span>15</span><span>22+</span></div></div>`);
  }
  if (isOn('hotspots') || isOn('protest') || isOn('posture')) {
    const keys = [];
    if (isOn('hotspots')) keys.push('<i style="background:#ff5148"></i>武裝衝突', '<i style="background:#ff8a3d"></i>襲擊', '<i style="background:#ff3d9a"></i>大規模暴力');
    if (isOn('protest')) keys.push('<i style="background:#ffb23f"></i>抗議');
    if (isOn('posture')) keys.push('<i class="ring" style="border-color:#f08bd0"></i>軍事動態');
    parts.push(`<div class="lg"><span class="lg-title">衝突（圓越大，報導越多）</span><div class="lg-keys">${keys.map((k) => `<span>${k}</span>`).join('')}</div></div>`);
  }
  if (isOn('wiki') || isOn('news') || isOn('quakes')) {
    const keys = [];
    if (isOn('wiki') || isOn('news')) keys.push('<i style="background:#35d6b4"></i>事件', '<i style="background:#ff5148"></i>衝突相關');
    if (isOn('quakes')) keys.push('<i style="background:#b693ff"></i>地震');
    parts.push(`<div class="lg"><span class="lg-title">事件與災害</span><div class="lg-keys">${keys.map((k) => `<span>${k}</span>`).join('')}</div></div>`);
  }
  const open = getPref('legendOpen', !window.matchMedia('(max-width: 860px)').matches);
  $('#legend').innerHTML = parts.length ? `<button type="button" id="legend-toggle" aria-expanded="${open}">圖例 ${open ? '▾' : '▸'}</button>` + (open ? parts.join('') : '') : '';
}

// ── Radar bar ───────────────────────────────────────────────────────────────
function renderRadarBar() {
  const r = wx.radar;
  const bar = $('#radar-bar');
  bar.hidden = !isOn('radar') || !r.frames.length;
  if (bar.hidden) return;
  const slider = $('#radar-slider');
  slider.max = String(r.frames.length - 1);
  slider.value = String(Math.max(0, r.index));
  const f = r.frames[Math.max(0, r.index)];
  const t = f.time * 1000;
  $('#radar-time').textContent = r.loading ? '載入過去 2 小時的影格…' : `${fmtClock(t)} · ${r.index === r.frames.length - 1 ? '最新，' : ''}${timeAgo(t)}`;
  const btn = $('#radar-play');
  btn.setAttribute('aria-pressed', String(r.playing));
  btn.textContent = r.playing ? '暫停' : '播放';
  btn.title = r.playing ? '暫停雷達動畫' : '播放過去兩小時的雷達動畫';
}

// ── Stats, status, clock ────────────────────────────────────────────────────
function updateStats() {
  const now = Date.now();
  const c = conflict.data;
  if (c) {
    $('#st-conflict').textContent = conflict.visibleCount().toLocaleString();
    $('#st-conflict-sub').textContent = `近 ${c.hours >= 48 ? c.hours / 24 + ' 天' : c.hours + ' 小時'}`;
    const top = c.conflict[0];
    $('#st-top').textContent = top ? (lang !== 'en' && top.zh) || String(top.place).split(',')[0] : '—';
    $('#st-top-sub').textContent = top ? `${top.n} 篇報導` : '';
    $('#st-top').parentElement.onclick = top ? () => { map.flyTo({ center: [top.lon, top.lat], zoom: Math.max(map.getZoom(), 5), offset: [0, 110] }); openPopup([top.lon, top.lat], [{ label: '衝突 ' + top.n, color: '#ff5148', html: () => conflict.popupHtml('conflict', 0) }, weatherView({ lng: top.lon, lat: top.lat }, '')]); } : null;
  }
  if (lastEvents) {
    const q = lastEvents.quakes.filter((x) => x.mag >= 5 && now - x.time < 86400000);
    const biggest = q.slice().sort((a, b) => b.mag - a.mag)[0];
    $('#st-quake').textContent = String(q.length);
    $('#st-quake-sub').textContent = biggest ? `最大 M${biggest.mag.toFixed(1)}` : '近 24 小時';
    const alerts = lastEvents.gdacs.filter((x) => x.sev >= 2).length;
    const storms = lastEvents.tracks.length;
    $('#st-alert').textContent = String(alerts);
    $('#st-alert-sub').textContent = storms ? `追蹤中氣旋 ${storms}` : '橙色與紅色';
  }
}

function renderExtremes(x) {
  const el = $('#extremes');
  if (!el) return;
  if (!x) { el.innerHTML = ''; return; }
  const nm = (c) => esc(lang === 'en' ? c.name : c.zh || c.name);
  const go = (c) => `data-lon="${c.lon}" data-lat="${c.lat}"`;
  el.innerHTML = `
    <div class="ex-title">此刻各大城市</div>
    <button type="button" ${go(x.hot[0])}><span>最熱</span><b>${nm(x.hot[0])}</b><em style="color:#ff9a5a">${Math.round(x.hot[0].temp)}°</em></button>
    <button type="button" ${go(x.cold[0])}><span>最冷</span><b>${nm(x.cold[0])}</b><em style="color:#8fc2ff">${Math.round(x.cold[0].temp)}°</em></button>
    <button type="button" ${go(x.windy[0])}><span>風最強</span><b>${nm(x.windy[0])}</b><em>${Math.round(x.windy[0].wind)} m/s</em></button>`;
}

let statusData = null;
function renderStatus() {
  const led = $('#status-btn .led');
  const text = $('#status-text');
  if (!serverOk) {
    led.dataset.state = 'bad';
    text.textContent = STATIC ? '無法取得資料' : '本機伺服器離線';
  } else if (STATIC && statusData && Date.now() - statusData.time > 50 * 60000) {
    // The scheduled job normally runs every 10 to 20 minutes.
    led.dataset.state = 'warn';
    text.textContent = `資料停在${timeAgo(statusData.time)}`;
  } else if (statusData) {
    const bad = statusData.sources.filter((s) => s.ok === false);
    const pending = statusData.sources.filter((s) => s.ok === null);
    led.dataset.state = bad.length ? 'warn' : pending.length ? 'wait' : 'ok';
    text.textContent = bad.length ? `${bad.length} 個來源異常` : pending.length ? '資料載入中' : STATIC ? `${timeAgo(statusData.time)}更新` : '即時更新中';
  }
  const pop = $('#status-pop');
  if (pop.hidden) return;
  const rows = (statusData ? statusData.sources : []).map((s) => {
    const state = s.ok === false ? 'bad' : s.ok === null ? 'wait' : 'ok';
    const detail = s.ok === false ? `錯誤：${esc(s.error)}` : esc(s.note || '');
    const when = s.lastOk ? `${timeAgo(s.lastOk)}更新` : s.running ? '首次載入中…' : '尚未取得';
    return `<li><span class="led" data-state="${state}"></span><div><b>${esc(s.label)}</b><span>${when}${detail ? ' · ' + detail : ''}</span></div></li>`;
  }).join('');
  const client = [
    ['RainViewer 雷達', wx.radar.frames.length ? `最新影格 ${timeAgo(wx.radar.frames[wx.radar.frames.length - 1].time * 1000)}` : '尚未取得', wx.radar.frames.length ? 'ok' : 'wait'],
    ['NASA GIBS 衛星影像', '由瀏覽器直接載入圖磚，每 10 分鐘換新', 'ok'],
    ['OpenFreeMap 底圖', 'OpenStreetMap 資料', 'ok'],
  ].map(([label, note, state]) => `<li><span class="led" data-state="${state}"></span><div><b>${label}</b><span>${note}</span></div></li>`).join('');
  pop.innerHTML = `<h3>資料來源狀態</h3><ul>${rows}${client}</ul><p>${STATIC ? '線上版：新聞、衝突、災害與風場資料由排程每 10–20 分鐘更新一次；雷達、衛星與點選天氣由瀏覽器即時載入。' : serverOk ? '' : '找不到本機伺服器。請確認 start.bat 的視窗仍開著，或重新執行它。'}</p>`;
}

function tickClock() {
  const now = Date.now();
  $('#clock-utc').textContent = fmtUtc(now);
  const d = new Date(now);
  $('#clock-local').textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

let toastTimer = 0;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4200);
}

// ── Polling ─────────────────────────────────────────────────────────────────
async function guarded(fn) {
  try {
    await fn();
  } catch (e) {
    console.warn(e);
  }
  renderStatus();
}
/** Fetch from our own server; only a failed request (not a rendering error) counts as "offline". */
async function api(url, timeout) {
  try {
    const j = await getJson(dataUrl(url), timeout);
    serverOk = true;
    return j;
  } catch (e) {
    serverOk = false;
    throw e;
  }
}

const refreshEvents = () => guarded(async () => {
  const raw = await api('/api/events');
  lastEvents = raw;
  events.setData(raw);
  const fresh = feed.setData(raw);
  updateStats();
  if (fresh > 0) toast(`新增 ${fresh} 則動態`);
});

const refreshConflict = () => guarded(async () => {
  const data = await api(`/api/conflict?hours=${hours}`);
  conflict.setData(data);
  updateStats();
});

const refreshWeather = () => guarded(async () => {
  const w = await api('/api/weather');
  lastWeather = w;
  if (w.grid) {
    wind.setData(w.grid);
    wx.setTempData(w.grid);
  }
  wx.setCities(w.cities || [], lang);
  renderExtremes(w.extremes);
});

let lastStamp = null;
const refreshStatus = () => guarded(async () => {
  statusData = await api('/api/status', 8000);
  // When a source has just delivered (for example right after start-up), show it now instead of at the next poll.
  const stamp = {};
  for (const s of statusData.sources || []) stamp[s.id] = s.lastOk || 0;
  if (lastStamp) {
    const moved = (ids) => ids.some((id) => (stamp[id] || 0) > (lastStamp[id] || 0));
    if (!lastEvents || moved(['news', 'wiki', 'quakes', 'gdacs', 'eonet'])) refreshEvents();
    if (moved(['gdelt'])) refreshConflict();
  }
  lastStamp = stamp;
  // Until the first weather download finishes, look again soon.
  if (lastWeather && (!lastWeather.grid || !(lastWeather.cities || []).length)) refreshWeather();
});

async function refreshRadar() {
  try {
    await wx.loadRadar();
  } catch (e) {
    console.warn('radar', e);
  }
  renderRadarBar();
}

// ── Clicks and popups ───────────────────────────────────────────────────────
// Several things can sit on the same spot (a news cluster on top of a conflict
// hotspot, say). The popup then gets one tab per thing, plus the local weather.
let views = [];
let viewToken = 0;

function switchHtml(active) {
  if (views.length < 2) return '';
  return `<div class="pop-switch" role="group" aria-label="此處的資料">${views.map((v, i) => `<button type="button" data-view="${i}" aria-pressed="${i === active}" style="--c:${v.color}">${esc(v.label)}</button>`).join('')}</div>`;
}

async function showView(i) {
  const token = ++viewToken;
  const v = views[i];
  if (!v) return;
  const frame = (body) => switchHtml(i) + body;
  if (v.loading) popup.setHTML(frame(v.loading));
  try {
    const html = await v.html();
    if (token === viewToken && popup.isOpen()) popup.setHTML(frame(html || '<div class="pop"><div class="pop-body">沒有可顯示的內容。</div></div>'));
  } catch {
    if (token === viewToken && popup.isOpen()) popup.setHTML(frame(v.error || '<div class="pop"><div class="pop-body">暫時無法載入，請稍後再試。</div></div>'));
  }
}

function weatherView(lngLat, name) {
  const head = '<div class="pop"><div class="pop-kicker" style="--c:#5ab8ff">此處天氣</div><div class="pop-body">';
  return {
    label: '天氣', color: '#5ab8ff',
    loading: head + '查詢中…</div></div>',
    error: head + '暫時查不到這個位置的天氣，請稍後再點一次。</div></div>',
    html: () => pointWeatherHtml(lngLat.lat, lngLat.lng, name),
  };
}

function openPopup(lngLat, list) {
  views = list;
  popup.setLngLat(lngLat).setHTML('').addTo(map);
  showView(0);
}

function onMapClick(e) {
  const layers = [...events.interactiveLayers, ...conflict.interactiveLayers, 'cities'].filter((id) => map.getLayer(id));
  const box = [[e.point.x - 5, e.point.y - 5], [e.point.x + 5, e.point.y + 5]];
  const feats = map.queryRenderedFeatures(box, { layers });
  const list = [];
  const seen = new Set();
  let at = null;
  let atCity = false;
  let cityName = '';
  for (const f of feats) {
    const p = f.properties;
    const key = f.layer.id === 'events-cluster' ? 'cluster' + p.cluster_id : f.layer.id === 'cities' ? 'city' : `${p.layer}:${p.id ?? p.idx}`;
    if (seen.has(key) || list.length >= 4) continue;
    seen.add(key);
    if (!at && f.geometry.type === 'Point') { at = f.geometry.coordinates.slice(); atCity = f.layer.id === 'cities'; }
    if (f.layer.id === 'events-cluster') {
      list.push({
        label: `事件 ${p.point_count}`, color: '#35d6b4',
        html: async () => {
          const leaves = await map.getSource('events').getClusterLeaves(p.cluster_id, Math.min(p.point_count, 1000), 0);
          const ids = leaves.map((l) => l.properties.id);
          return ids.length === 1 ? events.itemHtml(events.byId.get(ids[0])) : events.clusterHtml(ids, p.point_count);
        },
      });
    } else if (f.layer.id === 'cities') {
      cityName = lang === 'en' ? p.name : p.zh || p.name;
    } else if (p.layer === 'event' || p.layer === 'hazard') {
      const it = events.byId.get(p.id);
      if (!it) continue;
      const hz = p.layer === 'hazard';
      list.push({ label: hz ? (it.kind === 'quake' ? `地震 M${it.mag.toFixed(1)}` : '災害') : '事件', color: hz ? '#b693ff' : '#35d6b4', html: () => events.itemHtml(it) });
    } else {
      const h = conflict.data && conflict.data[p.layer] && conflict.data[p.layer][p.idx];
      if (!h) continue;
      const names = { conflict: ['衝突', '#ff5148'], protest: ['抗議', '#ffb23f'], posture: ['軍事動態', '#f08bd0'] }[p.layer];
      list.push({ label: `${names[0]} ${h.n}`, color: names[1], html: () => conflict.popupHtml(p.layer, p.idx) });
    }
  }
  if (!at) at = [e.lngLat.lng, e.lngLat.lat];
  // Keep the popup on the copy of the world that was clicked.
  while (at[0] - e.lngLat.lng > 180) at[0] -= 360;
  while (at[0] - e.lngLat.lng < -180) at[0] += 360;
  const here = { lng: at[0], lat: at[1] };
  const anchored = list.length > 0 || atCity; // the popup belongs to a marker rather than to the bare click point
  list.push(weatherView(anchored ? here : e.lngLat, atCity ? cityName : ''));
  openPopup(anchored ? here : e.lngLat, list);
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('.pop-switch button');
  if (b) showView(+b.dataset.view);
});

// ── Start ───────────────────────────────────────────────────────────────────
map.on('load', () => {
  // Invisible placeholders that fix the stacking order of everything added later.
  for (const id of ['sat-anchor', 'wx-anchor', 'wx-anchor-top']) {
    map.addLayer({ id, type: 'background', layout: { visibility: 'none' }, paint: { 'background-opacity': 0 } }, RASTER_ANCHOR);
  }
  addIcons(map);
  wind = new WindLayer(map);
  wx.initTerminator();
  wx.initCities(); // below the conflict and event layers, so their labels win any collision
  conflict.init();
  events.init();
  wx.onRadarChange = renderRadarBar;

  // Restore saved choices.
  for (const l of LAYERS) if (l.opacity) wx.opacity[l.opacity] = getPref('op:' + l.id, wx.opacity[l.opacity]);
  conflict.minN = getPref('minN', 2);
  conflict.lang = lang;
  events.minMag = getPref('minMag', 4.5);
  events.cats = feed.cats();
  for (const l of LAYERS) l.apply(isOn(l.id));
  syncLayerUi();

  for (const id of [...events.interactiveLayers, ...conflict.interactiveLayers, 'cities']) {
    map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
  }
  map.on('click', onMapClick);
  // Moving the map while the radar loops would refetch every frame and trip RainViewer's rate limit.
  const pauseRadar = (e) => { if (wx.radar.playing && !e.panelResize) { wx.play(false); toast('移動地圖時已暫停雷達動畫'); } };
  map.on('movestart', pauseRadar);

  refreshStatus();
  refreshEvents();
  refreshConflict();
  refreshWeather();
  refreshRadar();
  setInterval(refreshStatus, STATIC ? 60000 : 15000);
  setInterval(refreshEvents, STATIC ? 10 * 60000 : 60000);
  setInterval(refreshConflict, STATIC ? 10 * 60000 : 120000);
  setInterval(refreshWeather, 5 * 60000);
  setInterval(refreshRadar, 3 * 60000);
  setInterval(() => wx.refreshGibs(), 10 * 60000);
  setInterval(() => wx.refreshGibs('viirs'), 60 * 60000);
  setInterval(() => { feed.render(); renderRadarBar(); }, 60000);
});

map.on('error', (e) => {
  // Missing satellite tiles outside a satellite's view are expected; stay quiet about them.
  const msg = (e && e.error && e.error.message) || '';
  if (!/gibs\.earthdata|rainviewer/.test(msg)) console.warn('map', msg);
});

window.__gw = { map, wx, conflict, events, feed }; // handy in the browser console

buildLayerPanel();
tickClock();
setInterval(tickClock, 1000);
try {
  $('#clock-tz').textContent = Intl.DateTimeFormat().resolvedOptions().timeZone.split('/').pop().replace(/_/g, ' ');
} catch {
  $('#clock-tz').textContent = '本地';
}

$('#legend').addEventListener('click', (e) => {
  if (!e.target.closest('#legend-toggle')) return;
  setPref('legendOpen', !getPref('legendOpen', !window.matchMedia('(max-width: 860px)').matches));
  renderLegend();
});
const REGIONS = { world: [[-128, -52], [158, 70]], easia: [[95, 5], [150, 50]], mideast: [[24, 10], [64, 43]], europe: [[-12, 34], [45, 62]], namerica: [[-128, 8], [-58, 56]], samerica: [[-84, -56], [-32, 14]], africa: [[-20, -36], [53, 38]] };
$('#regions').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-region]');
  if (!b) return;
  const narrow = window.matchMedia('(max-width: 860px)').matches;
  const pad = { top: 90, bottom: 60, left: !narrow && document.body.classList.contains('show-layers') ? 320 : 20, right: !narrow && document.body.classList.contains('show-feed') ? 400 : 20 };
  map.fitBounds(REGIONS[b.dataset.region], { padding: pad, duration: 900 });
});
// ── Place search (Open-Meteo geocoding) ─────────────────────────────────────
let placeTimer = 0;
let placeToken = 0;
let placeHits = [];
function goPlace(h) {
  if (!h) return;
  $('#place-results').hidden = true;
  $('#place-search').value = h.name;
  map.flyTo({ center: [h.longitude, h.latitude], zoom: Math.max(map.getZoom(), h.zoom || 6), speed: 1.6, offset: [0, 130] });
  openPopup([h.longitude, h.latitude], [weatherView({ lng: h.longitude, lat: h.latitude }, h.name)]);
}
async function searchPlace(q) {
  const token = ++placeToken;
  const box = $('#place-results');
  if (!q) { box.hidden = true; placeHits = []; return; }
  let hits = [];
  // Our own gazetteer first (good Traditional Chinese coverage), then the public geocoder for everything else.
  try {
    const j = STATIC ? { results: await searchPlaces(q) } : await getJson('/api/place?q=' + encodeURIComponent(q), 8000);
    hits = (j.results || []).map((h) => ({ name: lang === 'en' ? h.en : h.name, sub: h.sub, latitude: h.lat, longitude: h.lon, zoom: h.zoom }));
  } catch { /* the public geocoder may still answer */ }
  if (hits.length < 6 && q.length >= 2) {
    try {
      const j = await getJson('https://geocoding-api.open-meteo.com/v1/search?count=6&format=json&language=' + (lang === 'en' ? 'en' : 'zh') + '&name=' + encodeURIComponent(q), 10000);
      for (const h of j.results || []) {
        if (hits.length >= 6) break;
        if (hits.some((o) => Math.abs(o.latitude - h.latitude) < 0.3 && Math.abs(o.longitude - h.longitude) < 0.3)) continue;
        hits.push({ name: h.name, sub: [h.admin1, h.country].filter(Boolean).join('，'), latitude: h.latitude, longitude: h.longitude, zoom: 7 });
      }
    } catch { /* offline or rate-limited: local results are enough */ }
  }
  if (token !== placeToken) return;
  placeHits = hits;
  box.innerHTML = hits.length
    ? hits.map((h, i) => '<li><button type="button" data-i="' + i + '">' + esc(h.name) + '<small>' + esc(h.sub || '') + '</small></button></li>').join('')
    : '<li class="none">找不到這個地點，換個寫法試試</li>';
  box.hidden = false;
}
$('#place-search').addEventListener('input', (e) => {
  clearTimeout(placeTimer);
  const q = e.target.value.trim();
  placeTimer = setTimeout(() => searchPlace(q), 350);
});
$('#place-search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    clearTimeout(placeTimer);
    searchPlace(e.target.value.trim()).then(() => goPlace(placeHits[0]));
  }
  if (e.key === 'Escape') $('#place-results').hidden = true;
});
$('#place-results').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-i]');
  if (b) goPlace(placeHits[+b.dataset.i]);
});
document.addEventListener('click', (e) => { if (!e.target.closest('.place')) $('#place-results').hidden = true; });

$('#radar-play').addEventListener('click', () => wx.play(!wx.radar.playing));
$('#radar-slider').addEventListener('input', (e) => { wx.play(false); wx.showFrame(+e.target.value); });
$('#status-btn').addEventListener('click', () => { const p = $('#status-pop'); p.hidden = !p.hidden; $('#status-btn').setAttribute('aria-expanded', String(!p.hidden)); renderStatus(); });
document.addEventListener('click', (e) => { if (!e.target.closest('#status-pop, #status-btn')) { $('#status-pop').hidden = true; $('#status-btn').setAttribute('aria-expanded', 'false'); } });
$('#layer-groups').addEventListener('click', (e) => {
  const b = e.target.closest('#extremes button');
  if (b) map.flyTo({ center: [+b.dataset.lon, +b.dataset.lat], zoom: Math.max(map.getZoom(), 4.5) });
});
for (const [btn, cls] of [['#toggle-layers', 'show-layers'], ['#toggle-feed', 'show-feed']]) {
  $(btn).addEventListener('click', () => {
    const on = document.body.classList.toggle(cls);
    $(btn).setAttribute('aria-pressed', String(on));
    if (window.matchMedia('(max-width: 860px)').matches) {
      // On a phone the panels are bottom sheets: only one at a time.
      const other = cls === 'show-feed' ? ['#toggle-layers', 'show-layers'] : ['#toggle-feed', 'show-feed'];
      if (on) { document.body.classList.remove(other[1]); $(other[0]).setAttribute('aria-pressed', 'false'); }
    } else {
      setPref(cls, on);
    }
    setTimeout(() => map.resize({ panelResize: true }), 260);
  });
}
const wide = !window.matchMedia('(max-width: 860px)').matches;
for (const [btn, cls] of [['#toggle-layers', 'show-layers'], ['#toggle-feed', 'show-feed']]) {
  const on = wide ? getPref(cls, true) : false;
  document.body.classList.toggle(cls, on);
  $(btn).setAttribute('aria-pressed', String(on));
}
// First visit: fit the inhabited world into the space between the panels.
if (!getPref('view', null)) {
  const pad = { top: 90, bottom: 60, left: document.body.classList.contains('show-layers') ? 320 : 20, right: document.body.classList.contains('show-feed') ? 400 : 20 };
  if (window.innerWidth - pad.left - pad.right > 300) map.fitBounds([[-128, -52], [158, 70]], { padding: pad, animate: false });
}

document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('item')) {
    e.preventDefault();
    e.target.click();
  }
});
