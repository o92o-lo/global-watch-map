#!/usr/bin/env node
'use strict';
/*
 * build-geo.js — builds the static geo data used by the map.
 *
 *   node tools/build-geo.js            (uses data/.cache if present)
 *   node tools/build-geo.js --refresh  (re-download everything)
 *
 * Writes:
 *   data/countries.geojson  country polygons (Natural Earth 50m admin-0), properties: iso2, iso3, fips, name, zh
 *   data/gazetteer.json     { countries: [...], cities: [...], fipsAliases: {...}, ignorePhrases: {en, zh} }
 *
 * Zero npm dependencies. Needs Node 18+ (global fetch).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const CACHE = path.join(DATA, '.cache');
const UA = 'Mozilla/5.0 (compatible; map-client/1.0)';
const REFRESH = process.argv.includes('--refresh');
const CITY_MIN_POP = 300000;

const NE = 'nvkelso/natural-earth-vector@master/geojson/';
const NE_RAW = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/';
const SOURCES = {
  countries: {
    file: 'ne_50m_admin_0_countries.geojson',
    urls: ['https://cdn.jsdelivr.net/gh/' + NE + 'ne_50m_admin_0_countries.geojson', NE_RAW + 'ne_50m_admin_0_countries.geojson'],
  },
  places: {
    file: 'ne_50m_populated_places.geojson',
    urls: ['https://cdn.jsdelivr.net/gh/' + NE + 'ne_50m_populated_places.geojson', NE_RAW + 'ne_50m_populated_places.geojson'],
  },
  demonyms: {
    file: 'mledoze_countries.json',
    urls: ['https://cdn.jsdelivr.net/gh/mledoze/countries@master/countries.json', 'https://raw.githubusercontent.com/mledoze/countries/master/countries.json'],
  },
};

async function loadJson(src) {
  const cached = path.join(CACHE, src.file);
  if (!REFRESH && fs.existsSync(cached)) {
    try {
      const j = JSON.parse(fs.readFileSync(cached, 'utf8'));
      console.log('  cached      ' + src.file);
      return j;
    } catch (e) { /* corrupt cache: fall through and download again */ }
  }
  let lastErr;
  for (const url of src.urls) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(90000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      const j = JSON.parse(text);
      fs.mkdirSync(CACHE, { recursive: true });
      fs.writeFileSync(cached, text);
      console.log('  downloaded  ' + src.file + '  (' + (text.length / 1e6).toFixed(2) + ' MB)  ' + new URL(url).host);
      return j;
    } catch (e) {
      lastErr = e;
      console.warn('  FAILED      ' + url + '  ' + e.message);
    }
  }
  throw new Error('could not download ' + src.file + ': ' + (lastErr && lastErr.message));
}

