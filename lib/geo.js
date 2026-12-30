'use strict';
// Gazetteer-based geotagging: finds the most specific place named in a
// headline (English or Chinese) and returns coordinates for it.

const fs = require('fs');
const path = require('path');
const { log } = require('./util');

const GAZ_FILE = path.join(__dirname, '..', 'data', 'gazetteer.json');

// Regions, seas and organisations that headlines use as places but that are
// neither countries nor cities. [english names], [chinese names], lat, lon, iso2, label, zh label
const EXTRAS = [
  [['Gaza Strip', 'Gaza', 'Gaza City'], ['加薩走廊', '加薩', '迦薩'], 31.42, 34.38, 'PS', 'Gaza', '加薩'],
  [['Rafah'], ['拉法'], 31.29, 34.25, 'PS', 'Rafah, Gaza', '拉法'],
  [['Khan Younis', 'Khan Yunis'], ['汗尤尼斯'], 31.34, 34.3, 'PS', 'Khan Younis, Gaza', '汗尤尼斯'],
  [['West Bank'], ['約旦河西岸', '西岸地區'], 31.95, 35.25, 'PS', 'West Bank', '約旦河西岸'],
  [['Jenin'], ['傑寧'], 32.46, 35.3, 'PS', 'Jenin, West Bank', '傑寧'],
  [['Golan Heights', 'Golan'], ['戈蘭高地'], 33.0, 35.75, 'SY', 'Golan Heights', '戈蘭高地'],
  [['Crimea'], ['克里米亞'], 45.3, 34.4, 'UA', 'Crimea', '克里米亞'],
  [['Donbas', 'Donbass', 'Donetsk'], ['頓巴斯', '頓內茨克', '頓涅茨克'], 48.0, 37.8, 'UA', 'Donetsk region', '頓內茨克'],
  [['Luhansk'], ['盧甘斯克'], 48.57, 39.3, 'UA', 'Luhansk', '盧甘斯克'],
  [['Zaporizhzhia', 'Zaporizhia'], ['札波羅熱', '扎波羅熱'], 47.84, 35.14, 'UA', 'Zaporizhzhia', '札波羅熱'],
  [['Kherson'], ['赫爾松'], 46.64, 32.62, 'UA', 'Kherson', '赫爾松'],
  [['Pokrovsk'], ['波克羅夫斯克'], 48.28, 37.18, 'UA', 'Pokrovsk', '波克羅夫斯克'],
  [['Sumy'], ['蘇梅'], 50.91, 34.8, 'UA', 'Sumy', '蘇梅'],
  [['Kursk'], ['庫斯克'], 51.73, 36.19, 'RU', 'Kursk', '庫斯克'],
  [['Belgorod'], ['別爾哥羅德', '貝爾哥羅德'], 50.6, 36.59, 'RU', 'Belgorod', '別爾哥羅德'],
  [['Kashmir'], ['喀什米爾'], 34.1, 75.3, 'IN', 'Kashmir', '喀什米爾'],
  [['Taiwan Strait'], ['台灣海峽', '臺灣海峽', '台海', '臺海'], 24.5, 119.5, 'TW', 'Taiwan Strait', '台灣海峽'],
  [['South China Sea'], ['南海', '南中國海'], 13.0, 114.0, '', 'South China Sea', '南海'],
  [['East China Sea'], ['東海'], 29.0, 125.0, '', 'East China Sea', '東海'],
  [['Red Sea'], ['紅海'], 20.0, 38.5, '', 'Red Sea', '紅海'],
  [['Black Sea'], ['黑海'], 43.4, 34.0, '', 'Black Sea', '黑海'],
  [['Baltic Sea'], ['波羅的海'], 58.0, 20.0, '', 'Baltic Sea', '波羅的海'],
  [['Strait of Hormuz'], ['荷莫茲海峽', '霍爾木茲海峽'], 26.57, 56.25, '', 'Strait of Hormuz', '荷莫茲海峽'],
  [['Gulf of Aden'], ['亞丁灣'], 12.5, 47.5, '', 'Gulf of Aden', '亞丁灣'],
  [['Suez Canal'], ['蘇伊士運河'], 30.6, 32.33, 'EG', 'Suez Canal', '蘇伊士運河'],
  [['Panama Canal'], ['巴拿馬運河'], 9.1, -79.7, 'PA', 'Panama Canal', '巴拿馬運河'],
  [['Darfur'], ['達佛', '達爾富爾'], 13.5, 24.5, 'SD', 'Darfur', '達佛'],
  [['El Fasher', 'Al Fashir', 'el-Fasher'], ['法希爾'], 13.63, 25.35, 'SD', 'El Fasher, Sudan', '法希爾'],
  [['Tigray'], ['提格雷'], 14.0, 38.8, 'ET', 'Tigray', '提格雷'],
  [['Goma'], ['戈馬'], -1.68, 29.22, 'CD', 'Goma, DR Congo', '戈馬'],
  [['Xinjiang'], ['新疆'], 41.5, 85.0, 'CN', 'Xinjiang', '新疆'],
  [['Tibet'], ['西藏'], 31.2, 88.8, 'CN', 'Tibet', '西藏'],
  [['Nagorno-Karabakh', 'Karabakh'], ['納卡', '納戈爾諾-卡拉巴赫'], 39.8, 46.75, 'AZ', 'Nagorno-Karabakh', '納卡'],
  [['Sinai'], ['西奈'], 29.5, 34.0, 'EG', 'Sinai', '西奈半島'],
  [['Idlib'], ['伊德利卜'], 35.93, 36.63, 'SY', 'Idlib', '伊德利卜'],
  [['Okinawa'], ['沖繩'], 26.33, 127.8, 'JP', 'Okinawa', '沖繩'],
  [['Hokkaido'], ['北海道'], 43.2, 142.8, 'JP', 'Hokkaido', '北海道'],
  [['Siberia'], ['西伯利亞'], 60.0, 100.0, 'RU', 'Siberia', '西伯利亞'],
  [['Hawaii'], ['夏威夷'], 20.8, -156.5, 'US', 'Hawaii', '夏威夷'],
  [['Alaska'], ['阿拉斯加'], 64.0, -150.0, 'US', 'Alaska', '阿拉斯加'],
  [['California'], ['加州'], 36.8, -119.6, 'US', 'California', '加州'],
  [['Texas'], ['德州'], 31.2, -99.3, 'US', 'Texas', '德州'],
  [['Florida'], ['佛州', '佛羅里達'], 28.1, -81.6, 'US', 'Florida', '佛羅里達'],
  [['Washington, D.C.', 'Washington DC', 'Washington', 'White House', 'Pentagon', 'Capitol Hill'], ['華盛頓', '白宮', '五角大廈'], 38.9, -77.04, 'US', 'Washington, D.C.', '華盛頓'],
  [['Kremlin'], ['克里姆林宮'], 55.75, 37.62, 'RU', 'Moscow', '莫斯科'],
  [['European Union', 'European Commission', 'Brussels'], ['歐盟', '布魯塞爾'], 50.85, 4.35, 'BE', 'Brussels', '布魯塞爾'],
  [['Hamas'], ['哈瑪斯', '哈馬斯'], 31.42, 34.38, 'PS', 'Gaza', '加薩'],
  [['Hezbollah'], ['真主黨'], 33.6, 35.5, 'LB', 'Lebanon', '黎巴嫩'],
  [['Houthi', 'Houthis'], ['胡塞', '青年運動', '葉門叛軍'], 15.35, 44.2, 'YE', 'Yemen', '葉門'],
  [['Taliban'], ['塔利班', '神學士'], 34.53, 69.17, 'AF', 'Afghanistan', '阿富汗'],
  [['Boko Haram'], ['博科聖地'], 11.85, 13.15, 'NG', 'Borno, Nigeria', '奈及利亞東北部'],
  [['al-Shabaab', 'Al Shabab', 'al-Shabab'], ['青年黨'], 2.04, 45.34, 'SO', 'Somalia', '索馬利亞'],
  [['Rapid Support Forces'], ['快速支援部隊'], 15.5, 32.56, 'SD', 'Sudan', '蘇丹'],
];

