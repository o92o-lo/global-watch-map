'use strict';
// Global wind + temperature field and city weather from Open-Meteo.
// One download covers the next several hours (hourly values), so the map can
// keep advancing hour by hour without spending more API calls.

const { fetchJson, sleep, log } = require('../util');
const store = require('../store');
const geo = require('../geo');

const GRID = { lat0: -82.5, lon0: -180, d: 7.5, nx: 48, ny: 23 };
const HOURS = 9;
const REFRESH_MS = 6 * 3600 * 1000;
const CHUNK = 92;
const GAP_MS = 11000; // keeps us far below Open-Meteo's per-minute limit
const API = 'https://api.open-meteo.com/v1/forecast';

let grid = null; // { fetched, times[], temp[h][i], u[h][i], v[h][i] }
let cities = null; // { fetched, times[], list:[{name, zh, lat, lon, iso2, temp[], code[], wind[], day[]}] }
let loaded = false;

function init() {
  if (loaded) return;
  loaded = true;
  grid = store.load('weather-grid', null);
  cities = store.load('weather-cities', null);
}

async function fetchPoints(points, hourly) {
  const out = [];
  for (let i = 0; i < points.length; i += CHUNK) {
    const chunk = points.slice(i, i + CHUNK);
    const url = `${API}?latitude=${chunk.map((p) => p.lat).join(',')}&longitude=${chunk.map((p) => p.lon).join(',')}` +
      `&hourly=${hourly}&forecast_hours=${HOURS}&wind_speed_unit=ms&timezone=GMT`;
    const json = await fetchJson(url, { timeout: 40000, retries: 1 });
    const arr = Array.isArray(json) ? json : [json];
    if (arr.length !== chunk.length) throw new Error('unexpected Open-Meteo response size');
    out.push(...arr);
    if (i + CHUNK < points.length) await sleep(GAP_MS);
  }
  return out;
}

async function refreshGrid() {
  const pts = [];
  for (let j = 0; j < GRID.ny; j++) for (let i = 0; i < GRID.nx; i++) pts.push({ lat: GRID.lat0 + j * GRID.d, lon: GRID.lon0 + i * GRID.d });
  const res = await fetchPoints(pts, 'temperature_2m,wind_speed_10m,wind_direction_10m');
  const times = res[0].hourly.time;
  const n = times.length;
  const temp = [];
  const u = [];
  const v = [];
  for (let h = 0; h < n; h++) {
    const th = new Array(pts.length);
    const uh = new Array(pts.length);
    const vh = new Array(pts.length);
    for (let k = 0; k < pts.length; k++) {
      const hr = res[k].hourly;
      const t = hr.temperature_2m[h];
      const ws = hr.wind_speed_10m[h] || 0;
      const wd = ((hr.wind_direction_10m[h] || 0) * Math.PI) / 180;
      th[k] = t === null || t === undefined ? null : Math.round(t * 10) / 10;
      // Meteorological direction is where the wind comes FROM.
      uh[k] = Math.round(-ws * Math.sin(wd) * 100) / 100;
      vh[k] = Math.round(-ws * Math.cos(wd) * 100) / 100;
    }
    temp.push(th);
    u.push(uh);
    v.push(vh);
  }
  grid = { fetched: Date.now(), times, temp, u, v };
  store.save('weather-grid', grid);
}

function pickCities() {
  const all = geo.cities();
  if (!all.length) return [];
  const sorted = all.slice().sort((a, b) => (b.capital ? 1 : 0) * 2e6 + (b.pop || 0) - ((a.capital ? 1 : 0) * 2e6 + (a.pop || 0)));
  const cells = new Set();
  const out = [];
  for (const c of sorted) {
    if (Math.abs(c.lat) > 72) continue;
    const key = `${Math.floor(c.lat / 6)}:${Math.floor(c.lon / 6)}`;
    if (cells.has(key)) continue;
    cells.add(key);
    out.push({ name: c.name, zh: c.zh || '', lat: c.lat, lon: c.lon, iso2: c.iso2 || '', pop: c.pop || 0, capital: !!c.capital });
    if (out.length >= 150) break;
  }
  return out;
}

async function refreshCities() {
  const list = pickCities();
  if (!list.length) return;
  const res = await fetchPoints(list, 'temperature_2m,weather_code,wind_speed_10m,is_day');
  const times = res[0].hourly.time;
  list.forEach((c, k) => {
    const hr = res[k].hourly;
    c.temp = hr.temperature_2m;
    c.code = hr.weather_code;
    c.wind = hr.wind_speed_10m;
    c.day = hr.is_day;
  });
  cities = { fetched: Date.now(), times, list };
  store.save('weather-cities', cities);
}

function hourIndex(times) {
  const now = Date.now();
  let best = 0;
  let bestDiff = Infinity;
  times.forEach((t, i) => {
    const d = Math.abs(Date.parse(t + ':00Z') - now);
    if (d < bestDiff) { bestDiff = d; best = i; }
  });
  return best;
}

async function run() {
  init();
  const now = Date.now();
  const notes = [];
  if (!grid || now - grid.fetched > REFRESH_MS) {
    try {
      await refreshGrid();
      log('weather', 'wind/temperature grid refreshed');
    } catch (e) {
      if (!grid) throw e;
      notes.push(`格點更新失敗（${e.message}），沿用舊資料`);
    }
  }
  if (!cities || now - cities.fetched > REFRESH_MS || !cities.list.length) {
    try {
      await sleep(3000);
      await refreshCities();
    } catch (e) {
      notes.push(`城市天氣更新失敗（${e.message}）`);
    }
  }
  const lastTime = Date.parse(grid.times[grid.times.length - 1] + ':00Z');
  if (now - lastTime > 2 * 3600 * 1000) notes.push('資料已過時，等待下次更新');
  return { count: GRID.nx * GRID.ny + (cities ? cities.list.length : 0), note: notes.join('；') || `模式資料 ${new Date(grid.fetched).toISOString().slice(11, 16)}Z 取得` };
}

/** Snapshot for the current hour. */
function current() {
  init();
  const out = { grid: null, cities: [], extremes: null };
  if (grid) {
    const h = hourIndex(grid.times);
    out.grid = { ...GRID, time: grid.times[h] + ':00Z', fetched: grid.fetched, temp: grid.temp[h], u: grid.u[h], v: grid.v[h] };
  }
  if (cities && cities.list.length) {
    const h = hourIndex(cities.times);
    out.cities = cities.list.map((c) => ({
      name: c.name, zh: c.zh, lat: c.lat, lon: c.lon, capital: c.capital, pop: c.pop,
      temp: c.temp ? c.temp[h] : null, code: c.code ? c.code[h] : null, wind: c.wind ? c.wind[h] : null, day: c.day ? c.day[h] : 1,
    })).filter((c) => c.temp !== null && c.temp !== undefined);
    const byTemp = out.cities.slice().sort((a, b) => b.temp - a.temp);
    const byWind = out.cities.slice().sort((a, b) => (b.wind || 0) - (a.wind || 0));
    out.extremes = { hot: byTemp.slice(0, 3), cold: byTemp.slice(-3).reverse(), windy: byWind.slice(0, 3) };
    out.citiesTime = cities.times[h] + ':00Z';
  }
  return out;
}

module.exports = { id: 'weather', label: 'Open-Meteo 風場/氣溫', intervalMs: 20 * 60 * 1000, run, current };
