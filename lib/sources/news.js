'use strict';
// World-news headlines from public RSS feeds, located by the place names
// they mention and sorted into rough categories by keyword.

const { fetchText, log, hash, clip, stripHtml, decodeEntities, safeUrl } = require('../util');
const store = require('../store');
const geo = require('../geo');

const FEEDS = [
  { name: 'BBC', lang: 'en', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { name: 'Al Jazeera', lang: 'en', url: 'https://www.aljazeera.com/xml/rss/all.xml' },
  { name: 'The Guardian', lang: 'en', url: 'https://www.theguardian.com/world/rss' },
  { name: 'NYT', lang: 'en', url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml' },
  { name: 'DW', lang: 'en', url: 'https://rss.dw.com/rdf/rss-en-world' },
  { name: 'France 24', lang: 'en', url: 'https://www.france24.com/en/rss' },
  { name: 'NPR', lang: 'en', url: 'https://feeds.npr.org/1004/rss.xml' },
  { name: '中央社', lang: 'zh', url: 'https://feeds.feedburner.com/rsscna/intworld' },
  { name: '自由時報', lang: 'zh', url: 'https://news.ltn.com.tw/rss/world.xml' },
  { name: 'BBC 中文', lang: 'zh', url: 'https://feeds.bbci.co.uk/zhongwen/trad/rss.xml' },
  { name: 'DW 中文', lang: 'zh', url: 'https://rss.dw.com/rdf/rss-chi-all' },
  { name: 'RFI 中文', lang: 'zh', url: 'https://www.rfi.fr/tw/rss' },
];

const KEEP_MS = 48 * 3600 * 1000;

const RULES = [
  ['conflict', /\b(war|wars|attack|attacks|attacked|strike|strikes|airstrikes?|missiles?|drones?|shelling|shelled|troops|killed|kills|bomb|bombs|bombing|bombed|explosion|blast|gunmen|gunman|militants?|rebels?|ceasefire|truce|invasion|invades?|offensive|hostages?|terror|terrorist|clash|clashes|insurgents?|warship|blockade|coup|massacre|frontline|artillery|air raid|raid|siege|assassinat\w+|shooting|shot dead|jihadist|military operation)\b/i,
    /戰爭|戰事|開戰|攻擊|襲擊|空襲|飛彈|導彈|無人機|砲擊|炮擊|轟炸|爆炸|停火|人質|恐攻|恐怖|衝突|政變|封鎖|開火|槍擊|交火|軍演|入侵|屠殺|暗殺|武裝|擊落|喪生於|遇襲/],
  ['disaster', /\b(earthquake|quake|tsunami|floods?|flooding|storm|hurricane|typhoon|cyclone|wildfires?|bushfires?|eruption|erupts?|volcano|landslide|mudslide|drought|heatwave|heat wave|blizzard|tornado|plane crash|crash|crashes|derail\w*|collapse[sd]?|capsiz\w+|shipwreck|avalanche|stampede|deadly fire|blaze)\b/i,
    /地震|海嘯|洪水|洪災|水災|颱風|颶風|氣旋|野火|山火|火山|土石流|山崩|乾旱|熱浪|暴風雪|龍捲風|墜機|空難|出軌|倒塌|翻覆|沉沒|雪崩|踩踏|火災|大火|暴雨|寒流|暴雪/],
  ['health', /\b(virus|outbreak|pandemic|epidemic|vaccine|vaccines|disease|cholera|ebola|measles|bird flu|mpox|famine|malnutrition|who warns)\b/i,
    /疫情|病毒|疫苗|流感|霍亂|伊波拉|麻疹|禽流感|猴痘|饑荒|傳染病|世衛/],
  ['politics', /\b(election|elections|vote|votes|voting|ballot|president|prime minister|parliament|referendum|impeach\w*|resigns?|resignation|sworn in|cabinet|opposition|protests?|protesters|sanctions?|summit|treaty|talks|diplomats?|diplomatic|ambassador|supreme court|senate|congress|coalition|lawmakers|government)\b/i,
    /選舉|大選|投票|總統|總理|首相|國會|議會|內閣|公投|彈劾|辭職|下台|就職|抗議|示威|制裁|峰會|會談|外交|大使|最高法院|參議院|執政|在野|政府/],
  ['economy', /\b(economy|economic|markets?|stocks|shares|inflation|tariffs?|trade|central bank|oil prices?|recession|gdp|interest rates?|currency|debt|imf|exports?|bankruptcy)\b/i,
    /經濟|股市|股價|通膨|關稅|貿易|央行|油價|衰退|利率|匯率|債務|出口|破產|美股|台股|降息|升息/],
  ['science', /\b(nasa|rocket|satellite|spacecraft|space station|moon|mars|artificial intelligence|climate|scientists?|research|discovery|cop\d\d)\b/i,
    /太空|火箭|衛星|登月|火星|人工智慧|氣候|科學家|研究|發現/],
];

// Phrases that contain a conflict word but are about something else.
const NOT_CONFLICT = /\b(heart|panic|asthma|anxiety|shark|bear|dog|cyber) attacks?\b|\b(hunger|rail|train|tube|general|teachers?|doctors?|nurses?|workers?|pilots?|labou?r|transport|writers?|actors?|port|dock) strikes?\b|\bstrikes? (action|ballot|deal|a deal|a balance|gold|back at critics)\b|\bon strike\b|\bculture wars?\b|\btrade wars?\b|\bprice wars?\b|\bwar of words\b|\bphoto ?shoot\b|\bbomb(ed|s)? at the box office\b/gi;

function categorize(input) {
  const text = input.replace(NOT_CONFLICT, ' ');
  for (const [cat, en, zh] of RULES) if (en.test(text) || zh.test(text)) return cat;
  return 'other';
}

const SEV3 = /\b(dozens|hundreds|thousands|scores) (of people )?(killed|dead|die)|\bmassacre\b|\bdeclares war\b|\bstate of emergency\b|\bcoup\b|\bnuclear\b|magnitude [789]|\bat least \d{2,} (people )?(killed|dead)|數十人|數百人|上百人|逾百|上千|宣戰|緊急狀態|政變|核武|核子/i;
const SEV2 = /\b(killed|kills|dead|dies|death toll|deadly|wounded|injured|casualties|evacuat\w+|emergency|breaking)\b|死亡|喪生|罹難|身亡|傷亡|受傷|撤離|快訊|最新/i;

function field(block, tag) {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  if (!m) return '';
  return m[1].replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '').trim();
}

function parseFeed(xml, feed) {
  const items = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks) {
    let title = stripHtml(field(b, 'title'));
    if (!title) continue;
    let link = decodeEntities(field(b, 'link'));
    if (!link) {
      const m = /<link(?![^>]*rel="(?:self|edit|replies)")[^>]*href="([^"]+)"/i.exec(b) || /<link[^>]*href="([^"]+)"/i.exec(b);
      if (m) link = decodeEntities(m[1]);
    }
    link = safeUrl(link);
    if (!link) continue;
    const desc = clip(stripHtml(field(b, 'description') || field(b, 'summary') || field(b, 'content:encoded')), 260);
    const dateStr = field(b, 'pubDate') || field(b, 'dc:date') || field(b, 'published') || field(b, 'updated');
    let time = Date.parse(dateStr);
    if (!Number.isFinite(time)) time = Date.now();
    if (time > Date.now() + 10 * 60 * 1000) time = Date.now();
    if ((feed.lang === 'en' && title.split(/\s+/).length < 4) || title.length < 6) continue; // "Here's the latest."
    title = clip(title, 200);
    items.push({ title, link, desc, time, feed });
  }
  return items;
}

