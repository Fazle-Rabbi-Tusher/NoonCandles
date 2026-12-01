/* Noon Candles — sky hero: the candle rises in once, and the name sinks behind it as the page scrolls. */
(() => {
  'use strict';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function init(root) {
    if (root.__sky) return;
    root.__sky = true;
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('is-in')));
    if (reduce) return;
    const head = root.querySelector('[data-sky-head]');
    const bg = root.querySelector('[data-sky-bg]');
    const sides = root.querySelector('[data-sky-sides]');
    let ticking = false;
    const update = () => {
      ticking = false;
      const r = root.getBoundingClientRect();
      if (r.bottom < 0) return;
      const y = Math.max(0, -r.top);
      head.style.transform = `translate3d(0, ${(y * 0.34).toFixed(1)}px, 0)`;
      if (bg) bg.style.transform = `translate3d(0, ${(y * 0.06).toFixed(1)}px, 0)`;
      sides.style.opacity = String(Math.max(0, 1 - y / 360));
    };
    window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    update();
  }

  const mount = (root) => root.querySelectorAll('[data-sky]').forEach(init);
  mount(document);
  document.addEventListener('shopify:section:load', (e) => mount(e.target));
})();
