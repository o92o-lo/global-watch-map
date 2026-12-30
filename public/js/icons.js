// Map icons, drawn with the canvas API so the page needs no image files.
// Every glyph is drawn in a 24×24 box.

import { CAT, HAZARD } from './util.js';

const TAU = Math.PI * 2;

function star(ctx, cx, cy, spikes, outer, inner, rot = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = rot + (i * Math.PI) / spikes;
    ctx[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.closePath();
}

function line(ctx, pts) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y));
  ctx.stroke();
}

function wave(ctx, y, x0 = 4, x1 = 20) {
  ctx.beginPath();
  ctx.moveTo(x0, y);
  const step = (x1 - x0) / 4;
  for (let i = 0; i < 4; i++) {
    const x = x0 + step * i;
    ctx.quadraticCurveTo(x + step / 2, y + (i % 2 ? 2.6 : -2.6), x + step, y);
  }
  ctx.stroke();
}

const GLYPH = {
  conflict(c) { star(c, 12, 12, 8, 9.5, 4.2); c.fill(); },
  disaster(c) {
    c.beginPath(); c.moveTo(12, 3.5); c.lineTo(21, 19.5); c.lineTo(3, 19.5); c.closePath(); c.stroke();
    line(c, [[12, 9], [12, 14]]);
    c.beginPath(); c.arc(12, 16.8, 1.1, 0, TAU); c.fill();
  },
  politics(c) {
    c.beginPath(); c.moveTo(12, 3.5); c.lineTo(20.5, 8.5); c.lineTo(3.5, 8.5); c.closePath(); c.fill();
    for (const x of [6.5, 12, 17.5]) line(c, [[x, 10.5], [x, 17]]);
    line(c, [[4, 19.5], [20, 19.5]]);
  },
  intl(c) {
    c.beginPath(); c.arc(12, 12, 8.2, 0, TAU); c.stroke();
    c.beginPath(); c.ellipse(12, 12, 3.6, 8.2, 0, 0, TAU); c.stroke();
    line(c, [[3.8, 12], [20.2, 12]]);
  },
  crime(c) {
    line(c, [[12, 4], [12, 19.5]]); line(c, [[5, 7], [19, 7]]); line(c, [[8, 19.5], [16, 19.5]]);
    c.beginPath(); c.arc(5.5, 12, 3, 0, Math.PI); c.stroke();
    c.beginPath(); c.arc(18.5, 12, 3, 0, Math.PI); c.stroke();
  },
  economy(c) { line(c, [[4, 17.5], [9, 12], [13, 15], [20, 6.5]]); line(c, [[15, 6.5], [20, 6.5], [20, 11.5]]); },
  health(c) { c.fillRect(9.6, 4, 4.8, 16); c.fillRect(4, 9.6, 16, 4.8); },
  science(c) {
    for (const r of [-Math.PI / 3, Math.PI / 3, 0]) { c.beginPath(); c.ellipse(12, 12, 9, 3.6, r, 0, TAU); c.stroke(); }
    c.beginPath(); c.arc(12, 12, 1.6, 0, TAU); c.fill();
  },
  culture(c) { star(c, 12, 12.5, 5, 9, 4); c.stroke(); },
  sports(c) { c.beginPath(); c.arc(12, 12, 8, 0, TAU); c.stroke(); c.beginPath(); c.arc(4, 12, 6, -0.9, 0.9); c.stroke(); c.beginPath(); c.arc(20, 12, 6, Math.PI - 0.9, Math.PI + 0.9); c.stroke(); },
  other(c) { c.beginPath(); c.arc(12, 12, 4, 0, TAU); c.fill(); },

  quakeAlert(c) { line(c, [[2.5, 12], [6.5, 12], [9, 5], [12.5, 19], [15.5, 8.5], [17.5, 12], [21.5, 12]]); },
  cyclone(c) {
    c.beginPath(); c.arc(12, 12, 2.6, 0, TAU); c.fill();
    c.beginPath(); c.arc(12, 12, 7, Math.PI * 1.05, Math.PI * 1.95); c.stroke();
    c.beginPath(); c.arc(12, 12, 7, Math.PI * 0.05, Math.PI * 0.95); c.stroke();
    line(c, [[19, 12], [20.5, 7]]); line(c, [[5, 12], [3.5, 17]]);
  },
  volcano(c) {
    c.beginPath(); c.moveTo(3, 20); c.lineTo(9.5, 10); c.lineTo(14.5, 10); c.lineTo(21, 20); c.closePath(); c.fill();
    line(c, [[12, 7.5], [12, 3.5]]); line(c, [[8.5, 7], [7, 4.5]]); line(c, [[15.5, 7], [17, 4.5]]);
  },
  wildfire(c) {
    c.beginPath(); c.moveTo(12, 2.5);
    c.bezierCurveTo(13, 7, 18, 9, 18, 14.5); c.bezierCurveTo(18, 18.5, 15.3, 21, 12, 21);
    c.bezierCurveTo(8.7, 21, 6, 18.5, 6, 14.8); c.bezierCurveTo(6, 12, 7.6, 10.4, 8.8, 9);
    c.bezierCurveTo(9, 11.5, 10, 12.6, 11, 12.6); c.bezierCurveTo(11.3, 9, 10.6, 6, 12, 2.5); c.closePath(); c.fill();
  },
  flood(c) { wave(c, 8); wave(c, 13); wave(c, 18); },
  tsunami(c) { wave(c, 9); wave(c, 15); line(c, [[12, 3], [12, 6]]); },
  drought(c) {
    c.beginPath(); c.arc(12, 12, 4, 0, TAU); c.stroke();
    for (let i = 0; i < 8; i++) { const a = (i * TAU) / 8; line(c, [[12 + Math.cos(a) * 6.5, 12 + Math.sin(a) * 6.5], [12 + Math.cos(a) * 9.5, 12 + Math.sin(a) * 9.5]]); }
  },
  landslide(c) { c.beginPath(); c.moveTo(3, 20); c.lineTo(15, 5); c.lineTo(21, 20); c.closePath(); c.stroke(); c.beginPath(); c.arc(8, 9, 1.6, 0, TAU); c.fill(); c.beginPath(); c.arc(5, 14, 1.3, 0, TAU); c.fill(); },
  dust(c) { line(c, [[4, 8], [17, 8]]); line(c, [[7, 12.5], [20, 12.5]]); line(c, [[4, 17], [15, 17]]); },
  snow(c) { for (let i = 0; i < 3; i++) { const a = (i * Math.PI) / 3; line(c, [[12 - Math.cos(a) * 8.5, 12 - Math.sin(a) * 8.5], [12 + Math.cos(a) * 8.5, 12 + Math.sin(a) * 8.5]]); } },
  temp(c) { line(c, [[12, 4], [12, 14]]); c.beginPath(); c.arc(12, 17, 3.4, 0, TAU); c.fill(); },
  manmade(c) { c.strokeRect(5.5, 5.5, 13, 13); },
  water(c) { c.beginPath(); c.moveTo(12, 3.5); c.bezierCurveTo(16, 9, 18.5, 12, 18.5, 15); c.arc(12, 15, 6.5, 0, Math.PI); c.bezierCurveTo(5.5, 12, 8, 9, 12, 3.5); c.fill(); },
};