let items = new Map(); // id -> item
let loaded = false;

function init() {
  if (loaded) return;
  loaded = true;
  const saved = store.load('news', null);
  if (saved && Array.isArray(saved)) {
    for (const it of saved) {
      if (/<\/?[a-z]/i.test(it.summary || '')) it.summary = clip(stripHtml(it.summary), 260); // saved before markup was cleaned
      items.set(it.id, it);
    }
  }
}

function toItem(raw) {
  const text = `${raw.title} ${raw.desc}`;
  const g = geo.geotag(raw.title, raw.desc);
  const cat = categorize(text);
  const sev = SEV3.test(text) ? 3 : SEV2.test(text) ? 2 : 1;
  return {
    id: 'n' + hash(raw.link.replace(/[?#].*$/, '')),
    kind: 'news',
    cat,
    title: raw.title,
    summary: raw.desc && raw.desc !== raw.title ? raw.desc : '',
    time: raw.time,
    source: raw.feed.name,
    lang: raw.feed.lang,
    url: raw.link,
    lat: g ? g.lat : null,
    lon: g ? g.lon : null,
    place: g ? (raw.feed.lang === 'zh' ? g.zh : g.place) : '',
    precision: g ? g.precision : '',
    sev,
  };
}

async function run() {
  init();
  const results = await Promise.allSettled(
    FEEDS.map(async (feed) => {
      let xml;
      try {
        xml = await fetchText(feed.url, { timeout: 20000, retries: 1 });
      } catch (e) {
        if (e.status !== 403) throw e;
        // Some sites turn away browser-like agents on their feeds; a plain feed-reader name gets through.
        xml = await fetchText(feed.url, { timeout: 20000, retries: 0, headers: { 'User-Agent': 'GlobalWatchMap/1.0 (personal RSS reader)' } });
      }
      return parseFeed(xml, feed);
    })
  );
  let ok = 0;
  const failed = [];
  const cutoff = Date.now() - KEEP_MS;
  const geoReady = geo.ready();
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') {
      failed.push(FEEDS[i].name);
      return;
    }
    ok++;
    for (const raw of r.value) {
      if (raw.time < cutoff) continue;
      const it = toItem(raw);
      const prev = items.get(it.id);
      // Keep the first-seen time so an edited headline does not jump to the top.
      if (prev) it.time = Math.min(prev.time, it.time);
      items.set(it.id, it);
    }
  });
  if (!ok) throw new Error('all news feeds failed');
  for (const [id, it] of items) if (it.time < cutoff) items.delete(id);
  // Re-run geotagging for cached items once the gazetteer becomes available.
  if (geoReady) {
    for (const it of items.values()) {
      if (it.lat === null && !it.geoTried) {
        const g = geo.geotag(it.title, it.summary);
        it.geoTried = true;
        if (g) Object.assign(it, { lat: g.lat, lon: g.lon, place: it.lang === 'zh' ? g.zh : g.place, precision: g.precision });
      }
    }
  }
  const list = [...items.values()].sort((a, b) => b.time - a.time);
  store.save('news', list);
  if (failed.length) log('news', 'feeds failed:', failed.join(', '));
  return {
    items: list,
    count: list.length,
    note: `${ok}/${FEEDS.length} 個來源` + (failed.length ? `（失敗：${failed.join('、')}）` : ''),
  };
}

module.exports = { id: 'news', label: '國際新聞 RSS', intervalMs: 4 * 60 * 1000, run };
