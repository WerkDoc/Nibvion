// ================= Daumenkino: Seiten als schneller Film abspielen =================
// Spielt die Seiten des offenen PDFs nacheinander ab (Play/Pause, Tempo 1–12 Seiten/Sek., Seitenregler,
// Schritt vor/zurück) – ideal, um Unterschiede zwischen ähnlichen Seiten oder Plänen zu erkennen.
// Speicher: es gibt genau EINE sichtbare Zeichenfläche plus EINEN wiederverwendeten Zwischenpuffer
// (damit man beim Rendern kein Flackern sieht). Es werden keine Seiten-Bilder gesammelt.
// Die Schleife (requestAnimationFrame) läuft nur beim Abspielen und stoppt sofort bei Pause,
// Schließen und Wechsel in den Hintergrund (visibilitychange).
import { icon } from './icons.js';
import { toast, haptic } from './ui.js';
import { freeCanvas } from './pdfcore.js';

const PAUSE_SVG = '<svg class="ico" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="4.5" width="4.2" height="15" rx="1.2"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2"/></svg>';
let active = null;       // nur ein Daumenkino gleichzeitig

/** api = viewerApi() des Editors */
export function openFlipthrough(api) {
  if (active) return;
  const pdf = api.pdf(), n = api.count();
  if (!pdf || !api.open()) return;
  if (n < 2) return toast('Das PDF hat nur eine Seite');

  const el = document.createElement('div');
  el.className = 'ftk'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Daumenkino');
  el.innerHTML = `
    <div class="ftk-top"><button class="ftk-x" data-x aria-label="Schließen">${icon('x')}</button><b data-no>1 / ${n}</b><span class="ftk-sp"></span></div>
    <div class="ftk-stage" data-stage><canvas data-cv></canvas></div>
    <div class="ftk-bar">
      <div class="ftk-row"><button class="ftk-b" data-prev aria-label="Seite zurück">${icon('chevronLeft')}</button>
        <button class="ftk-b ftk-play" data-play aria-label="Abspielen">${icon('play')}</button>
        <button class="ftk-b" data-next aria-label="Seite weiter">${icon('chevronRight')}</button>
        <input type="range" class="ftk-rng" data-pg min="1" max="${n}" step="1" value="1" aria-label="Seite">
      </div>
      <div class="ftk-row"><span class="ftk-lbl">Tempo</span>
        <input type="range" class="ftk-rng" data-sp min="1" max="12" step="1" value="4" aria-label="Geschwindigkeit">
        <b class="ftk-val" data-spv>4 / Sek.</b></div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('ftk-open');
  requestAnimationFrame(() => el.classList.add('show'));

  const $ = s => el.querySelector(s);
  const cv = $('[data-cv]'), stage = $('[data-stage]'), ctx = cv.getContext('2d');
  const work = document.createElement('canvas'), wctx = work.getContext('2d');       // Zwischenpuffer, wird wiederverwendet
  const S = { idx: Math.max(0, Math.min(n - 1, api.current())), playing: false, fps: 4, raf: 0, last: 0, busy: false, want: null, task: null, alive: true, dpr: Math.min(2, devicePixelRatio || 1) };

  // ----- Fläche -----
  const size = () => {
    const w = Math.max(1, stage.clientWidth), h = Math.max(1, stage.clientHeight);
    S.w = Math.round(w * S.dpr); S.h = Math.round(h * S.dpr);
    if (cv.width !== S.w || cv.height !== S.h) { cv.width = work.width = S.w; cv.height = work.height = S.h; }
  };

  // ----- Eine Seite zeichnen (neueste Anforderung gewinnt, laufendes Rendern wird abgebrochen) -----
  const label = () => { $('[data-no]').textContent = `${S.idx + 1} / ${n}`; $('[data-pg]').value = S.idx + 1; };
  const draw = async i => {
    const page = await pdf.getPage(i + 1);
    const base = page.getViewport({ scale: 1 });
    const sc = Math.min(S.w / base.width, S.h / base.height) * 0.98;
    const vp = page.getViewport({ scale: sc, offsetX: (S.w - base.width * sc) / 2, offsetY: (S.h - base.height * sc) / 2 });
    wctx.setTransform(1, 0, 0, 1, 0, 0);
    wctx.fillStyle = '#16181c'; wctx.fillRect(0, 0, S.w, S.h);
    wctx.fillStyle = '#fff'; wctx.fillRect(vp.offsetX, vp.offsetY, base.width * sc, base.height * sc);
    S.task = page.render({ canvasContext: wctx, viewport: vp });
    try { await S.task.promise; } finally { S.task = null; page.cleanup(); }
    ctx.drawImage(work, 0, 0);
  };
  const pump = async () => {
    if (S.busy) return;
    S.busy = true;
    try {
      while (S.alive && S.want != null) {
        const i = S.want; S.want = null;
        try { await draw(i); } catch (e) { if (e?.name !== 'RenderingCancelledException') console.warn(e); }
      }
    } finally { S.busy = false; }
  };
  const show = i => {
    S.idx = ((i % n) + n) % n; label();
    S.want = S.idx;
    S.task?.cancel();            // veraltetes Rendern sofort beenden (z. B. beim Ziehen am Regler)
    pump();
  };

  // ----- Schleife -----
  const tick = t => {
    if (!S.playing) return;
    S.raf = requestAnimationFrame(tick);
    if (t - S.last < 1000 / S.fps || S.busy) return;      // zu langsam gerendert → Bild überspringen statt aufstauen
    S.last = t; show(S.idx + 1);
  };
  const setPlay = on => {
    on = !!on && S.alive;
    if (on === S.playing) return;
    S.playing = on;
    $('[data-play]').innerHTML = on ? PAUSE_SVG : icon('play');
    $('[data-play]').setAttribute('aria-label', on ? 'Pause' : 'Abspielen');
    cancelAnimationFrame(S.raf); S.raf = 0;
    if (on) { S.last = 0; S.raf = requestAnimationFrame(tick); }
  };

  // ----- Bedienung -----
  $('[data-play]').onclick = () => { haptic(); setPlay(!S.playing); };
  $('[data-prev]').onclick = () => { haptic(); setPlay(false); show(S.idx - 1); };
  $('[data-next]').onclick = () => { haptic(); setPlay(false); show(S.idx + 1); };
  $('[data-pg]').addEventListener('input', e => { setPlay(false); show(+e.target.value - 1); });
  $('[data-sp]').addEventListener('input', e => { S.fps = +e.target.value; $('[data-spv]').textContent = `${S.fps} / Sek.`; });
  stage.addEventListener('click', () => { setPlay(!S.playing); });
  const onVis = () => { if (document.hidden) setPlay(false); };
  const onResize = () => { size(); show(S.idx); };
  const onKey = e => {
    if (e.key === 'Escape') close();
    else if (e.key === ' ') { e.preventDefault(); setPlay(!S.playing); }
    else if (e.key === 'ArrowRight') { setPlay(false); show(S.idx + 1); }
    else if (e.key === 'ArrowLeft') { setPlay(false); show(S.idx - 1); }
  };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', onVis);
  window.addEventListener('resize', onResize);
  document.addEventListener('keydown', onKey);

  function close() {
    if (!S.alive) return;
    setPlay(false); S.alive = false; S.want = null;
    S.task?.cancel();
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pagehide', onVis);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onKey);
    document.body.classList.remove('ftk-open');
    el.classList.remove('show');
    const stop = () => { freeCanvas(cv); freeCanvas(work); el.remove(); };
    setTimeout(stop, 260);
    active = null;
    api.goto?.(S.idx);           // im Viewer bei der zuletzt gezeigten Seite weitermachen
  }
  $('[data-x]').onclick = () => { haptic(); close(); };
  active = { close };

  size(); label(); show(S.idx);
}

/** Zusätzlicher Knopf an der Seiten-Übersicht (Scrubber): spielt von der aktuellen Seite ab */
export function initFlipthrough() {
  const bar = document.querySelector('#editor .scrub');
  if (!bar) return;
  const b = document.createElement('button');
  b.className = 'scrub-flip'; b.setAttribute('aria-label', 'Daumenkino starten');
  b.innerHTML = `${icon('play')}<span>Daumenkino</span>`;
  b.addEventListener('click', async () => {
    haptic();
    const { viewerApi } = await import('./editor.js');
    const api = viewerApi(); if (!api.open()) return;
    openFlipthrough(api);
    // Auto-Start nach dem Öffnen
    setTimeout(() => document.querySelector('.ftk [data-play]')?.click(), 320);
  });
  bar.appendChild(b);
}
