// Smart-Save-Karte: edle Statuskarte nach Komprimieren, Verschlüsseln, Zusammenführen und Exportieren
// (ersetzt dort den schlichten Text-Toast).
//   saveCard({ kind: 'compress', name, before, after })
//   saveCard({ kind: 'encrypt' | 'merge' | 'export', name, sub?, getBytes? })
// getBytes → Promise<Uint8Array>; ist es gesetzt, zeigt die Karte einen „Teilen“-Button (Web Share / Download).
// Blendet nach ~2,5 s aus (pausiert bei Berührung/Hover), lässt sich nach oben oder zur Seite wegwischen.
import { icon } from './icons.js';
import { haptic, esc, fmtSize } from './ui.js';

const HOLD = 2500, COUNT_MS = 1100;
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const TITLES = { compress: 'PDF komprimiert', encrypt: 'Geschützt mit AES-256', merge: 'PDFs zusammengeführt', export: 'PDF exportiert' };
const ICONS = { encrypt: 'lock', merge: 'merge', export: 'check' };

let cur = null;   // aktive Karte (es gibt immer höchstens eine)

export function saveCard(opts) {
  cur?.dismiss(0, -1);
  const kind = opts.kind;
  const el = document.createElement('div');
  el.className = `ssc ssc-${kind}`;
  el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');

  const R = 19, C = 2 * Math.PI * R;
  const pct = kind === 'compress' && opts.before > 0 ? Math.max(0, Math.min(1, 1 - opts.after / opts.before)) : 0;
  const badge = kind === 'compress'
    ? `<div class="ssc-ring"><svg viewBox="0 0 44 44" aria-hidden="true">
         <defs><linearGradient id="ssc-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff5a63"/><stop offset="1" stop-color="#ffa04f"/></linearGradient></defs>
         <circle class="ssc-track" cx="22" cy="22" r="${R}"/>
         <circle class="ssc-bar" cx="22" cy="22" r="${R}" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${C.toFixed(2)}"/></svg>
         <span class="ssc-ring-ic">${icon('compress')}</span></div>`
    : `<div class="ssc-seal"><span class="ssc-seal-glow"></span><span class="ssc-seal-ic">${icon(ICONS[kind] || 'check')}</span></div>`;
  const sub = kind === 'compress'
    ? `<span class="ssc-num">${fmtSize(opts.before)}</span><span class="ssc-sep"> · </span><span class="ssc-pct">−0 %</span>`
    : esc(opts.sub || opts.name || '');
  el.innerHTML = `${badge}
    <div class="ssc-main">
      <div class="ssc-title">${TITLES[kind] || 'Gespeichert'}</div>
      ${kind === 'compress' ? `<div class="ssc-name">${esc(opts.name || '')}</div>` : ''}
      <div class="ssc-sub">${sub}</div>
    </div>
    ${opts.getBytes ? `<button class="ssc-share" type="button">${icon('share')}<span>Teilen</span></button>` : ''}`;
  if (kind !== 'compress' && opts.sub && opts.name) el.querySelector('.ssc-sub').insertAdjacentHTML('beforebegin', `<div class="ssc-name">${esc(opts.name)}</div>`);
  document.body.appendChild(el);

  // ---- Auto-Ausblenden mit Pause ----
  let timer = 0, left = HOLD + (kind === 'compress' ? COUNT_MS : 0), since = 0, paused = 0, gone = false, raf = 0;
  const start = () => { if (gone || paused) return; since = performance.now(); timer = setTimeout(() => dismiss(), left); };
  const stop = () => { clearTimeout(timer); timer = 0; left = Math.max(900, left - (performance.now() - since)); };
  const pause = () => { if (!paused++) stop(); };
  const resume = () => { if (paused && !--paused) start(); };

  function dismiss(dx = 0, dy = -1) {
    if (gone) return; gone = true;
    clearTimeout(timer); cancelAnimationFrame(raf);
    if (cur === api) cur = null;
    el.style.transition = 'transform .38s cubic-bezier(.4,0,.2,1), opacity .3s ease';
    el.style.transform = dx ? `translate(calc(-50% + ${dx > 0 ? 120 : -120}vw), 0)` : `translate(-50%, calc(-100% - ${dy < 0 ? 40 : 0}px)) scale(.96)`;
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 400);
  }
  const api = { dismiss };
  cur = api;

  // ---- Hover / Berührung ----
  // (nur echte Maus – iOS feuert beim Tippen mouseenter ohne passendes mouseleave)
  let hover = false;
  el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && !hover) { hover = true; pause(); } });
  el.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && hover) { hover = false; resume(); } });

  // ---- Wischen (nach oben oder seitlich) ----
  let g = null, swiped = false;
  el.addEventListener('pointerdown', e => {
    if (gone) return;
    swiped = false;
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, t: performance.now(), drag: false };
    if (e.pointerType !== 'mouse') pause();
  });
  el.addEventListener('pointermove', e => {
    if (!g || e.pointerId !== g.id) return;
    g.dx = e.clientX - g.x; g.dy = e.clientY - g.y;
    if (!g.drag && Math.hypot(g.dx, g.dy) > 7) { g.drag = swiped = true; el.classList.add('drag'); try { el.setPointerCapture(e.pointerId); } catch {} }
    if (!g.drag) return;
    const ty = g.dy < 0 ? g.dy : g.dy * 0.25;   // nach unten nur gummiartig
    el.style.transform = `translate(calc(-50% + ${g.dx}px), ${ty}px) rotate(${g.dx * 0.02}deg)`;
    el.style.opacity = String(Math.max(0.25, 1 - Math.max(Math.abs(g.dx) / 260, -g.dy / 140)));
  });
  const end = e => {
    if (!g || e.pointerId !== g.id) return;
    const { dx, dy, drag, t } = g; g = null;
    el.classList.remove('drag');
    if (e.pointerType !== 'mouse') resume();
    if (!drag) return;
    const v = Math.hypot(dx, dy) / Math.max(1, performance.now() - t);   // px/ms
    if (Math.abs(dx) > 80 || (Math.abs(dx) > 30 && v > 0.5 && Math.abs(dx) > Math.abs(dy))) return dismiss(dx, 0);
    if (dy < -30 || (dy < -12 && v > 0.4)) return dismiss(0, -1);
    el.style.transform = ''; el.style.opacity = '';   // zurückfedern (Transition aus CSS)
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('click', e => { if (swiped) { e.stopPropagation(); e.preventDefault(); } }, true);

  // ---- Teilen ----
  const shareBtn = el.querySelector('.ssc-share');
  if (shareBtn) shareBtn.onclick = async () => {
    haptic(); shareBtn.disabled = true; pause();
    try {
      const bytes = await opts.getBytes();
      const { shareBytes } = await import('./editor.js');
      await shareBytes(bytes, /\.pdf$/i.test(opts.name || '') ? opts.name : (opts.name || 'Dokument') + '.pdf');
    } catch (e) { console.error(e); }
    dismiss();
  };

  // ---- Einblenden & Animationen ----
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
  if (kind === 'compress') countDown(el, opts.before, opts.after, pct, C, f => (raf = f));
  else setTimeout(() => { if (!gone) haptic(); }, reduce() ? 0 : 320);   // Siegel rastet ein
  start();
  return api;
}

// Zähler: Dateigröße läuft flüssig von alt auf neu, Ring füllt sich auf die Ersparnis
function countDown(el, a, b, pct, C, setRaf) {
  const num = el.querySelector('.ssc-num'), pc = el.querySelector('.ssc-pct'), bar = el.querySelector('.ssc-bar');
  const paint = k => {
    num.textContent = `${fmtSize(a)} → ${fmtSize(a + (b - a) * k)}`;
    pc.textContent = `−${Math.round(pct * 100 * k)} %`;
    bar.setAttribute('stroke-dashoffset', (C * (1 - pct * k)).toFixed(2));
  };
  if (reduce()) return paint(1);
  paint(0);
  let t0 = 0;
  const step = t => {
    if (!el.isConnected) return;
    t0 ||= t;
    const p = Math.min(1, (t - t0 - 220) / COUNT_MS);   // kurz warten, bis die Karte eingeflogen ist
    const k = p <= 0 ? 0 : 1 - Math.pow(1 - p, 3);       // ease-out cubic
    paint(k);
    if (p < 1) setRaf(requestAnimationFrame(step));
  };
  setRaf(requestAnimationFrame(step));
}