// ───────────────────────── helpers ─────────────────────────
const r2 = (x) => Math.round(x * 100) / 100;
const FOLD_MAP = { 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'ø': 'o', 'Ø': 'O', 'ı': 'i', 'ß': 'ss', 'æ': 'ae', 'Æ': 'AE', 'ð': 'd', 'þ': 'th', 'œ': 'oe', '’': "'", '‘': "'", 'ʻ': "'", '`': "'" };
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[łŁđĐøØıßæÆðþœ’‘ʻ`]/g, (c) => FOLD_MAP[c]);
const clean = (s) => (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();
const ok = (v) => v != null && v !== '' && v !== '-99' && v !== -99;
const uniq = (a) => [...new Set(a.filter(Boolean))];
/** 台 <-> 臺 spelling variants (both are used in Taiwan news) */
function taiVariants(list) {
  const out = [];
  for (const z of list) {
    out.push(z);
    if (z.includes('台')) out.push(z.replace(/台/g, '臺'));
    if (z.includes('臺')) out.push(z.replace(/臺/g, '台'));
  }
  return uniq(out);
}

// ───────────────────────── country hand tables (keyed by Natural Earth ADM0_A3) ─────────────────────────

// ISO / FIPS fixes after the automatic ISO_A2 -> ISO_A2_EH -> (ADM0_A3) fallback chain.
// '' means "has no code of its own" (kept empty so it can never collide with the parent country).
const CODE_FIX = {
  NOR: { fips: 'NO' },                              // NE: ISO -99 (EH = NO/NOR), FIPS -99
  FRA: {},                                          // NE: ISO -99 (EH = FR/FRA), FIPS FR
  ISR: { fips: 'IS' },                              // NE: FIPS -99
  PSX: { fips: 'WE' },                              // West Bank = WE; Gaza Strip = GZ -> see FIPS_ALIASES
  SDS: { fips: 'OD' },                              // South Sudan
  KOS: { iso2: 'XK', iso3: 'XKX', fips: 'KV' },     // user-assigned codes in common use
  CUW: { fips: 'NT' },                              // GDELT still emits NT (Netherlands Antilles); UC aliased
  SXM: { fips: 'NN' },                              // NE gives NT for both; NN is the GEC code
  SOL: { iso2: '', iso3: '', fips: '' },            // Somaliland: no codes (GDELT files it under SO)
  CYN: { iso2: '', iso3: '', fips: '' },            // Northern Cyprus: no codes
  KAS: { iso2: '', iso3: '', fips: '' },            // Siachen Glacier
  ATC: { iso2: '', iso3: '', fips: 'AT' },          // Ashmore & Cartier: EH fallback would be AU/AUS (collides)
  IOA: { iso2: 'CX', iso3: 'CXR', fips: 'KT' },     // Indian Ocean Territories -> Christmas Island codes
  ALD: { fips: '' },                                // Åland: AX/ALA, no FIPS (FIPS "AX" is Akrotiri!)
};

// Extra FIPS codes GDELT emits that have no polygon of their own here -> iso2 of the feature that covers them.
const FIPS_ALIASES = {
  GZ: 'PS',                                         // Gaza Strip (polygon is part of the Palestine feature)
  UC: 'CW', CK: 'CX', TL: 'NZ', GI: 'GB',
  FG: 'FR', GP: 'FR', MB: 'FR', RE: 'FR', MF: 'FR', // French overseas departments (inside the France feature)
  SV: 'NO', JN: 'NO',                               // Svalbard, Jan Mayen (inside the Norway feature)
};

// English short display names where NE NAME is abbreviated / unusual.
const NAME_FIX = {
  USA: 'United States', COD: 'DR Congo', COG: 'Congo', CIV: 'Ivory Coast', SWZ: 'Eswatini', FLK: 'Falkland Islands',
  BIH: 'Bosnia and Herzegovina', CAF: 'Central African Republic', DOM: 'Dominican Republic', GNQ: 'Equatorial Guinea',
  SDS: 'South Sudan', SAH: 'Western Sahara', CYN: 'Northern Cyprus', ATG: 'Antigua and Barbuda', KNA: 'Saint Kitts and Nevis',
  VCT: 'Saint Vincent and the Grenadines', SLB: 'Solomon Islands', MHL: 'Marshall Islands', COK: 'Cook Islands', CYM: 'Cayman Islands',
  TCA: 'Turks and Caicos Islands', VGB: 'British Virgin Islands', VIR: 'U.S. Virgin Islands', MNP: 'Northern Mariana Islands',
  PYF: 'French Polynesia', ATF: 'French Southern and Antarctic Lands', IOT: 'British Indian Ocean Territory', IOA: 'Indian Ocean Territories',
  SGS: 'South Georgia and the South Sandwich Islands', HMD: 'Heard Island and McDonald Islands', ATC: 'Ashmore and Cartier Islands',
  PCN: 'Pitcairn Islands', FRO: 'Faroe Islands', WLF: 'Wallis and Futuna', SPM: 'Saint Pierre and Miquelon', BLM: 'Saint Barthelemy',
  MAF: 'Saint Martin', STP: 'Sao Tome and Principe', ALD: 'Aland', CUW: 'Curacao', MAC: 'Macau',
};

// News aliases (lowercase). "us" is deliberately NOT here (pronoun collision).
const NAME_ADD = {
  USA: ['united states', 'u.s.', 'u.s.a.', 'usa', 'america', 'white house', 'pentagon'],
  GBR: ['uk', 'u.k.', 'britain', 'great britain', 'united kingdom', 'england', 'scotland', 'wales', 'northern ireland', 'downing street'],
  RUS: ['russia', 'russian federation', 'kremlin'],
  CHN: ['china', 'prc', "people's republic of china", 'mainland china'],
  TWN: ['taiwan', 'republic of china', 'chinese taipei'],
  PRK: ['north korea', 'dprk', 'n. korea', 'n.korea'],
  KOR: ['south korea', 's. korea', 's.korea'],
  COD: ['congo', 'drc', 'dr congo', 'd.r. congo', 'democratic republic of congo', 'democratic republic of the congo', 'congo-kinshasa'],
  COG: ['republic of congo', 'republic of the congo', 'congo-brazzaville', 'congo republic'],
  ARE: ['uae', 'u.a.e.', 'united arab emirates', 'emirates'],
  CIV: ['ivory coast', "cote d'ivoire", "côte d'ivoire"],
  MMR: ['myanmar', 'burma'],
  CZE: ['czech republic', 'czechia'],
  TUR: ['turkey', 'türkiye', 'turkiye'],
  PSX: ['palestine', 'state of palestine', 'palestinian territories', 'palestinian territory', 'occupied palestinian territory', 'west bank'],
  SAU: ['saudi arabia', 'saudi'],
  SWZ: ['eswatini', 'swaziland'],
  MKD: ['north macedonia', 'macedonia'],
  TLS: ['timor-leste', 'east timor'],
  CPV: ['cape verde', 'cabo verde'],
  VAT: ['vatican', 'vatican city', 'holy see'],
  NLD: ['netherlands', 'holland'],
  BIH: ['bosnia', 'bosnia and herzegovina', 'bosnia-herzegovina'],
  VNM: ['vietnam', 'viet nam'],
  KGZ: ['kyrgyzstan', 'kyrgyz republic'],
  STP: ['sao tome and principe', 'sao tome'],
  TTO: ['trinidad and tobago', 'trinidad'],
  ATG: ['antigua and barbuda', 'antigua'],
  KNA: ['saint kitts and nevis', 'st. kitts and nevis', 'st kitts and nevis', 'st. kitts'],
  VCT: ['saint vincent and the grenadines', 'st. vincent and the grenadines', 'saint vincent', 'st. vincent'],
  LCA: ['saint lucia', 'st. lucia'],
  MAC: ['macau', 'macao'],
  CYN: ['northern cyprus', 'north cyprus'],
  FLK: ['falkland islands', 'falklands', 'malvinas'],
  GNB: ['guinea-bissau', 'guinea bissau'],
  IRL: ['ireland', 'republic of ireland'],
  SYR: ['syria'], IRN: ['iran'], LAO: ['laos'], BRN: ['brunei'], MDA: ['moldova'], TZA: ['tanzania'], SRB: ['serbia'],
  GMB: ['gambia'], BHS: ['bahamas'], FSM: ['micronesia'], BOL: ['bolivia'], VEN: ['venezuela'],
  JEY: ['bailiwick of jersey', 'isle of jersey'],
  SGS: ['south georgia'],
};
// NE-derived names that are wrong or too ambiguous for headline matching.
const NAME_REMOVE = {
  COG: ['congo'],            // bare "Congo" in headlines almost always means the DRC (AP style)
  JEY: ['jersey'],           // "New Jersey"
  PSX: ['west bank and gaza'],
};

// Demonyms / adjectives (lowercase) added on top of mledoze. Hand entries win cross-country collisions.
const DEMONYM_ADD = {
  USA: ['american'], GBR: ['british', 'briton', 'britons', 'scottish', 'welsh'], RUS: ['russian'], UKR: ['ukrainian'],
  CHN: ['chinese'], TWN: ['taiwanese'], JPN: ['japanese'], PRK: ['north korean'], KOR: ['south korean'],
  ISR: ['israeli'], PSX: ['palestinian'], IRN: ['iranian'], IRQ: ['iraqi'], SYR: ['syrian'], LBN: ['lebanese'],
  YEM: ['yemeni'], SDN: ['sudanese'], SDS: ['south sudanese'], SAU: ['saudi'], ARE: ['emirati'], QAT: ['qatari'],
  TUR: ['turkish'], FRA: ['french'], DEU: ['german'], NLD: ['dutch'], ESP: ['spanish'], ITA: ['italian'], PRT: ['portuguese'],
  CHE: ['swiss'], SWE: ['swedish'], DNK: ['danish'], FIN: ['finnish'], NOR: ['norwegian'], POL: ['polish'], IRL: ['irish'],
  GRC: ['greek'], ISL: ['icelandic'], CZE: ['czech'], SVK: ['slovak', 'slovakian'], SVN: ['slovenian'], HRV: ['croatian', 'croat'],
  SRB: ['serbian', 'serb'], BIH: ['bosnian'], KOS: ['kosovar', 'kosovan'], MKD: ['macedonian', 'north macedonian'],
  BLR: ['belarusian', 'belarussian'], AZE: ['azerbaijani', 'azeri'], KAZ: ['kazakh'], KGZ: ['kyrgyz'], TJK: ['tajik'], UZB: ['uzbek'],
  AFG: ['afghan'], PAK: ['pakistani'], IND: ['indian'], BGD: ['bangladeshi'], NPL: ['nepali', 'nepalese'], MDV: ['maldivian'],
  MMR: ['burmese'], THA: ['thai'], LAO: ['lao', 'laotian'], KHM: ['cambodian'], VNM: ['vietnamese'], PHL: ['filipino', 'filipina', 'philippine'],
  IDN: ['indonesian'], MYS: ['malaysian'], TLS: ['timorese', 'east timorese'], AUS: ['australian'], NZL: ['new zealander'],
  CAN: ['canadian'], MEX: ['mexican'], BRA: ['brazilian'], ARG: ['argentine', 'argentinian'], VEN: ['venezuelan'], COL: ['colombian'],
  ECU: ['ecuadorian', 'ecuadorean'], CUB: ['cuban'], HTI: ['haitian'], DOM: ['dominican'],
  COD: ['congolese'], CIV: ['ivorian'], NGA: ['nigerian'], NER: ['nigerien'], MLI: ['malian'], BFA: ['burkinabe', 'burkinabè'],
  TCD: ['chadian'], ETH: ['ethiopian'], ERI: ['eritrean'], SOM: ['somali', 'somalian'], LBY: ['libyan'], EGY: ['egyptian'],
  DJI: ['djiboutian'], CPV: ['cape verdean'], BWA: ['botswanan'], LSO: ['basotho'], SWZ: ['swazi', 'emaswati'],
  HKG: ['hong konger', 'hongkonger'], GRL: ['greenlandic', 'greenlander'],
};

// Display zh (Taiwan usage) where NE NAME_ZHT is the formal / PRC-style / odd form.
const ZH_FIX = {
  CHN: '中國', TWN: '臺灣', KOR: '南韓', PRK: '北韓', AUS: '澳洲', NZL: '紐西蘭', IDN: '印尼', HRV: '克羅埃西亞', MLT: '馬爾他',
  RWA: '盧安達', MLI: '馬利', MNG: '蒙古', CZE: '捷克', PSX: '巴勒斯坦', ECU: '厄瓜多', BFA: '布吉納法索', SMR: '聖馬利諾',
  GUY: '蓋亞那', KNA: '聖克里斯多福及尼維斯', CYN: '北賽普勒斯',
};
// Extra zh names for matching: Taiwan-usage variants, short forms, PRC-usage variants.
const ZH_ADD = {
  USA: ['美國', '美方', '美軍'],
  GBR: ['英國', '英方', '英軍', '北愛爾蘭', '蘇格蘭', '英格蘭', '威爾斯'],
  RUS: ['俄羅斯', '俄國', '俄方', '俄軍'],
  UKR: ['烏克蘭', '烏國', '烏方', '烏軍'],
  CHN: ['中國', '中國大陸', '中共', '中方', '共軍', '解放軍', '中華人民共和國'],
  TWN: ['臺灣', '中華民國', '臺海'],
  KOR: ['南韓', '韓國', '大韓民國'],
  PRK: ['北韓', '朝鮮', '北朝鮮'],
  JPN: ['日本', '日方'],
  ISR: ['以色列', '以軍'],
  PSX: ['巴勒斯坦', '約旦河西岸', '巴勒斯坦地區'],
  SAU: ['沙烏地阿拉伯', '沙烏地', '沙國', '沙特阿拉伯', '沙特'],
  ARE: ['阿拉伯聯合大公國', '阿聯', '阿聯酋', '阿聯大公國'],
  SYR: ['敘利亞', '敘國'], YEM: ['葉門', '也門'], MMR: ['緬甸', '緬軍'], ITA: ['義大利', '意大利'],
  NZL: ['紐西蘭', '新西蘭', '紐國'], AUS: ['澳洲', '澳大利亞'], LAO: ['寮國', '老撾'], CIV: ['象牙海岸', '科特迪瓦'],
  GEO: ['喬治亞', '格魯吉亞'], TCD: ['查德', '乍得'], KEN: ['肯亞', '肯尼亞'], NGA: ['奈及利亞', '尼日利亞'],
  QAT: ['卡達', '卡塔爾'], LBR: ['賴比瑞亞', '利比里亞'], IDN: ['印尼', '印度尼西亞'], HRV: ['克羅埃西亞', '克羅地亞'],
  MLT: ['馬爾他', '馬耳他'], RWA: ['盧安達', '盧旺達'], MLI: ['馬利', '馬利共和國'], MNG: ['蒙古', '蒙古國'],
  CZE: ['捷克', '捷克共和國'], ECU: ['厄瓜多', '厄瓜多爾'], BFA: ['布吉納法索', '布基納法索'],
  COD: ['剛果民主共和國', '民主剛果', '剛果', '剛果（金）', '剛果(金)'],
  COG: ['剛果共和國', '剛果（布）', '剛果(布)'],
  BIH: ['波士尼亞與赫塞哥維納', '波士尼亞', '波赫', '波黑'],
  SMR: ['聖馬利諾', '聖馬力諾'], GUY: ['蓋亞那', '圭亞那'], FSM: ['密克羅尼西亞'], DOM: ['多明尼加', '多米尼加'],
  VAT: ['梵蒂岡', '教廷'], PHL: ['菲律賓', '菲國', '菲方'], THA: ['泰國', '泰方', '泰軍'], KHM: ['柬埔寨', '柬國', '柬方', '柬軍'],
  VEN: ['委內瑞拉', '委國'], MKD: ['北馬其頓', '馬其頓'], SWZ: ['史瓦帝尼', '史瓦濟蘭', '斯威士蘭'], BLR: ['白俄羅斯', '白俄'],
  KAZ: ['哈薩克', '哈薩克斯坦'], NER: ['尼日', '尼日爾'], SOM: ['索馬利亞', '索馬里'], ETH: ['衣索比亞', '埃塞俄比亞'],
  ZWE: ['辛巴威', '津巴布韋'], MOZ: ['莫三比克', '莫桑比克'], HND: ['宏都拉斯', '洪都拉斯'], GTM: ['瓜地馬拉', '危地馬拉'],
  CYP: ['賽普勒斯', '塞浦路斯'], AZE: ['亞塞拜然', '阿塞拜疆'], PNG: ['巴布亞紐幾內亞', '巴紐', '巴布亞新幾內亞'],
  SLB: ['索羅門群島', '索羅門'], MDV: ['馬爾地夫', '馬爾代夫'], GHA: ['迦納', '加納'], SLE: ['獅子山', '塞拉利昂'],
  ERI: ['厄利垂亞', '厄立特里亞'], DJI: ['吉布地', '吉布提'], BDI: ['蒲隆地', '布隆迪'], GAB: ['加彭', '加蓬'],
  KNA: ['聖克里斯多福及尼維斯', '聖克里斯多福與尼維斯', '聖克里斯多福'], VCT: ['聖文森及格瑞那丁', '聖文森'],
  TUV: ['吐瓦魯', '圖瓦盧'], NRU: ['諾魯', '瑙魯'], PLW: ['帛琉', '帕勞'], MHL: ['馬紹爾群島', '馬紹爾'],
  TON: ['東加', '東加王國', '湯加'], CYN: ['北賽普勒斯', '北塞浦路斯'], SOL: ['索馬利蘭', '索馬里蘭'],
  UZB: ['烏茲別克', '烏茲別克斯坦'], TJK: ['塔吉克', '塔吉克斯坦'], KGZ: ['吉爾吉斯', '吉爾吉斯斯坦'], TKM: ['土庫曼', '土庫曼斯坦'],
};

// Capitals for entries with no capital in the 50m populated-places file: [name, lat, lon]
const HAND_CAPITALS = {
  MNP: ['Saipan', 15.21, 145.75], VIR: ['Charlotte Amalie', 18.34, -64.93], SHN: ['Jamestown', -15.92, -5.72],
  PCN: ['Adamstown', -25.07, -130.1], AIA: ['The Valley', 18.22, -63.05], VGB: ['Road Town', 18.43, -64.62],
  MSR: ['Brades', 16.79, -62.21], JEY: ['Saint Helier', 49.19, -2.11], GGY: ['Saint Peter Port', 49.46, -2.54],
  NIU: ['Alofi', -19.06, -169.92], COK: ['Avarua', -21.21, -159.78], NRU: ['Yaren', -0.55, 166.92],
  SPM: ['Saint-Pierre', 46.78, -56.18], WLF: ['Mata-Utu', -13.28, -176.18], MAF: ['Marigot', 18.07, -63.08],
  BLM: ['Gustavia', 17.9, -62.85], FRO: ['Torshavn', 62.01, -6.77], CYN: ['North Nicosia', 35.19, 33.36],
  NFK: ['Kingston', -29.06, 167.96], SXM: ['Philipsburg', 18.03, -63.05], IOA: ['Flying Fish Cove', -10.42, 105.68],
  SGS: ['King Edward Point', -54.28, -36.49],
  SAH: ['Laayoune', 27.15, -13.2],                    // NE files Laayoune under Morocco
};
// Which place is "the" capital when NE has several (or only region capitals).
const CAPITAL_PICK = { ZAF: 'Pretoria', BOL: 'La Paz', CIV: 'Yamoussoukro', PSX: 'Ramallah', PRI: 'San Juan', TZA: 'Dodoma' };

// ───────────────────────── city hand tables ─────────────────────────
// Places file uses a few ADM0_A3 codes that differ from the countries file.
const PLACE_A3_FIX = { SSD: 'SDS' };
// iso2 for cities whose country entry has no iso2.
const CITY_ISO2_FALLBACK = { SOL: 'SO' };

// keyed by NE NAME (optionally "NAME|ISO2"): n = display name, a = extra lowercase aliases, zh = display zh, z = extra zh names
const CITY_FIX = {
  'Washington, D.C.': { n: 'Washington', a: ['washington, d.c.', 'washington dc', 'washington d.c.'], zh: '華盛頓', z: ['華府', '華盛頓特區'] },
  'New York': { a: ['new york city', 'nyc'] },
  'Kyiv': { a: ['kiev'] },
  'Kharkiv': { a: ['kharkov'], zh: '哈爾科夫', z: ['哈爾基夫', '卡爾可夫'] },
  'Odessa': { n: 'Odesa', a: ['odessa'], zh: '敖德薩', z: ['敖得薩', '奧德薩'] },
  'Dnipro': { a: ['dnipropetrovsk'], z: ['第聶伯羅', '第聶伯城'] },
  'Donetsk': { z: ['頓涅茨克', '頓內茨克'] },
  'Lviv': { z: ['利沃夫'] },
  'Sevastopol': { zh: '塞瓦斯托波爾', z: ['塞凡堡', '塞瓦斯托波'] },
  'Khartoum': { zh: '喀土穆', z: ['卡土穆', '喀土木'] },
  'Omdurman': { z: ['奧姆杜爾曼', '翁杜曼'] },
  'Al-Ubayyid': { n: 'El Obeid', a: ['al-ubayyid', 'al obeid'], z: ['奧貝德'] },
  'El Fasher': { a: ['al-fashir', 'al fashir', 'el-fasher', 'al-fasher', 'al fasher'], z: ['法舍爾', '埃法舍爾'] },
  'Geneina': { a: ['el geneina', 'al-geneina'] },
  'Sanaa': { a: ["sana'a"], zh: '沙那', z: ['薩那'] },
  'Taizz': { n: 'Taiz', a: ['taizz', "ta'izz"], z: ['泰茲'] },
  'Doha': { z: ['多哈'] },
  'Dubai': { zh: '杜拜', z: ['迪拜'] },
  'Abu Dhabi': { z: ['阿布扎比'] },
  'Riyadh': { z: ['利雅得'] },
  'Medina': { zh: '麥地那', z: ['馬迪納'] },
  'Makkah': { n: 'Mecca', a: ['makkah'] },
  'Shiraz': { zh: '設拉子', z: ['夕拉茲'] },
  'Aleppo': { zh: '阿勒坡', z: ['阿勒頗'] },
  'Tel Aviv': { z: ['台拉維夫'] },
  'Gaza City': { n: 'Gaza', a: ['gaza city', 'gaza strip'], zh: '加薩', z: ['加薩市', '加薩走廊', '加沙'] },
  'Ramallah': { zh: '拉馬拉', z: ['拉姆安拉', '拉姆阿拉'] },
  'Kandahar': { zh: '坎達哈', z: ['堪達哈', '坎大哈'] },
  'Islamabad': { zh: '伊斯蘭馬巴德', z: ['伊斯蘭瑪巴德', '伊斯蘭堡'] },
  'Karachi': { z: ['卡拉奇', '喀拉奇'] },
  'Peshawar': { zh: '白夏瓦', z: ['柏夏瓦', '白沙瓦'] },
  'Chennai': { zh: '清奈', z: ['欽奈', '金奈'] },
  'Bengaluru': { a: ['bangalore'], z: ['班加羅爾'] },
  'Chattogram': { a: ['chittagong'], zh: '吉大港' },
  'Naypyidaw': { a: ['naypyitaw', 'nay pyi taw'], z: ['內比都', '奈比都'] },
  'Yangon': { a: ['rangoon'] },
  'Mandalay': { z: ['瓦城'] },
  'Ho Chi Minh City': { a: ['saigon', 'ho chi minh'], z: ['西貢'] },
  'Tbilisi': { z: ['第比利斯'] },
  'Yerevan': { z: ['埃里溫'] },
  'Nairobi': { z: ['內羅畢'] },
  'Mogadishu': { z: ['摩加迪沙'] },
  'Addis Ababa': { z: ['亞的斯亞貝巴', '阿迪斯阿貝巴'] },
  'Kinshasa': { z: ['金沙薩'] },
  'Goma': { zh: '哥馬', z: ['戈馬'] },
  'Caracas': { z: ['加拉加斯'] },
  'Montréal': { n: 'Montreal', zh: '蒙特婁', z: ['蒙特利爾'] },
  'Sydney': { z: ['悉尼'] },
  'Wellington': { z: ['惠靈頓'] },
  'Canberra': { z: ['堪培拉'] },
  'San Francisco': { z: ['三藩市'] },
  'New Orleans': { zh: '紐奧良', z: ['新奧爾良'] },
  'København': { n: 'Copenhagen', a: ['kobenhavn'] },
  'Nur-Sultan': { n: 'Astana', a: ['nur-sultan', 'nursultan'], zh: '阿斯塔納', z: ['努爾蘇丹'] },
  'Banghazi': { n: 'Benghazi', a: ['banghazi'] },
  'Misrata': { a: ['misratah', 'misurata'] },
  'Bur Said': { n: 'Port Said', a: ['bur said'] },
  'Shenyeng': { n: 'Shenyang' },
  'Xian': { n: "Xi'an", a: ['xian'] },
  'Andorra': { n: 'Andorra la Vella', zh: '安道爾城', z: ['老安道爾'] },
  'Bandjarmasin': { n: 'Banjarmasin' },
  'Vishakhapatnam': { n: 'Visakhapatnam', a: ['vishakhapatnam', 'vizag'] },
  'Qaraghandy': { n: 'Karaganda', a: ['qaraghandy'] },
  'Ft. Worth': { n: 'Fort Worth', a: ['ft. worth'] },
  'St. Paul': { a: ['saint paul'] },
  'St. Petersburg': { a: ['saint petersburg', 'st petersburg'] },
  'Jullundur': { n: 'Jalandhar' }, 'Sholapur': { n: 'Solapur' }, 'Nasik': { n: 'Nashik' },
  'Huaiyin': { n: "Huai'an", a: ['huaian'] },
  'Archangel': { n: 'Arkhangelsk', a: ['archangel'] },
  'Rostov': { n: 'Rostov-on-Don', a: ['rostov'] },
  'Port-of-Spain': { n: 'Port of Spain', a: ['port-of-spain'] },
  'Ulaanbaatar': { a: ['ulan bator'] },
  'Hami': { zh: '哈密' }, 'Shache': { zh: '莎車' },
  'Padang': { zh: '巴東' },
  'Luxor': { zh: '路克索', z: ['盧克索', '樂蜀'] },
  'Riga': { zh: '里加', z: ['裏加'] },
  'Frankfurt': { zh: '法蘭克福' },
  'Santiago|CL': { zh: '聖地牙哥', z: ['聖地亞哥'] },
  'Santiago de Cuba': { zh: '古巴聖地牙哥' },
  'Tucumán': { zh: '圖庫曼' },
  'Mexico City': { z: ['墨西哥市'] },
  'Istanbul': { z: ['伊斯坦布爾'] },
  'Barcelona': { z: ['巴塞羅那'] },
  'Naples': { z: ['那不勒斯'] },
  'Turin': { z: ['都靈'] },
  'Birmingham': { z: ['伯明翰'] },
  'Houston': { z: ['休斯頓'] },
  'Khabarovsk': { z: ['哈巴羅夫斯克'] },
  'Vladivostok': { z: ['符拉迪沃斯托克'] },
  'Dar es Salaam': { z: ['沙蘭港', '達累斯薩拉姆'] },
  'Abidjan': { z: ['阿比讓'] },
  'Lagos': { z: ['拉各斯'] },
  'Abuja': { z: ['阿布賈'] },
  'Johannesburg': { z: ['約翰內斯堡'] },
  'Pretoria': { z: ['比勒陀利亞'] },
  'Belgrade': { z: ['貝爾格萊德'] },
  'Sarajevo': { z: ['薩拉熱窩'] },
  'Nicosia': { z: ['尼科西亞'] },
  'Muscat': { z: ['馬斯開特'] },
  'Niamey': { z: ['尼亞美'] },
  "N'Djamena": { a: ['ndjamena'], z: ['恩加美納'] },
  'Kampala': { z: ['坎帕拉'] },
  'Kigali': { z: ['基加利'] },
  'Lusaka': { z: ['盧薩卡'] },
  'Maputo': { z: ['馬布多'] },
  'Colombo': { z: ['科倫坡'] },
  'Port Moresby': { z: ['摩斯比港'] },
  'Kingstown': { zh: '金石城', z: ['金斯敦'] },
  'San Marino': { zh: '聖馬利諾', z: ['聖馬力諾'] },
  'Timbuktu': { zh: '廷巴克圖', z: ['通布圖'] },
  // NE NAME_ZHT values that are in simplified characters
  'Palikir': { zh: '帕利基爾' }, 'Funafuti': { zh: '富納富提' }, 'Bir Lehlou': { zh: '比爾拉赫盧' }, 'Zamboanga': { zh: '三寶顏' },
  'Dodoma': { zh: '杜篤馬', z: ['多多馬'] }, 'Arusha': { zh: '阿魯沙' }, 'Bridgetown': { zh: '橋鎮', z: ['布里奇頓'] },
  'Annaba': { zh: '安納巴' }, 'Porto-Novo': { zh: '波多諾伏' }, 'Bujumbura': { zh: '布松布拉', z: ['布瓊布拉'] },
  'Basseterre': { zh: '巴士地', z: ['巴斯特爾'] }, "Saint George's": { zh: '聖喬治' }, 'Manama': { zh: '麥納瑪', z: ['麥納麥'] },
  'Georgetown': { zh: '喬治城', z: ['喬治敦'] }, 'Zanzibar': { zh: '尚吉巴', z: ['桑給巴爾'] }, 'Maseru': { zh: '馬賽魯', z: ['馬塞盧'] },
  'Yamoussoukro': { zh: '雅穆索戈', z: ['亞穆蘇克羅'] }, 'Bandar Seri Begawan': { zh: '斯里巴加灣市', z: ['斯里巴卡旺'] },
  'Yaoundé': { zh: '雅恩德', z: ['雅溫得'] }, "Nuku'alofa": { zh: '努瓜婁發', z: ['努庫阿洛法'] }, 'São Tomé': { zh: '聖多美' },
  'San Juan': { zh: '聖胡安' }, 'Chimbote': { zh: '欽博特' },
};

// zh names ending in 市 where the 市 is part of the name (not an admin suffix to strip).
const KEEP_SHI = new Set(['胡志明市', '喬治市', '美景市', '自由市', '東方市', '斯里巴加灣市']);
// zh city names kept for display but NOT offered for matching (collide with common words / people / places in Taiwan news).
const ZH_MATCH_BLOCK = new Set([
  '松山', '高知', '宮崎', '大田', '大慶', '和田', '安康', '南陽', '長春', '漢堡', '馬賽', '伯斯', '巴里', '卡利', '貝拉',
  '比索', '萬博', '伯恩', '瓦里', '萊昂', '雷諾', '海防', '自由市', '東方市', '加奧', '新港', '萬象', '大同', '中山', '朝陽', '開封',
]);
// English city names NOT offered for matching (common words / personal names).
const EN_MATCH_BLOCK = new Set(['male', 'victoria', 'hamilton', 'stanley', 'douglas', 'georgetown', 'leon']);

// Newsworthy places below the population threshold that ARE in the NE 50m file (by NE NAME|ISO2).
const EXTRA_NE = new Set(['El Fasher|SD', 'Geneina|SD', 'Goma|CD', 'Mekele|ET', 'Grozny|RU', 'Sittwe|MM', 'Timbuktu|ML', 'Malakal|SS',
  'Ramallah|PS', 'Lhasa|CN', 'Sinuiju|KP', 'Zhytomyr|UA']);

// Newsworthy places missing from the NE 50m file entirely (coordinates rounded to 2 decimals, pop approximate).
// [name, zh, lat, lon, iso2, pop, extra zh names, extra english aliases]
const HAND_CITIES = [
  // Taiwan
  ['New Taipei', '新北', 25.01, 121.46, 'TW', 4000000, ['新北市'], []],
  ['Taoyuan', '桃園', 24.99, 121.3, 'TW', 2300000, [], []],
  ['Tainan', '臺南', 22.99, 120.21, 'TW', 1860000, [], []],
  ['Hsinchu', '新竹', 24.8, 120.97, 'TW', 450000, [], []],
  ['Keelung', '基隆', 25.13, 121.74, 'TW', 360000, [], []],
  ['Chiayi', '嘉義', 23.48, 120.45, 'TW', 265000, [], []],
  ['Pingtung', '屏東', 22.67, 120.49, 'TW', 195000, [], []],
  ['Hualien', '花蓮', 23.98, 121.6, 'TW', 100000, [], []],
  ['Taitung', '臺東', 22.76, 121.14, 'TW', 105000, [], []],
  ['Yilan', '宜蘭', 24.75, 121.75, 'TW', 95000, [], []],
  ['Kinmen', '金門', 24.44, 118.33, 'TW', 140000, [], ['quemoy']],
  ['Matsu', '馬祖', 26.15, 119.93, 'TW', 13000, [], []],
  ['Penghu', '澎湖', 23.57, 119.58, 'TW', 105000, [], ['pescadores']],
  // Ukraine / Russia
  ['Zaporizhzhia', '札波羅熱', 47.84, 35.14, 'UA', 710000, ['扎波羅熱', '札波羅結'], ['zaporizhia', 'zaporizhzhya', 'zaporozhye']],
  ['Kherson', '赫爾松', 46.64, 32.61, 'UA', 280000, [], []],
  ['Mariupol', '馬立波', 47.1, 37.55, 'UA', 430000, ['馬里烏波爾'], []],
  ['Mykolaiv', '尼古拉耶夫', 46.97, 32.0, 'UA', 470000, ['米科萊夫', '尼可拉耶夫'], ['mykolayiv', 'nikolaev']],
  ['Sumy', '蘇米', 50.91, 34.8, 'UA', 260000, ['蘇梅'], []],
  ['Luhansk', '盧甘斯克', 48.57, 39.31, 'UA', 400000, ['盧漢斯克'], ['lugansk']],
  ['Kramatorsk', '克拉莫托斯克', 48.72, 37.56, 'UA', 150000, ['克拉馬托爾斯克'], []],
  ['Pokrovsk', '波克羅夫斯克', 48.28, 37.18, 'UA', 60000, [], []],
  ['Bakhmut', '巴赫姆特', 48.59, 38.0, 'UA', 70000, ['巴赫穆特'], []],
  ['Chernihiv', '車尼希夫', 51.49, 31.29, 'UA', 285000, ['切爾尼戈夫'], []],
  ['Kryvyi Rih', '克里維里赫', 47.91, 33.39, 'UA', 610000, [], ['kryvyy rih', 'krivoy rog']],
  ['Simferopol', '辛費羅波爾', 44.95, 34.1, 'UA', 340000, [], []],
  ['Chornobyl', '車諾比', 51.27, 30.22, 'UA', 1000, ['切爾諾貝利'], ['chernobyl']],
  ['Kursk', '庫斯克', 51.73, 36.19, 'RU', 440000, ['庫爾斯克'], []],
  ['Belgorod', '別爾哥羅德', 50.6, 36.59, 'RU', 390000, ['貝爾哥羅德'], []],
  // Middle East
  ['Rafah', '拉法', 31.29, 34.25, 'PS', 170000, [], []],
  ['Khan Younis', '汗尤尼斯', 31.34, 34.3, 'PS', 200000, ['甘尤尼斯'], ['khan yunis']],
  ['Haifa', '海法', 32.79, 34.99, 'IL', 285000, [], []],
  ['Homs', '荷姆斯', 34.73, 36.72, 'SY', 650000, ['霍姆斯'], []],
  ['Idlib', '伊德利布', 35.93, 36.63, 'SY', 165000, [], []],
  ['Latakia', '拉塔基亞', 35.52, 35.78, 'SY', 380000, [], []],
  ['Hodeidah', '荷台達', 14.8, 42.95, 'YE', 600000, [], ['hodeida', 'hudaydah', 'al hudaydah']],
  ['Erbil', '艾比爾', 36.19, 44.01, 'IQ', 880000, ['埃爾比勒', '阿比爾'], ['irbil', 'arbil']],
  ['Qom', '庫姆', 34.64, 50.88, 'IR', 1200000, [], []],
  ['Natanz', '納坦茲', 33.51, 51.92, 'IR', 14000, [], []],
  ['Bushehr', '布什爾', 28.97, 50.84, 'IR', 220000, [], []],
  // Africa
  ['Wad Madani', '瓦德梅達尼', 14.4, 33.52, 'SD', 345000, ['瓦德馬達尼'], ['wad medani']],
  ['Bukavu', '布卡武', -2.51, 28.86, 'CD', 870000, [], []],
];

// Phrases a headline matcher should blank out BEFORE looking for place names (they contain a place name but are not about that place).
const IGNORE_EN = [
  'new york times', 'new york post', 'washington post', 'washington state', 'los angeles times', 'times of israel', 'jerusalem post',
  'moscow times', 'kyiv independent', 'kyiv post', 'south china morning post', 'times of india', 'japan times', 'korea herald',
  'korea times', 'taipei times', 'china daily', 'voice of america', 'radio free asia', 'radio free europe',
  'bank of america', 'bank of china', 'bank of japan', 'bank of england', 'bank of korea', 'air india', 'air china', 'air france',
  'china airlines', 'china steel', 'american airlines', 'turkish airlines', 'british airways',
  'new mexico', 'new jersey', 'new england', 'new south wales', 'indian ocean', 'south china sea', 'east china sea', 'sea of japan',
  'gulf of mexico', 'latin america', 'latin american', 'south america', 'south american', 'north america', 'north american',
  'central america', 'central american', 'native american', 'african american', 'asian american', 'american indian',
  'guinea pig', 'georgia tech', 'french open', 'australian open', 'french fries', 'russian roulette',
  'michael jordan', 'air jordan', 'paris agreement', 'paris hilton', 'geneva convention', 'geneva conventions', 'rome statute',
  'oslo accords', 'minsk agreements', 'kyoto protocol', 'stockholm syndrome', 'alexandria ocasio-cortez', 'panama papers',
  'queen victoria', 'lake victoria', 'morgan stanley',
];
const IGNORE_ZH = [
  // media / organisations
  '紐約時報', '紐約郵報', '華盛頓郵報', '洛杉磯時報', '以色列時報', '耶路撒冷郵報', '莫斯科時報', '基輔獨立報', '基輔郵報', '南華早報',
  '中國時報', '中國日報', '臺北時報', '台北時報', '日本經濟新聞', '日本放送協會', '日本時報', '朝鮮日報', '韓國先驅報', '韓國時報',
  '印度時報', '印度斯坦時報', '美國之音', '德國之聲', '英國廣播公司', '英國金融時報', '英國衛報', '法國國際廣播電台', '法國世界報',
  '俄羅斯衛星通訊社', '今日俄羅斯', '美國有線電視新聞網', '美國全國廣播公司', '美國廣播公司', '澳洲廣播公司', '加拿大廣播公司',
  '哥倫比亞廣播', '哥倫比亞大學', '哥倫比亞特區', '英屬哥倫比亞',
  // Taiwan organisations / people with 中國 / 韓國 in the name
  '中國信託', '中國石油', '中國鋼鐵', '中國國民黨', '中國醫藥大學', '中國文化大學', '中國科技大學', '中國電視公司', '中國廣播公司',
  '中國輸出入銀行', '中國人壽', '中國附醫', '中國醫', '中國青年救國團', '韓國瑜',
  // words that merely contain a country name
  '發展中國家', '開發中國家', '其中國', '高中國', '台中國', '臺中國', '集中國', '歐美國家', '北美國家', '南美國家', '拉美國家', '英美國家',
  '海地震', '海地區', '海地帶', '海地鐵', '海地方', '海地形', '海地殼', '海地質', '海地層', '海地面', '海地產',
  '印度洋', '內蒙古', '內蒙', '朝鮮半島', '朝鮮族', '朝鮮王朝', '以軍事', '古巴比倫', '阿曼達', '理查德', '東加勒比', '屏東加', '台東加', '臺東加',
  '汶萊蘇丹', '柔佛蘇丹', '喬治亞州', '華盛頓州', '維多利亞港', '維多利亞州', '維多利亞湖', '維多利亞女王',
  '日本腦炎', '德國麻疹', '西班牙流感', '義大利麵', '法國麵包', '土耳其冰淇淋', '荷蘭豆', '美國隊長', '香港腳', '中國結',
  '拉法葉', '賈伯斯', '馬賽克', '漢堡王',
  // Taipei street / station names that are Chinese city names
  '青島東路', '青島西路', '濟南路', '南京東路', '南京西路', '南京復興', '南京三民', '松江南京', '重慶南路', '重慶北路', '杭州南路', '杭州北路',
  '吉林路', '天津街', '廈門街', '福州街', '寧波西街', '寧波東街', '西寧南路', '西寧北路', '成都路', '昆明街', '貴陽街', '哈爾濱街',
  '太原路', '鄭州路', '蘭州街', '西安街', '徐州路', '桂林路', '泉州街', '汕頭街', '廣州街', '南昌路', '南昌街', '長沙街', '溫州街', '南寧路',
];

// ───────────────────────── geometry ─────────────────────────
function ringArea2(ring) { // twice the signed area
  let a = 0;
  for (let i = 0, n = ring.length - 1; i < n; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return a;
}
function simplifyRing(ring, dec) {
  const k = Math.pow(10, dec);
  const out = [];
  for (const pt of ring) {
    const x = Math.round(pt[0] * k) / k, y = Math.round(pt[1] * k) / k;
    const last = out[out.length - 1];
    if (!last || last[0] !== x || last[1] !== y) out.push([x, y]);
  }
  if (out.length && (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1])) out.push([out[0][0], out[0][1]]);
  if (out.length < 4 || ringArea2(out) === 0) return null;
  return out;
}
function simplifyGeometry(geom, dec, stats) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  const out = [];
  for (const poly of polys) {
    const outer = simplifyRing(poly[0], dec);
    if (!outer) { if (stats) stats.polysDropped++; continue; }
    const rings = [outer];
    for (let i = 1; i < poly.length; i++) {
      const h = simplifyRing(poly[i], dec);
      if (h) rings.push(h); else if (stats) stats.holesDropped++;
    }
    out.push(rings);
  }
  if (!out.length) return null;
  return out.length === 1 ? { type: 'Polygon', coordinates: out[0] } : { type: 'MultiPolygon', coordinates: out };
}

// ───────────────────────── names ─────────────────────────
function nameVariants(raw) {
  // -> lowercase candidate names from one NE field value
  const out = [];
  let s = clean(raw);
  if (!s) return out;
  s = s.replace(/\s*\([^)]*\)/g, '');           // drop parentheticals: "Sint Maarten (Dutch part)"
  for (let part of s.split(/\s+\/\s+|\|/)) {      // "Falkland Islands / Malvinas"
    part = clean(part).toLowerCase().replace(/^the\s+/, '');
    if (!part || part.includes('.') || part.includes(',')) continue; // abbreviations ("dem. rep. korea") and "x, y" forms
    out.push(part);
  }
  return out;
}
function ciaVariants(raw) {
  // NAME_CIAWF: "Korea, South" -> "south korea"; "Holy See (Vatican City)" -> both
  const out = [];
  const s = clean(raw);
  if (!s) return out;
  const m = s.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  const parts = m ? [m[1], m[2]] : [s];
  for (const p of parts) {
    const bits = p.split(',').map(clean);
    if (bits.length === 1) out.push(...nameVariants(bits[0]));
    else if (bits.length === 2) out.push(...nameVariants(bits[1] + ' ' + bits[0]));
  }
  return out;
}
function withFolded(list) {
  const out = [];
  for (const n of list) { out.push(n); const f = fold(n); if (f !== n) out.push(f); }
  return uniq(out);
}

// ───────────────────────── main ─────────────────────────
async function main() {
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(path.join(CACHE, '.gitignore'), '*\n'); // downloaded sources: never commit
  console.log('Sources:');
  const [neCountries, nePlaces, mledoze] = await Promise.all([loadJson(SOURCES.countries), loadJson(SOURCES.places), loadJson(SOURCES.demonyms)]);

  // ── countries ──
  const demByIso3 = new Map();
  for (const c of mledoze) {
    const e = c.demonyms && c.demonyms.eng;
    if (!e) continue;
    const list = [];
    for (const v of [e.m, e.f]) for (const part of clean(v).split(/\s*,\s*|\s+or\s+/)) if (part) list.push(part.toLowerCase());
    demByIso3.set(c.cca3 === 'UNK' ? 'XKX' : c.cca3, uniq(list));
  }

  const countries = [];
  const geoStats = { polysDropped: 0, holesDropped: 0, fallback: [] };
  const features = [];
  for (const f of neCountries.features) {
    const p = f.properties;
    const a3 = p.ADM0_A3;
    const fix = CODE_FIX[a3] || {};
    const pick = (key, re, ...cands) => (key in fix ? fix[key] : (cands.find((v) => ok(v) && re.test(v)) || '')); // NE has ISO_A2 'CN-TW' for Taiwan
    const iso2 = pick('iso2', /^[A-Z]{2}$/, p.ISO_A2, p.ISO_A2_EH);
    const iso3 = pick('iso3', /^[A-Z]{3}$/, p.ISO_A3, p.ISO_A3_EH);
    const fips = pick('fips', /^[A-Z]{2}$/, p.FIPS_10);

    let name = NAME_FIX[a3] || clean(p.NAME);
    if (name.includes('.') && !NAME_FIX[a3]) name = clean(p.NAME_LONG) || clean(p.ADMIN);
    const zh = ZH_FIX[a3] || clean(p.NAME_ZHT);

    // names
    let names = [];
    for (const k of ['NAME', 'NAME_LONG', 'ADMIN', 'BRK_NAME', 'FORMAL_EN', 'NAME_EN', 'NAME_ALT']) names.push(...nameVariants(p[k]));
    names.push(...ciaVariants(p.NAME_CIAWF));
    names.push(name.toLowerCase());
    names.push(...(NAME_ADD[a3] || []));
    const rm = new Set(NAME_REMOVE[a3] || []);
    names = withFolded(uniq(names.map((n) => n.replace(/[’‘]/g, "'")))).filter((n) => !rm.has(n) && n.length >= 2);

    // demonyms
    const nameSet = new Set(names);
    const hand = DEMONYM_ADD[a3] || [];
    let demonyms = withFolded(uniq([...hand, ...(demByIso3.get(iso3) || [])])).filter((d) => !nameSet.has(d) && d !== 'korean');

    // zh names
    const zhNames = taiVariants(uniq([zh, ...(ZH_ADD[a3] || []), clean(p.NAME_ZHT)]));

    countries.push({
      id: a3, iso2, iso3, fips, name, zh,
      lat: r2(p.LABEL_Y), lon: r2(p.LABEL_X),
      capital: '', capLat: null, capLon: null,
      names, demonyms, zhNames,
      _pop: Number(p.POP_EST) || 0, _hand: new Set(hand),
    });

    // geometry
    let geom = simplifyGeometry(f.geometry, 2, geoStats);
    if (!geom) { geom = simplifyGeometry(f.geometry, 3, null) || simplifyGeometry(f.geometry, 5, null); geoStats.fallback.push(a3); }
    features.push({ type: 'Feature', id: a3, properties: { iso2, iso3, fips, name, zh }, geometry: geom });
  }

  // demonym collisions: hand-assigned owner wins, otherwise the most populous country keeps it
  const demOwners = new Map();
  for (const c of countries) for (const d of c.demonyms) (demOwners.get(d) || demOwners.set(d, []).get(d)).push(c);
  for (const [d, owners] of demOwners) {
    if (owners.length < 2) continue;
    const handOwners = owners.filter((c) => c._hand.has(d));
    const pool = handOwners.length ? handOwners : owners;
    const keep = pool.reduce((a, b) => (b._pop > a._pop ? b : a));
    for (const c of owners) if (c !== keep) c.demonyms = c.demonyms.filter((x) => x !== d);
  }

  const byA3 = new Map(countries.map((c) => [c.id, c]));
  const countryZh = new Map();   // zh name -> country id
  for (const c of countries) for (const z of c.zhNames) if (!countryZh.has(z)) countryZh.set(z, c.id);
  const countryEn = new Map();
  for (const c of countries) for (const n of c.names) if (!countryEn.has(n)) countryEn.set(n, c.id);

  // ── cities ──
  const places = nePlaces.features.map((f) => {
    const p = f.properties;
    const a3 = PLACE_A3_FIX[p.ADM0_A3] || p.ADM0_A3;
    return { p, a3, name: clean(p.NAME), lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], pop: Number(p.POP_MAX) || 0, cls: p.FEATURECLA };
  });

  // primary capital per country
  const capitalOf = new Map(); // a3 -> place
  const byCountry = new Map();
  for (const pl of places) (byCountry.get(pl.a3) || byCountry.set(pl.a3, []).get(pl.a3)).push(pl);
  for (const c of countries) {
    const list = byCountry.get(c.id) || [];
    const want = CAPITAL_PICK[c.id];
    let cand = want ? list.filter((pl) => pl.name === want) : [];
    if (!cand.length) cand = list.filter((pl) => pl.cls === 'Admin-0 capital' && Number(pl.p.ADM0CAP) === 1);
    if (!cand.length) cand = list.filter((pl) => pl.cls === 'Admin-0 capital');
    if (!cand.length) cand = list.filter((pl) => pl.cls === 'Admin-0 region capital');
    if (cand.length) {
      const best = cand.reduce((a, b) => (b.pop > a.pop ? b : a));
      capitalOf.set(c.id, best);
    }
  }
  const capitalPlaces = new Set(capitalOf.values());

  const cities = [];
  const seenCity = new Set();
  for (const pl of places) {
    const p = pl.p;
    const country = byA3.get(pl.a3);
    const iso2 = country ? (country.iso2 || CITY_ISO2_FALLBACK[pl.a3] || '') : (ok(p.ISO_A2) ? p.ISO_A2 : '');
    const isCapital = capitalPlaces.has(pl);
    const keep = isCapital || /^Admin-0 capital/.test(pl.cls) || pl.pop >= CITY_MIN_POP || EXTRA_NE.has(pl.name + '|' + iso2);
    if (!keep || pl.cls === 'Scientific station') continue;

    const fx = CITY_FIX[pl.name + '|' + iso2] || CITY_FIX[pl.name] || {};
    const name = fx.n || fold(pl.name);

    // english names for matching
    let names = withFolded(uniq([name.toLowerCase(), pl.name.toLowerCase(), clean(p.NAMEASCII).toLowerCase(), ...(fx.a || [])]));
    // drop blocked words, and any country name unless the city really is called that and lies in that country (Singapore, Djibouti...)
    names = names.filter((n) => n.length >= 3 && !/[\u0300-\u036f]/.test(n) && !EN_MATCH_BLOCK.has(fold(n)) &&
      !(countryEn.has(n) && (countryEn.get(n) !== pl.a3 || fold(n) !== fold(name.toLowerCase()))));

    // zh
    const rawZh = clean(p.NAME_ZHT);
    let zh = fx.zh || rawZh;
    const full = zh;
    zh = zh.replace(/(廣域市|特別市|直轄市)$/, '');
    if (zh.length >= 3 && zh.endsWith('市') && !KEEP_SHI.has(zh)) zh = zh.slice(0, -1);
    if (zh !== full && countryZh.has(zh)) zh = full;              // "瓜地馬拉市" must not collapse into the country name
    let zhNames = taiVariants(uniq([zh, ...(fx.z || [])]));
    zhNames = zhNames.filter((z) => z.length >= 2 && !ZH_MATCH_BLOCK.has(z) && !(countryZh.has(z) && countryZh.get(z) !== pl.a3));

    const key = name.toLowerCase() + '|' + iso2 + '|' + r2(pl.lat) + '|' + r2(pl.lon);
    if (seenCity.has(key)) continue;
    seenCity.add(key);
    cities.push({ name, zh, lat: r2(pl.lat), lon: r2(pl.lon), iso2, pop: Math.round(pl.pop), capital: isCapital && !!country && !!country.iso2, zhNames, names, _pl: pl });
  }
  const haveCity = new Set(cities.map((c) => c.name.toLowerCase() + '|' + c.iso2));
  for (const [name, zh, lat, lon, iso2, pop, zx, ax] of HAND_CITIES) {
    if (haveCity.has(name.toLowerCase() + '|' + iso2)) continue;
    const zhNames = taiVariants(uniq([zh, ...zx])).filter((z) => !ZH_MATCH_BLOCK.has(z));
    cities.push({ name, zh, lat, lon, iso2, pop, capital: false, zhNames, names: withFolded(uniq([name.toLowerCase(), ...ax])) });
  }
  cities.sort((a, b) => b.pop - a.pop || a.name.localeCompare(b.name));

  // capital fields on countries
  const cityByPlace = new Map(cities.filter((c) => c._pl).map((c) => [c._pl, c]));
  for (const c of countries) {
    const pl = capitalOf.get(c.id);
    if (pl && cityByPlace.has(pl)) {
      const city = cityByPlace.get(pl);
      c.capital = city.name; c.capLat = city.lat; c.capLon = city.lon;
    } else if (HAND_CAPITALS[c.id]) {
      [c.capital, c.capLat, c.capLon] = HAND_CAPITALS[c.id];
    }
  }

  // ── sanity checks ──
  const warn = [];
  for (const key of ['iso2', 'iso3', 'fips']) {
    const seen = new Map();
    for (const c of countries) {
      if (!c[key]) continue;
      if (seen.has(c[key])) warn.push('duplicate ' + key + ' ' + c[key] + ': ' + seen.get(c[key]) + ' / ' + c.id);
      seen.set(c[key], c.id);
    }
  }
  const iso2Set = new Set(countries.map((c) => c.iso2).filter(Boolean));
  for (const [k, v] of Object.entries(FIPS_ALIASES)) if (!iso2Set.has(v)) warn.push('fipsAliases ' + k + ' -> unknown iso2 ' + v);
  for (const c of cities) if (c.iso2 && !iso2Set.has(c.iso2)) warn.push('city ' + c.name + ' has iso2 ' + c.iso2 + ' with no country entry');
  for (const f of features) if (!f.geometry) warn.push('no geometry for ' + f.id);

  // ── write ──
  countries.sort((a, b) => a.name.localeCompare(b.name));
  features.sort((a, b) => a.properties.name.localeCompare(b.properties.name));
  const strip = (o) => { const out = {}; for (const k of Object.keys(o)) if (k[0] !== '_') out[k] = o[k]; return out; };
  const lines = (arr) => '[\n' + arr.map((o) => JSON.stringify(o)).join(',\n') + '\n]';

  const geojson = '{"type":"FeatureCollection","features":' + lines(features) + '}\n';
  const gaz = '{\n"countries":' + lines(countries.map(strip)) +
    ',\n"cities":' + lines(cities.map(strip)) +
    ',\n"fipsAliases":' + JSON.stringify(FIPS_ALIASES) +
    ',\n"ignorePhrases":' + JSON.stringify({ en: IGNORE_EN, zh: IGNORE_ZH }) + '\n}\n';
  JSON.parse(geojson); JSON.parse(gaz); // must round-trip
  fs.writeFileSync(path.join(DATA, 'countries.geojson'), geojson);
  fs.writeFileSync(path.join(DATA, 'gazetteer.json'), gaz);

  // ── report ──
  const kb = (s) => (Buffer.byteLength(s) / 1024).toFixed(0) + ' KB';
  const miss = (k) => countries.filter((c) => !c[k]).map((c) => c.id + ' ' + c.name);
  console.log('\nWrote:');
  console.log('  data/countries.geojson  ' + kb(geojson) + '  ' + features.length + ' features');
  console.log('  data/gazetteer.json     ' + kb(gaz) + '  ' + countries.length + ' countries, ' + cities.length + ' cities (' + cities.filter((c) => c.capital).length + ' capitals)');
  console.log('Geometry: ' + geoStats.polysDropped + ' tiny polygons and ' + geoStats.holesDropped + ' holes collapsed by rounding' +
    (geoStats.fallback.length ? '; kept at finer precision: ' + geoStats.fallback.join(', ') : ''));
  for (const k of ['iso2', 'iso3', 'fips', 'zh', 'capital']) { const m = miss(k); console.log('Missing ' + k + ': ' + m.length + (m.length ? '  [' + m.join('; ') + ']' : '')); }
  console.log('Cities without zh: ' + cities.filter((c) => !c.zh).length + ', without zhNames: ' + cities.filter((c) => !c.zhNames.length).length);
  if (warn.length) { console.log('\nWARNINGS:'); for (const w of warn) console.log('  ' + w); }
}

main().catch((e) => { console.error('build-geo failed: ' + (e && e.stack || e)); process.exit(1); });
