// Animated wind: particles that drift along the 10 m wind field.
// The map is always flat and north-up, so screen positions come straight
// from Web Mercator maths, with no per-particle calls into the map library.

const BUCKETS = [
  [4, 'rgba(120,178,255,0.42)'],
  [9, 'rgba(165,212,255,0.62)'],
  [15, 'rgba(232,243,255,0.80)'],
  [22, 'rgba(255,214,120,0.90)'],
  [Infinity, 'rgba(255,128,90,0.95)'],
];
const SPEED = 0.11; // screen px per frame for each m/s
const MAX_AGE = 110;

const mercY = (lat) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
const invMercY = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

export class WindLayer {
  constructor(map) {
    this.map = map;
    this.grid = null;
    this.enabled = false;
    this.moving = false;
    this.parts = [];
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'wind-canvas';
    map.getCanvasContainer().appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.resize();
    map.on('resize', () => this.resize());
    map.on('movestart', () => { this.moving = true; this.clear(); });
    map.on('moveend', () => { this.moving = false; this.seed(); });
    this.tick = this.tick.bind(this);
    this.raf = 0;
  }

  resize() {
    const el = this.map.getCanvas();
    this.w = el.clientWidth;
    this.h = el.clientHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = this.w + 'px';
    this.canvas.style.height = this.h + 'px';
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.seed();
  }

  clear() {
    this.ctx.clearRect(0, 0, this.w, this.h);
  }

  setData(grid) {
    this.grid = grid;
  }

  setEnabled(on) {
    this.enabled = on;
    this.canvas.style.display = on ? '' : 'none';
    if (on) {
      this.seed();
      if (!this.raf) this.raf = requestAnimationFrame(this.tick);
    } else {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.clear();
    }
  }

  view() {
    // Where lon 0 / lat 0 lands on screen fixes the whole (unrotated) projection.
    const ws = 512 * Math.pow(2, this.map.getZoom());
    const o = this.map.project([0, 0]);
    return { ws, cx: 0.5 + (this.w / 2 - o.x) / ws, cy: 0.5 + (this.h / 2 - o.y) / ws };
  }

  spawn(p, v) {
    // Anywhere in the visible part of the world (mercator units).
    p.x = v.cx + (Math.random() - 0.5) * (this.w / v.ws);
    p.y = v.cy + (Math.random() - 0.5) * (this.h / v.ws);
    p.age = Math.floor(Math.random() * MAX_AGE);
    return p;
  }

  seed() {
    const n = Math.round(Math.min(3200, Math.max(600, (this.w * this.h) / 850)));
    const v = this.view();
    this.parts = Array.from({ length: n }, () => this.spawn({}, v));
    this.clear();
  }

  /** Bilinear wind sample; returns false outside the grid. */
  sample(lon, lat, out) {
    const g = this.grid;
    const gy = (lat - g.lat0) / g.d;
    if (gy < 0 || gy > g.ny - 1) return false;
    let gx = (lon - g.lon0) / g.d;
    gx = ((gx % g.nx) + g.nx) % g.nx;
    const i0 = Math.floor(gx);
    const i1 = (i0 + 1) % g.nx;
    const j0 = Math.min(Math.floor(gy), g.ny - 2);
    const fx = gx - i0;
    const fy = gy - j0;
    const a = j0 * g.nx;
    const b = a + g.nx;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    out.u = g.u[a + i0] * w00 + g.u[a + i1] * w10 + g.u[b + i0] * w01 + g.u[b + i1] * w11;
    out.v = g.v[a + i0] * w00 + g.v[a + i1] * w10 + g.v[b + i0] * w01 + g.v[b + i1] * w11;
    return true;
  }

  tick() {
    this.raf = this.enabled ? requestAnimationFrame(this.tick) : 0;
    if (!this.enabled || !this.grid || this.moving || document.hidden) return;
    // Step at about 60 Hz whatever the display's refresh rate, so the wind looks equally fast everywhere.
    const t = performance.now();
    if (t - (this.lastT || 0) < 15) return;
    this.lastT = t;
    const { ctx, w, h } = this;
    const v = this.view();

    // Fade what is already drawn, leaving short trails.
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = 'rgba(0,0,0,0.925)';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineWidth = 1.15;
    ctx.lineCap = 'round';

    const paths = BUCKETS.map(() => []);
    const s = { u: 0, v: 0 };
    for (const p of this.parts) {
      const sx = (p.x - v.cx) * v.ws + w / 2;
      const sy = (p.y - v.cy) * v.ws + h / 2;
      const lon = p.x * 360 - 180;
      const lat = invMercY(p.y);
      if (p.age++ > MAX_AGE || sx < -8 || sx > w + 8 || sy < -8 || sy > h + 8 || !this.sample(lon, lat, s)) {
        this.spawn(p, v);
        p.age = 0;
        continue;
      }
      const speed = Math.hypot(s.u, s.v);
      const nx = sx + s.u * SPEED;
      const ny = sy - s.v * SPEED;
      p.x += (s.u * SPEED) / v.ws;
      p.y -= (s.v * SPEED) / v.ws;
      let k = 0;
      while (speed >= BUCKETS[k][0]) k++;
      paths[k].push(sx, sy, nx, ny);
    }
    for (let k = 0; k < BUCKETS.length; k++) {
      const arr = paths[k];
      if (!arr.length) continue;
      ctx.strokeStyle = BUCKETS[k][1];
      ctx.beginPath();
      for (let i = 0; i < arr.length; i += 4) {
        ctx.moveTo(arr[i], arr[i + 1]);
        ctx.lineTo(arr[i + 2], arr[i + 3]);
      }
      ctx.stroke();
    }
  }
}