// Chinese newsroom shorthand that implies a place.
const ZH_SHORTHAND = [
  ['俄烏', 'UA'], ['烏俄', 'UA'], ['烏軍', 'UA'], ['俄軍', 'RU'], ['以軍', 'IL'], ['以巴', 'PS'], ['以哈', 'PS'],
  ['美軍', 'US'], ['共軍', 'CN'], ['解放軍', 'CN'], ['兩岸', 'TW'], ['日相', 'JP'], ['美股', 'US'], ['港股', 'HK'],
  ['川普', 'US'], ['普丁', 'RU'], ['蒲亭', 'RU'], ['澤倫斯基', 'UA'], ['習近平', 'CN'], ['金正恩', 'KP'], ['納坦雅胡', 'IL'],
];

// Case-sensitive English abbreviations.
const EN_ABBR = [
  ['US', 'US'], ['U.S.', 'US'], ['USA', 'US'], ['UK', 'GB'], ['U.K.', 'GB'], ['UAE', 'AE'], ['DRC', 'CD'], ['EU', 'BE'],
];

// City names that are also ordinary words or common personal names.
const CITY_BLACKLIST = new Set([
  'nice', 'mobile', 'reading', 'bath', 'victoria', 'hamilton', 'kingston', 'george town', 'georgetown', 'male', 'bar',
  'split', 'van', 'mary', 'sale', 'orange', 'salt', 'buffalo', 'phoenix', 'columbus', 'jackson', 'darwin', 'david',
  'colon', 'leon', 'nancy', 'tours', 'lincoln', 'madison', 'austin', 'charlotte', 'florence', 'natal', 'santos',
  'george', 'regina', 'surrey', 'hull', 'brest', 'bend', 'eugene', 'gary', 'flint', 'angeles', 'cali', 'batman',
  'union', 'central', 'york', 'mesa', 'aurora', 'troy', 'concord', 'providence', 'independence', 'enterprise',
  'san juan', 'san pedro', 'santa cruz', 'santa fe', 'newcastle', 'liverpool', 'manchester', 'cordoba', 'merida',
  'worth', 'normal', 'surprise', 'gold coast', 'general santos', 'imus', 'naga', 'same', 'pate', 'essen', 'bari',
  'san jose', 'valencia', 'santiago', 'trujillo', 'cartagena', 'la paz', 'san salvador', 'victoria', 'hue', 'agra',
  'spring', 'long beach', 'virginia beach', 'grand rapids', 'salem', 'vitoria', 'belem', 'campinas', 'taza', 'safi',
]);