GLYPH.quake = GLYPH.quakeAlert;

function badge(color, glyph, { px = 30, ring = false } = {}) {
  const ratio = 2;
  const size = px * ratio;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const c = cv.getContext('2d');
  c.scale(ratio, ratio);
  const r = px / 2 - (ring ? 3.5 : 2);
  if (ring) {
    c.beginPath(); c.arc(px / 2, px / 2, px / 2 - 1.2, 0, TAU);
    c.strokeStyle = color; c.lineWidth = 1.6; c.globalAlpha = 0.85; c.stroke(); c.globalAlpha = 1;
  }
  c.beginPath(); c.arc(px / 2, px / 2, r, 0, TAU);
  c.fillStyle = color; c.fill();
  c.lineWidth = 1.4; c.strokeStyle = 'rgba(8,12,20,.85)'; c.stroke();
  // Glyph, scaled into the badge.
  const g = (r * 1.36) / 24;
  c.translate(px / 2 - 12 * g, px / 2 - 12 * g);
  c.scale(g, g);
  c.fillStyle = c.strokeStyle = '#0a0f1a';
  c.lineWidth = 2.3; c.lineCap = 'round'; c.lineJoin = 'round';
  (GLYPH[glyph] || GLYPH.other)(c);
  return { img: c.getImageData(0, 0, size, size), ratio };
}

