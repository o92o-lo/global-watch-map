// Small shared helpers for the page.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Escape text for safe insertion into HTML. */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Only http(s) links are rendered as links. */
export function safeHref(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : '';
}

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export function timeAgo(ms, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return '剛剛';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} 分鐘前`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} 小時前`;
  return `${Math.round(h / 24)} 天前`;
}

const pad = (n) => String(n).padStart(2, '0');

export function fmtLocal(ms) {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtClock(ms) {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtUtc(ms) {
  const d = new Date(ms);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export function fmtCoord(lat, lon) {
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
}

export function wrapLon(lon) {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/** Preferences kept in this browser only. */
const KEY = 'gwm:prefs:v1';
let prefs = {};
try {
  prefs = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
} catch {
  prefs = {};
}
export function getPref(name, fallback) {
  return name in prefs ? prefs[name] : fallback;
}
export function setPref(name, value) {
  prefs[name] = value;
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* storage may be unavailable; the page works without it */
  }
}

export async function getJson(url, timeout = 20000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout), cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export const CAT = {
  conflict: { label: '衝突', color: '#ff5148' },
  disaster: { label: '災害', color: '#b693ff' },
  politics: { label: '政治', color: '#35d6b4' },
  intl: { label: '外交', color: '#35d6b4' },
  economy: { label: '經濟', color: '#e8c45a' },
  crime: { label: '司法', color: '#8fb4d9' },
  health: { label: '衛生', color: '#7ddc7a' },
  science: { label: '科技', color: '#6fb6ff' },
  culture: { label: '文化', color: '#d9a3e8' },
  sports: { label: '體育', color: '#9fb0c8' },
  other: { label: '其他', color: '#9fb0c8' },
};

export const HAZARD = {
  quake: { label: '地震', color: '#b693ff' },
  quakeAlert: { label: '地震警報', color: '#b693ff' },
  cyclone: { label: '氣旋/風暴', color: '#5ab8ff' },
  flood: { label: '洪水', color: '#4f9dff' },
  volcano: { label: '火山', color: '#ff7a45' },
  wildfire: { label: '野火', color: '#ff9a3d' },
  drought: { label: '乾旱', color: '#d8a65a' },
  tsunami: { label: '海嘯', color: '#4f9dff' },
  landslide: { label: '山崩', color: '#b08968' },
  dust: { label: '沙塵', color: '#c9ae7f' },
  snow: { label: '暴雪', color: '#cfe8ff' },
  temp: { label: '極端氣溫', color: '#ff7a45' },
  manmade: { label: '人為事件', color: '#9fb0c8' },
  water: { label: '水色異常', color: '#4fd1c5' },
};

/** WMO weather code → [label, icon id]. */
export function wmo(code, isDay = 1) {
  const sun = isDay ? 'wx-sun' : 'wx-moon';
  const part = isDay ? 'wx-partly' : 'wx-partly-night';
  if (code === 0) return ['晴', sun];
  if (code === 1) return ['大致晴朗', sun];
  if (code === 2) return ['多雲時晴', part];
  if (code === 3) return ['陰', 'wx-cloud'];
  if (code === 45 || code === 48) return ['霧', 'wx-fog'];
  if (code >= 51 && code <= 57) return ['毛毛雨', 'wx-rain'];
  if (code >= 61 && code <= 67) return [code >= 65 ? '大雨' : '雨', 'wx-rain'];
  if (code >= 71 && code <= 77) return [code >= 75 ? '大雪' : '雪', 'wx-snow'];
  if (code >= 80 && code <= 82) return [code === 82 ? '強陣雨' : '陣雨', 'wx-rain'];
  if (code === 85 || code === 86) return ['陣雪', 'wx-snow'];
  if (code >= 95) return ['雷雨', 'wx-storm'];
  return ['—', 'wx-cloud'];
}

const DIRS = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
export function windDir(deg) {
  return DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

/** Temperature colour ramp (°C), shared by the raster layer, labels and legend. */
export const TEMP_STOPS = [
  [-40, [150, 110, 220]],
  [-25, [90, 110, 235]],
  [-10, [70, 170, 245]],
  [0, [120, 215, 235]],
  [8, [120, 210, 150]],
  [16, [215, 225, 110]],
  [24, [250, 190, 80]],
  [32, [245, 115, 60]],
  [40, [215, 50, 60]],
  [48, [150, 20, 70]],
];
export function tempColor(t) {
  const s = TEMP_STOPS;
  if (t <= s[0][0]) return s[0][1];
  for (let i = 1; i < s.length; i++) {
    if (t <= s[i][0]) {
      const f = (t - s[i - 1][0]) / (s[i][0] - s[i - 1][0]);
      const a = s[i - 1][1];
      const b = s[i][1];
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    }
  }
  return s[s.length - 1][1];
}