let state = null; // built index

function esc(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function build(gaz) {
  const en = new Map(); // lower name -> entity
  const zh = []; // [name, entity]
  const byIso2 = new Map();
  const byFips = new Map();
  const byIso3 = new Map();

  const addEn = (name, ent, { override = false } = {}) => {
    const k = String(name || '').trim().toLowerCase();
    if (k.length < 4 && !/^[a-z]\.[a-z]\.$/.test(k)) return;
    if (!override && en.has(k)) return;
    en.set(k, ent);
  };
  const addZh = (name, ent) => {
    const k = String(name || '').trim();
    if (k.length < 2) return;
    zh.push([k, ent]);
  };

  for (const c of gaz.countries || []) {
    const lat = Number.isFinite(c.capLat) ? c.capLat : c.lat;
    const lon = Number.isFinite(c.capLon) ? c.capLon : c.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const base = { lat, lon, place: c.name, zh: c.zh || c.name, iso2: c.iso2 || '', precision: 'country' };
    if (c.iso2 && !byIso2.has(c.iso2)) byIso2.set(c.iso2, { ...c, pinLat: lat, pinLon: lon });
    if (c.iso3 && !byIso3.has(c.iso3)) byIso3.set(c.iso3, { ...c, pinLat: lat, pinLon: lon });
    if (c.fips && !byFips.has(c.fips)) byFips.set(c.fips, { ...c, pinLat: lat, pinLon: lon });
    const country = { ...base, w: 2 };
    const demonym = { ...base, w: 1 };
    for (const n of c.names || [c.name]) addEn(n, country);
    for (const d of c.demonyms || []) addEn(d, demonym);
    for (const z of c.zhNames || (c.zh ? [c.zh] : [])) addZh(z, country);
  }

  for (const c of gaz.cities || []) {
    if (!Number.isFinite(c.lat) || !Number.isFinite(c.lon) || !c.name) continue;
    const country = byIso2.get(c.iso2);
    const ent = {
      lat: c.lat, lon: c.lon, w: 3, precision: 'city', iso2: c.iso2 || '',
      place: country ? `${c.name}, ${country.name}` : c.name,
      zh: c.zh ? (country && country.zh ? `${c.zh}（${country.zh}）` : c.zh) : (country ? `${c.name}, ${country.zh || country.name}` : c.name),
    };
    const enNames = Array.isArray(c.names) ? c.names : [c.name];
    for (const n of enNames) if (!CITY_BLACKLIST.has(String(n).toLowerCase())) addEn(n, ent); // a country of the same name wins
    for (const z of c.zhNames || (c.zh ? [c.zh] : [])) addZh(z, ent);
  }

  for (const [names, zhNames, lat, lon, iso2, place, zhLabel] of EXTRAS) {
    const ent = { lat, lon, w: 3, precision: 'region', iso2, place, zh: zhLabel };
    for (const n of names) addEn(n, ent, { override: true });
    for (const z of zhNames) addZh(z, ent);
  }

  for (const [short, iso2] of ZH_SHORTHAND) {
    const c = byIso2.get(iso2);
    if (c) zh.push([short, { lat: c.pinLat, lon: c.pinLon, w: 1, precision: 'country', iso2, place: c.name, zh: c.zh || c.name }]);
  }

  const abbr = new Map();
  for (const [a, iso2] of EN_ABBR) {
    const c = byIso2.get(iso2);
    if (c) abbr.set(a, { lat: c.pinLat, lon: c.pinLon, w: 2, precision: 'country', iso2, place: c.name, zh: c.zh || c.name });
  }

  for (const [alias, iso2] of Object.entries(gaz.fipsAliases || {})) {
    const c = byIso2.get(iso2);
    if (c && !byFips.has(alias)) byFips.set(alias, c);
  }
  const ign = gaz.ignorePhrases || {};
  const ignEn = (ign.en || []).filter(Boolean).sort((a, b) => b.length - a.length);
  const ignoreEnRe = ignEn.length ? new RegExp('(?<![\\p{L}\\p{N}])(?:' + ignEn.map(esc).join('|') + ')(?![\\p{L}\\p{N}])', 'giu') : null;
  const ignoreZh = (ign.zh || []).filter((x) => x && x.length >= 2).sort((a, b) => b.length - a.length);

  const keys = [...en.keys()].sort((a, b) => b.length - a.length);
  // An empty alternation would match the empty string for ever, so no regex at all in that case.
  const enRe = keys.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${keys.map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  const abbrRe = !abbr.size ? null : new RegExp(`(?<![\\p{L}\\p{N}.])(?:${[...abbr.keys()].sort((a, b) => b.length - a.length).map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
  zh.sort((a, b) => b[0].length - a[0].length);

  return { en, enRe, abbr, abbrRe, zh, byIso2, byFips, byIso3, ignoreEnRe, ignoreZh, cities: gaz.cities || [], countries: gaz.countries || [] };
}

let lastAttempt = 0;
let warned = false;

function load() {
  lastAttempt = Date.now();
  try {
    const gaz = JSON.parse(fs.readFileSync(GAZ_FILE, 'utf8'));
    state = build(gaz);
    log('geo', `gazetteer loaded: ${state.countries.length} countries, ${state.cities.length} cities`);
    return true;
  } catch (e) {
    if (!warned) log('geo', 'gazetteer not available (run `node tools/build-geo.js`):', e.message);
    warned = true;
    return false;
  }
}

function ready() {
  if (state) return true;
  // The data file may still be on its way; look again at most every 20 s.
  if (Date.now() - lastAttempt < 20000) return false;
  return load();
}

const HAS_CJK = /[\u3400-\u9fff]/;

/** Blank out phrases that contain a place name but are not about the place ("New York Times", 印度洋…). */
function blank(text) {
  let t = text.replace(/[\u2018\u2019]/g, "'");
  if (state.ignoreEnRe) t = t.replace(state.ignoreEnRe, (m) => ' '.repeat(m.length));
  if (HAS_CJK.test(t)) for (const p of state.ignoreZh) if (t.includes(p)) t = t.split(p).join('\u0000'.repeat(p.length));
  return t;
}

function candidates(text, inTitle, out) {
  if (!text) return;
  text = blank(text);
  if (HAS_CJK.test(text)) {
    // Longest names first; blank out what has matched so "南韓" does not also match "韓國".
    let masked = text;
    for (const [name, ent] of state.zh) {
      let idx = masked.indexOf(name);
      while (idx !== -1) {
        out.push({ ent, pos: idx, inTitle });
        masked = masked.slice(0, idx) + '\u0000'.repeat(name.length) + masked.slice(idx + name.length);
        idx = masked.indexOf(name, idx + name.length);
      }
    }
  }
  if (state.enRe) state.enRe.lastIndex = 0;
  let m;
  while (state.enRe && (m = state.enRe.exec(text))) {
    const first = m[0][0];
    if (first === first.toLowerCase() && first !== first.toUpperCase()) continue; // "turkey", "china" (porcelain)…
    const ent = state.en.get(m[0].toLowerCase());
    if (ent) out.push({ ent, pos: m.index, inTitle });
  }
  if (state.abbrRe) state.abbrRe.lastIndex = 0;
  while (state.abbrRe && (m = state.abbrRe.exec(text))) {
    const ent = state.abbr.get(m[0]);
    if (ent) out.push({ ent, pos: m.index, inTitle });
  }
}

/**
 * Find the best location for a piece of news.
 * Returns { lat, lon, place, zh, iso2, precision } or null.
 */
function geotag(title, body) {
  if (!ready()) return null;
  const out = [];
  candidates(title, true, out);
  candidates(body, false, out);
  if (!out.length) return null;
  let best = null;
  let bestScore = -Infinity;
  for (const c of out) {
    const score = c.ent.w * 100 + (c.inTitle ? 50 : 0) - Math.min(c.pos, 400) / 10;
    if (score > bestScore) {
      bestScore = score;
      best = c.ent;
    }
  }
  return { lat: best.lat, lon: best.lon, place: best.place, zh: best.zh, iso2: best.iso2, precision: best.precision };
}

function countryByFips(fips) {
  return ready() ? state.byFips.get(fips) || null : null;
}
function countryByIso2(iso2) {
  return ready() ? state.byIso2.get(iso2) || null : null;
}
function countryByIso3(iso3) {
  return ready() ? state.byIso3.get(iso3) || null : null;
}
function cities() {
  return ready() ? state.cities : [];
}

/** Place search over the gazetteer (English or Chinese, 台/臺 treated alike). */
function search(query, limit = 6) {
  if (!ready()) return [];
  const norm = (s) => String(s || '').toLowerCase().replace(/臺/g, '台').trim();
  const q = norm(query);
  if (q.length < 2 && !/[\u3400-\u9fff]/.test(q)) return [];
  if (!q) return [];
  const hits = [];
  const score = (names) => {
    let best = 0;
    for (const n of names) {
      const v = norm(n);
      if (!v) continue;
      if (v === q) return 3;
      if (v.startsWith(q)) best = Math.max(best, 2);
      else if (v.includes(q) && q.length >= 2) best = Math.max(best, 1);
    }
    return best;
  };
  for (const c of state.countries) {
    const lat = Number.isFinite(c.capLat) ? c.capLat : c.lat;
    const lon = Number.isFinite(c.capLon) ? c.capLon : c.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const s = score([c.name, c.zh, ...(c.names || []), ...(c.zhNames || [])]);
    if (s) hits.push({ s: s + 0.5, pop: 1e9, name: c.zh || c.name, en: c.name, sub: c.capital ? '國家 · 首都 ' + c.capital : '國家', lat, lon, zoom: 4 });
  }
  for (const c of state.cities) {
    const s = score([c.name, c.zh, ...(c.names || []), ...(c.zhNames || [])]);
    if (!s) continue;
    const country = state.byIso2.get(c.iso2);
    hits.push({ s, pop: c.pop || 0, name: c.zh || c.name, en: c.name, sub: [c.zh ? c.name : '', country ? country.zh || country.name : ''].filter(Boolean).join(' · '), lat: c.lat, lon: c.lon, zoom: 7 });
  }
  for (const [names, zhNames, lat, lon, , place, zhLabel] of EXTRAS) {
    const s = score([...names, ...zhNames]);
    if (s) hits.push({ s, pop: 5e5, name: zhLabel, en: place, sub: place, lat, lon, zoom: 6 });
  }
  hits.sort((a, b) => b.s - a.s || b.pop - a.pop);
  const out = [];
  for (const h of hits) {
    if (out.some((o) => Math.abs(o.lat - h.lat) < 0.3 && Math.abs(o.lon - h.lon) < 0.3)) continue;
    out.push({ name: h.name, en: h.en, sub: h.sub, lat: h.lat, lon: h.lon, zoom: h.zoom });
    if (out.length >= limit) break;
  }
  return out;
}

/** The same places search() looks through, as a compact list the page can search by itself (online version). */
function exportPlaces() {
  if (!ready()) return [];
  const out = [];
  const keys = (list) => [...new Set(list.filter(Boolean).map((x) => String(x).toLowerCase().replace(/臺/g, '台').trim()))];
  for (const c of state.countries) {
    const lat = Number.isFinite(c.capLat) ? c.capLat : c.lat;
    const lon = Number.isFinite(c.capLon) ? c.capLon : c.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({ k: keys([c.name, c.zh, ...(c.names || []), ...(c.zhNames || [])]), b: 0.5, pop: 1e9, name: c.zh || c.name, en: c.name, sub: c.capital ? '國家 · 首都 ' + c.capital : '國家', lat, lon, zoom: 4 });
  }
  for (const c of state.cities) {
    const country = state.byIso2.get(c.iso2);
    out.push({ k: keys([c.name, c.zh, ...(c.names || []), ...(c.zhNames || [])]), b: 0, pop: c.pop || 0, name: c.zh || c.name, en: c.name, sub: [c.zh ? c.name : '', country ? country.zh || country.name : ''].filter(Boolean).join(' · '), lat: c.lat, lon: c.lon, zoom: 7 });
  }
  for (const [names, zhNames, lat, lon, , place, zhLabel] of EXTRAS) {
    out.push({ k: keys([...names, ...zhNames]), b: 0, pop: 5e5, name: zhLabel, en: place, sub: place, lat, lon, zoom: 6 });
  }
  return out;
}

/** Chinese label for a GDELT place such as 'Gaza, Israel (general), Israel': by name when we know it, else the nearest city. */
function zhForPlace(place, lat, lon) {
  if (!ready()) return '';
  const first = String(place || '').split(',')[0].trim().toLowerCase();
  const ent = first ? state.en.get(first) : null;
  if (ent && ent.zh && Number.isFinite(ent.lat) && Math.abs(ent.lat - lat) < 1.5 && Math.abs(ent.lon - lon) < 1.5) return ent.zh.replace(/（[^）]*）$/, '');
  const c = nearestCity(lat, lon);
  return c && c.zh ? c.zh : '';
}

/** Nearest gazetteer city within about 25 km, for a Chinese label. */
function nearestCity(lat, lon) {
  if (!ready()) return null;
  let best = null;
  let bestD = 0.0081; // squared degrees (0.09°, about 10 km)
  const k = Math.cos((lat * Math.PI) / 180);
  for (const c of state.cities) {
    const dy = c.lat - lat;
    if (dy > 0.25 || dy < -0.25) continue;
    const dx = (c.lon - lon) * k;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

/** GDELT uses a few FIPS codes that are not countries of their own (GZ for Gaza…): map them onto the map's country. */
function canonFips(fips) {
  const c = countryByFips(fips);
  return c && c.fips ? c.fips : fips;
}

module.exports = { load, ready, geotag, countryByFips, countryByIso2, countryByIso3, canonFips, nearestCity, zhForPlace, search, exportPlaces, cities };