// ── Weather icons for city labels (no badge) ────────────────────────────────
function wxCloud(c, x, y, s, fill) {
  c.beginPath();
  c.arc(x - 4 * s, y + 1.5 * s, 3.6 * s, Math.PI * 0.5, Math.PI * 1.5);
  c.arc(x - 1 * s, y - 2.2 * s, 4.6 * s, Math.PI * 1.1, Math.PI * 1.9);
  c.arc(x + 4.2 * s, y + 1.2 * s, 3.9 * s, Math.PI * 1.45, Math.PI * 0.5);
  c.closePath();
  c.fillStyle = fill; c.fill();
}
function wxSun(c, x, y, r) {
  c.fillStyle = '#ffd35c'; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
  c.strokeStyle = '#ffd35c'; c.lineWidth = 1.6; c.lineCap = 'round';
  for (let i = 0; i < 8; i++) { const a = (i * TAU) / 8; c.beginPath(); c.moveTo(x + Math.cos(a) * (r + 2), y + Math.sin(a) * (r + 2)); c.lineTo(x + Math.cos(a) * (r + 4.2), y + Math.sin(a) * (r + 4.2)); c.stroke(); }
}
function wxMoon(c, x, y, r) {
  c.fillStyle = '#cdd9f5'; c.beginPath(); c.arc(x, y, r, 0.35 * Math.PI, 1.65 * Math.PI); c.arc(x + r * 0.75, y, r * 0.95, 1.38 * Math.PI, 0.62 * Math.PI, true); c.closePath(); c.fill();
}
const WX = {
  'wx-sun'(c) { wxSun(c, 12, 12, 4.6); },
  'wx-moon'(c) { wxMoon(c, 11, 12, 7); },
  'wx-partly'(c) { wxSun(c, 8.5, 9, 3.4); wxCloud(c, 13.5, 14.5, 1, '#d7deea'); },
  'wx-partly-night'(c) { wxMoon(c, 7.5, 8.5, 5); wxCloud(c, 13.5, 14.5, 1, '#b9c3d6'); },
  'wx-cloud'(c) { wxCloud(c, 12, 12.5, 1.25, '#b9c3d6'); },
  'wx-fog'(c) { c.strokeStyle = '#b9c3d6'; c.lineWidth = 2; c.lineCap = 'round'; for (const [y, a, b] of [[8, 5, 19], [12.5, 3.5, 17], [17, 6.5, 20.5]]) line(c, [[a, y], [b, y]]); },
  'wx-rain'(c) { wxCloud(c, 12, 9.5, 1.1, '#b9c3d6'); c.strokeStyle = '#5ab8ff'; c.lineWidth = 1.9; c.lineCap = 'round'; for (const x of [7.5, 12, 16.5]) line(c, [[x, 15.5], [x - 1.6, 20]]); },
  'wx-snow'(c) { wxCloud(c, 12, 9.5, 1.1, '#b9c3d6'); c.fillStyle = '#eaf4ff'; for (const [x, y] of [[7.5, 17], [12, 19.5], [16.5, 17]]) { c.beginPath(); c.arc(x, y, 1.5, 0, TAU); c.fill(); } },
  'wx-storm'(c) { wxCloud(c, 12, 9, 1.1, '#9aa6bd'); c.fillStyle = '#ffd35c'; c.beginPath(); c.moveTo(13, 12.5); c.lineTo(8.5, 18); c.lineTo(11.5, 18); c.lineTo(10, 22.5); c.lineTo(15.5, 16); c.lineTo(12.5, 16); c.closePath(); c.fill(); },
};

function wxIcon(draw) {
  const ratio = 2;
  const px = 24;
  const cv = document.createElement('canvas');
  cv.width = cv.height = px * ratio;
  const c = cv.getContext('2d');
  c.scale(ratio, ratio);
  draw(c);
  return { img: c.getImageData(0, 0, px * ratio, px * ratio), ratio };
}

export function addIcons(map) {
  const add = (name, { img, ratio }) => {
    if (!map.hasImage(name)) map.addImage(name, img, { pixelRatio: ratio });
  };
  for (const [cat, def] of Object.entries(CAT)) {
    add(`cat-${cat}`, badge(def.color, cat));
    add(`cat-${cat}-hi`, badge(def.color, cat, { px: 34, ring: true }));
  }
  for (const [kind, def] of Object.entries(HAZARD)) {
    add(`hz-${kind}`, badge(def.color, kind));
    add(`hz-${kind}-orange`, badge('#ff9a3d', kind, { px: 34, ring: true }));
    add(`hz-${kind}-red`, badge('#ff4b4b', kind, { px: 36, ring: true }));
  }
  for (const [name, draw] of Object.entries(WX)) add(name, wxIcon(draw));
}
