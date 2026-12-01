// ================= Papierfaser-Lichtschimmer =================
// Dezentes Papiertextur- und Lichtreflex-Overlay über jeder PDF-Seite im Viewer. Der Lichtfleck wandert bei
// Touch-Bewegung, beim Scrollen und – wo erlaubt – mit der Neigung des iPhones (DeviceOrientation).
// Nur CSS-Variablen + transform (GPU), pointer-events: none, in den Einstellungen abschaltbar.
import { settings } from './settings.js';

const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
export const paperFxOn = () => settings.get('paperFx') !== false && !reduced();

let wrap, sc, cur = { x: 0, y: 0 }, tgt = { x: 0, y: 0 }, raf = 0, tiltAt = 0, asked = false, tiltOn = false;
const clamp = v => Math.max(-1, Math.min(1, v));

export function applyPaperFx() { document.body.classList.toggle('pfx', paperFxOn()); if (paperFxOn()) kick(); }

function kick() { if (!raf && paperFxOn()) raf = requestAnimationFrame(tick); }
function tick() {
  raf = 0;
  if (!document.body.classList.contains('in-editor') || !paperFxOn()) return;
  cur.x += (tgt.x - cur.x) * 0.09; cur.y += (tgt.y - cur.y) * 0.09;
  wrap.style.setProperty('--lx', cur.x.toFixed(3)); wrap.style.setProperty('--ly', cur.y.toFixed(3));
  if (Math.abs(tgt.x - cur.x) > 0.002 || Math.abs(tgt.y - cur.y) > 0.002) raf = requestAnimationFrame(tick);
}
function aim(x, y) { tgt.x = clamp(x); tgt.y = clamp(y); kick(); }

function onTilt(e) {
  if (e.gamma == null || e.beta == null) return;
  tiltAt = performance.now(); tiltOn = true;
  aim(e.gamma / 28, (e.beta - 50) / 28);                    // Handy ~50° geneigt gehalten = Lichtfleck in der Mitte
}
function onTouch(e) {
  if (performance.now() - tiltAt < 1200) return;            // Neigung hat Vorrang, solange sie Werte liefert
  const t = e.touches?.[0] || e, r = sc.getBoundingClientRect();
  aim(((t.clientX - r.left) / r.width - 0.5) * 2, ((t.clientY - r.top) / r.height - 0.5) * 2);
}
function onScroll() {
  if (performance.now() - tiltAt < 1200) return;
  aim(tgt.x, Math.sin(sc.scrollTop / 380));
}

// iOS verlangt eine Berechtigung – nur nach einer Geste (erste Berührung im Viewer) und nur einmal pro Sitzung
function askTilt() {
  if (asked || !paperFxOn()) return; asked = true;
  const D = window.DeviceOrientationEvent;
  if (!D) return;
  const start = () => window.addEventListener('deviceorientation', onTilt, { passive: true });
  if (typeof D.requestPermission === 'function') D.requestPermission().then(r => r === 'granted' && start()).catch(() => {});
  else start();
}

export function initPaperFx() {
  wrap = document.getElementById('ed-pages'); sc = document.getElementById('ed-scroll');
  if (!wrap || !sc) return;
  const fill = () => wrap.querySelectorAll(':scope > .page:not([data-fx])').forEach(p => {
    p.dataset.fx = '1';
    const d = document.createElement('div'); d.className = 'paperfx'; d.setAttribute('aria-hidden', 'true'); d.innerHTML = '<i></i>';
    p.insertBefore(d, p.querySelector('svg.layer'));
  });
  new MutationObserver(fill).observe(wrap, { childList: true }); fill();
  sc.addEventListener('touchmove', onTouch, { passive: true });
  sc.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') onTouch(e); }, { passive: true });
  sc.addEventListener('scroll', onScroll, { passive: true });
  sc.addEventListener('touchend', askTilt, { passive: true, once: false });
  applyPaperFx();
}
