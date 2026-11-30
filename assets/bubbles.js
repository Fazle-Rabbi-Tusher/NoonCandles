/* Noon Candles — soap bubbles.
   Any element with data-bubbles="14" gets a canvas of that many bubbles rising through it. They sway,
   catch the light, pop near the top or when the pointer touches them, and start again from below.
   The same bubble is handed to CSS as --bubble for the moving line. Nothing runs off screen, under
   reduced motion (a few still bubbles instead) or while <html> has .motion-paused. */
(() => {
  'use strict';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);

  /* ---------- One bubble, painted once ---------- */
  function paintBubble(size, turn) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const r = size / 2;
    const R = r * 0.97;
    // the film: colours round the rim
    if (g.createConicGradient) {
      const film = g.createConicGradient(turn, r, r);
      ['#ff9db6', '#ffc9a1', '#fff0b3', '#bdf0d4', '#a9dcff', '#ffd0e0', '#ff9db6'].forEach((col, i, a) => film.addColorStop(i / (a.length - 1), col));
      g.fillStyle = film;
    } else {
      g.fillStyle = '#ffd9e2';
    }
    g.beginPath();
    g.arc(r, r, R, 0, TAU);
    g.fill();
    g.globalCompositeOperation = 'destination-in';
    const ring = g.createRadialGradient(r, r, 0, r, r, R);
    ring.addColorStop(0, 'rgba(0,0,0,0.02)');
    ring.addColorStop(0.55, 'rgba(0,0,0,0.05)');
    ring.addColorStop(0.8, 'rgba(0,0,0,0.2)');
    ring.addColorStop(0.93, 'rgba(0,0,0,0.52)');
    ring.addColorStop(0.985, 'rgba(0,0,0,0.85)');
    ring.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = ring;
    g.fillRect(0, 0, size, size);
    g.globalCompositeOperation = 'source-over';
    // a fine pale edge
    const edge = g.createRadialGradient(r, r, R * 0.86, r, r, R);
    edge.addColorStop(0, 'rgba(255,255,255,0)');
    edge.addColorStop(0.72, 'rgba(255,255,255,0.22)');
    edge.addColorStop(0.93, 'rgba(255,255,255,0.75)');
    edge.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = edge;
    g.fillRect(0, 0, size, size);
    // light from the window: a soft curve top left, its reflection bottom right
    const glint = (cx, cy, w, h, rot, alpha) => {
      g.save();
      g.translate(cx, cy);
      g.rotate(rot);
      g.scale(w, h);
      const s = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      s.addColorStop(0, `rgba(255,255,255,${alpha})`);
      s.addColorStop(0.45, `rgba(255,255,255,${alpha * 0.55})`);
      s.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = s;
      g.beginPath();
      g.arc(0, 0, 1, 0, TAU);
      g.fill();
      g.restore();
    };
    glint(r * 0.6, r * 0.52, r * 0.3, r * 0.13, -0.78, 0.95);
    glint(r * 0.44, r * 0.78, r * 0.07, r * 0.05, 0, 0.8);
    glint(r * 1.42, r * 1.46, r * 0.26, r * 0.07, -0.78, 0.55);
    return c;
  }

  const sprites = [paintBubble(256, 0.4), paintBubble(256, 2.2), paintBubble(256, 4.1)];
  try {
    document.documentElement.style.setProperty('--bubble', `url(${sprites[0].toDataURL('image/png')})`);
  } catch (e) { /* the CSS gradient stands in */ }

  /* ---------- A field of bubbles ---------- */
  class Field {
    constructor(host) {
      this.host = host;
      this.want = parseInt(host.dataset.bubbles, 10) || 14;
      this.max = parseFloat(host.dataset.bubblesMax) || 64;
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'bubbles';
      this.canvas.setAttribute('aria-hidden', 'true');
      const slot = host.querySelector('[data-bubbles-slot]');
      if (slot) slot.replaceWith(this.canvas);
      else host.appendChild(this.canvas);
      this.ctx = this.canvas.getContext('2d');
      this.list = [];
      this.drops = [];
      this.ptr = null;
      this.resize();
      for (let i = 0; i < this.count; i++) this.list.push(this.spawn(true));
      if (reduce) { this.draw(0); return; }
      host.addEventListener('pointermove', (e) => {
        const b = this.canvas.getBoundingClientRect();
        this.ptr = { x: e.clientX - b.left, y: e.clientY - b.top };
      }, { passive: true });
      host.addEventListener('pointerleave', () => { this.ptr = null; });
      new ResizeObserver(() => this.resize()).observe(host);
      new IntersectionObserver(([en]) => {
        this.on = en.isIntersecting;
        if (this.on) { this.last = performance.now(); cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame((t) => this.tick(t)); }
      }).observe(this.canvas);
    }

    resize() {
      const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
      if (!w || !h || (w === this.w && h === this.h)) return;
      this.w = w; this.h = h;
      this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      this.canvas.width = Math.round(w * this.dpr);
      this.canvas.height = Math.round(h * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.count = Math.max(4, Math.round(this.want * Math.min(1, Math.max(0.55, w / 1300))));
      if (reduce && this.list.length) this.draw(0);
    }

    spawn(anywhere) {
      const big = Math.random();
      const r = Math.max(5, this.max * Math.pow(big, 2.2) * (this.w < 750 ? 0.6 : 1) + 6);
      return {
        r, x: rand(0.02, 0.98) * this.w,
        y: anywhere ? rand(0.05, 1) * this.h : this.h + r + rand(0, 60),
        v: rand(26, 52) * (1 - 0.35 * (r / (this.max + 6))),
        sway: rand(8, 26), w: rand(0.35, 0.8), ph: rand(0, TAU), sp: sprites[(Math.random() * sprites.length) | 0],
        a: rand(0.72, 1), top: rand(-0.02, 0.2) * this.h, t: rand(0, 50), pop: 0, in: anywhere ? 1 : 0
      };
    }

    burst(b) {
      b.pop = 0.0001;
      const n = 5 + Math.round(b.r / 9);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + rand(-0.2, 0.2);
        this.drops.push({ x: b.px + Math.cos(a) * b.r, y: b.y + Math.sin(a) * b.r, vx: Math.cos(a) * rand(20, 60), vy: Math.sin(a) * rand(20, 60), r: rand(0.8, 2.2), l: 1 });
      }
    }

    tick(now) {
      if (!this.on) return;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      if (!document.documentElement.classList.contains('motion-paused')) this.draw(dt);
      this.raf = requestAnimationFrame((t) => this.tick(t));
    }

    draw(dt) {
      const g = this.ctx;
      const clear = (b) => { if (b.box) g.clearRect(b.box[0], b.box[1], b.box[2], b.box[3]); };
      this.list.forEach(clear);
      this.drops.forEach(clear);
      while (this.list.length < this.count) this.list.push(this.spawn(false));
      if (this.list.length > this.count) this.list.length = this.count;
      for (let i = 0; i < this.list.length; i++) {
        let b = this.list[i];
        b.t += dt;
        b.in = Math.min(1, b.in + dt * 1.6);
        if (b.pop) b.pop += dt * 5;
        else b.y -= b.v * dt;
        b.px = b.x + Math.sin(b.t * b.w + b.ph) * b.sway;
        if (!b.pop && dt) {
          if (b.y < b.top + b.r) this.burst(b);
          else if (this.ptr && Math.hypot(this.ptr.x - b.px, this.ptr.y - b.y) < b.r) this.burst(b);
        }
        if (b.pop >= 1) { b = this.list[i] = this.spawn(false); b.px = b.x; b.box = null; continue; }
        const s = b.r * 2 * (0.4 + 0.6 * b.in) * (1 + b.pop * 0.18);
        const wob = Math.sin(b.t * 2.1 + b.ph) * 0.028;
        const w = s * (1 + wob), h = s * (1 - wob);
        g.globalAlpha = b.a * b.in * (1 - b.pop);
        g.drawImage(b.sp, b.px - w / 2, b.y - h / 2, w, h);
        b.box = [b.px - w / 2 - 2, b.y - h / 2 - 2, w + 4, h + 4];
      }
      for (let i = this.drops.length - 1; i >= 0; i--) {
        const d = this.drops[i];
        d.l -= dt * 2.6; d.x += d.vx * dt; d.y += d.vy * dt; d.vy += 60 * dt;
        if (d.l <= 0) { this.drops.splice(i, 1); continue; }
        g.globalAlpha = d.l * 0.8;
        g.fillStyle = '#fff';
        g.beginPath();
        g.arc(d.x, d.y, d.r, 0, TAU);
        g.fill();
        d.box = [d.x - 4, d.y - 4, 8, 8];
      }
      g.globalAlpha = 1;
    }
  }

  const mount = (root) => root.querySelectorAll('[data-bubbles]').forEach((el) => { if (!el.__bubbles) el.__bubbles = new Field(el); });
  mount(document);
  document.addEventListener('shopify:section:load', (e) => mount(e.target));

  /* ---------- Pause button for everything that loops ---------- */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-motion-toggle]');
    if (!btn) return;
    const off = document.documentElement.classList.toggle('motion-paused');
    document.querySelectorAll('[data-motion-toggle]').forEach((b) => {
      b.setAttribute('aria-pressed', off);
      b.setAttribute('aria-label', off ? b.dataset.labelPlay : b.dataset.labelPause);
    });
  });
})();
