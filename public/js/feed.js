// The live feed: everything that has a headline, newest first.

import { $, esc, safeHref, timeAgo, CAT, HAZARD, getPref, setPref } from './util.js';

const TABS = [
  { id: 'all', label: '全部', cats: null },
  { id: 'conflict', label: '衝突', cats: ['conflict'] },
  { id: 'disaster', label: '災害', cats: ['disaster'] },
  { id: 'politics', label: '政治外交', cats: ['politics', 'intl'] },
  { id: 'economy', label: '經濟', cats: ['economy'] },
  { id: 'other', label: '其他', cats: ['crime', 'health', 'science', 'culture', 'sports', 'other'] },
];

export class Feed {
  constructor({ onSelect, onFilter }) {
    this.onSelect = onSelect;
    this.onFilter = onFilter;
    this.items = [];
    this.tab = getPref('feedTab', 'all');
    if (!TABS.some((t) => t.id === this.tab)) this.tab = 'all';
    this.query = '';
    this.seen = null; // ids shown at the previous refresh
    this.fresh = new Set();
    this.list = $('#feed-list');
    this.tabs = $('#feed-tabs');
    this.count = $('#feed-count');

    this.tabs.innerHTML = TABS.map((t) => `<button type="button" class="tab" data-tab="${t.id}" aria-pressed="${t.id === this.tab}">${t.label}</button>`).join('');
    this.tabs.addEventListener('click', (e) => {
      const b = e.target.closest('.tab');
      if (!b) return;
      this.tab = b.dataset.tab;
      setPref('feedTab', this.tab);
      for (const x of this.tabs.children) x.setAttribute('aria-pressed', String(x === b));
      this.onFilter(this.cats());
      this.render();
    });
    $('#feed-search').addEventListener('input', (e) => {
      this.query = e.target.value.trim().toLowerCase();
      this.render();
    });
    this.list.addEventListener('click', (e) => {
      if (e.target.closest('a')) return; // let links work
      const row = e.target.closest('.item');
      if (!row) return;
      const it = this.items.find((x) => x.id === row.dataset.id);
      if (!it) return;
      const open = row.classList.toggle('open');
      if (open) for (const other of this.list.querySelectorAll('.item.open')) if (other !== row) other.classList.remove('open');
      if (open) this.onSelect(it);
    });
  }

  cats() {
    const t = TABS.find((x) => x.id === this.tab);
    return t && t.cats ? new Set(t.cats) : null;
  }

  setData(raw) {
    const items = [
      ...(raw.wiki || []),
      ...(raw.news || []),
      ...(raw.quakes || []).filter((q) => q.mag >= 5),
      ...(raw.gdacs || []).filter((g) => g.sev >= 1),
      ...(raw.eonet || []),
    ].sort((a, b) => b.time - a.time);
    const ids = new Set(items.map((i) => i.id));
    this.fresh = new Set();
    // An item is new only if its source already had items last time; a source's first batch is not news.
    const had = this.hadKinds || new Set();
    if (this.seen) for (const it of items) if (!this.seen.has(it.id) && had.has(it.kind === 'news' || it.kind === 'wiki' ? it.kind : 'hazard')) this.fresh.add(it.id);
    this.seen = ids;
    this.hadKinds = new Set(items.map((it) => (it.kind === 'news' || it.kind === 'wiki' ? it.kind : 'hazard')));
    this.items = items;
    this.render();
    return this.fresh.size;
  }

  render() {
    const cats = this.cats();
    const q = this.query;
    const shown = [];
    for (const it of this.items) {
      if (cats && !cats.has(it.cat)) continue;
      if (q && !`${it.title} ${it.summary || ''} ${it.place || ''} ${it.source || ''} ${it.topic || ''}`.toLowerCase().includes(q)) continue;
      shown.push(it);
      if (shown.length >= 250) break;
    }
    const open = this.list.querySelector('.item.open');
    const openId = open ? open.dataset.id : null;
    const html = shown.length ? shown.map((it) => this.row(it, it.id === openId)).join('') : `<div class="empty">${this.items.length ? '沒有符合條件的項目' : '資料載入中…'}</div>`;
    if (html !== this.lastHtml) {
      // Rebuild only when something changed, and put keyboard focus back where it was.
      const active = document.activeElement && this.list.contains(document.activeElement) ? document.activeElement.closest('.item') : null;
      const focusId = active ? active.dataset.id : null;
      const top = this.list.scrollTop;
      this.list.innerHTML = html;
      this.lastHtml = html;
      this.list.scrollTop = top;
      if (focusId) {
        const again = [...this.list.querySelectorAll('.item')].find((el) => el.dataset.id === focusId);
        if (again) again.focus({ preventScroll: true });
      }
    }
    this.count.textContent = shown.length ? `${shown.length} 則` : '';
  }

  row(it, open) {
    const hazard = it.kind !== 'news' && it.kind !== 'wiki';
    const def = hazard ? HAZARD[it.kind] || HAZARD.manmade : CAT[it.cat] || CAT.other;
    const href = safeHref(it.url);
    const when = it.dateOnly ? it.dateOnly.slice(5).replace('-', '/') : timeAgo(it.time);
    const located = Number.isFinite(it.lat);
    return `
      <article class="item${open ? ' open' : ''}${this.fresh.has(it.id) ? ' fresh' : ''}${it.sev >= 3 ? ' major' : ''}" data-id="${esc(it.id)}" style="--c:${def.color}" tabindex="0">
        <div class="item-meta"><span class="tag">${esc(def.label)}</span><span>${esc(it.source || '')}</span><span class="when">${esc(when)}</span></div>
        <div class="item-title">${esc(it.title)}</div>
        <div class="item-more">
          ${it.topic ? `<div class="item-topic">${esc(it.topic)}</div>` : ''}
          ${it.summary ? `<p>${esc(it.summary)}</p>` : ''}
          <div class="item-foot">
            <span>${located ? '位置：' + esc(it.place || '已定位') : '未能定位到地圖'}</span>
            ${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">閱讀原文 ↗</a>` : ''}
          </div>
        </div>
      </article>`;
  }
}
