/* Events: calendar files, and taking off an event that has ended since the page was made (pages are cached). */
(() => {
  'use strict';

  /* ---------- Add to calendar ---------- */
  const stamp = (seconds) => new Date(seconds * 1000).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const text = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');
  // lines longer than 75 bytes are folded onto the next line after a space
  const fold = (line) => {
    const out = [];
    let cur = '';
    let size = 0;
    for (const ch of line) {
      const b = new TextEncoder().encode(ch).length;
      if (size + b > 73) { out.push(cur); cur = ' '; size = 1; }
      cur += ch;
      size += b;
    }
    out.push(cur);
    return out.join('\r\n');
  };
  function calendarFile(btn) {
    const host = btn.closest('[data-event]');
    const d = btn.dataset;
    const starts = Number(host.dataset.starts);
    return [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Noon Candles//Events//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
      `UID:${starts}-${d.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}@${location.hostname}`,
      `DTSTAMP:${stamp(Math.floor(Date.now() / 1000))}`, `DTSTART:${stamp(starts)}`, `DTEND:${stamp(Number(host.dataset.ends))}`,
      `SUMMARY:${text(d.title)}`, d.place ? `LOCATION:${text(d.place)}` : '', d.url ? `URL:${d.url}` : '',
      'END:VEVENT', 'END:VCALENDAR'
    ].filter(Boolean).map(fold).join('\r\n') + '\r\n';
  }
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-event-ics]');
    if (!btn) return;
    const url = URL.createObjectURL(new Blob([calendarFile(btn)], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${btn.dataset.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'event'}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  });

  /* ---------- Over ---------- */
  function tidy(root) {
    const now = Date.now() / 1000;
    root.querySelectorAll('[data-event-ics]').forEach((b) => { b.hidden = false; });
    root.querySelectorAll('[data-events]').forEach((section) => {
      const list = section.querySelector('[data-events-list]');
      if (!list) return;
      list.querySelectorAll('[data-event]').forEach((el) => { if (Number(el.dataset.ends) <= now) el.remove(); });
      const empty = !list.querySelector('[data-event]');
      list.hidden = empty;
      const none = section.querySelector('[data-events-none]');
      if (none) none.hidden = !empty;
    });
  }
  const start = () => tidy(document);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
  document.addEventListener('shopify:section:load', (e) => tidy(e.target));
  setInterval(start, 60000);
})();
