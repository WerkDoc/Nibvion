// ================= Zeitreise: Filmstreifen-Scrubber =================
// Unten erscheint ein Filmstreifen mit Miniaturen aller gespeicherten Versionen (js/versions.js).
// Ziehen über den Streifen (oder den Regler) blendet die aktuelle Seite weich zwischen den Versionen
// über (zwei Canvas-Ebenen, opacity-Crossfade) – mit haptic()-Tick pro Version.
// Die neueste Version ist immer der aktuelle Stand („Jetzt“): dort ist die Ebene durchsichtig.
import { icon } from './icons.js';
import { haptic, toast, busy, esc } from './ui.js';
import { loadPdf, closePdf, freeCanvas, pageInfos, flatten } from './pdfcore.js';
import * as Ver from './versions.js';

let T = null;
const FRAME = 62, GAP = 12, STEP = FRAME + GAP;     // Breite einer Miniatur + Abstand (muss zu css/app.css passen)
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export const timeTravelOpen = () => !!T;

/**
 * api: { doc(), current(), pageEl(i), host(), scrollEl(), checkpoint(), restore(v, bytes), lowMem() }
 */
export async function openTimeTravel(api) {
  if (T) return;
  let vs;
  busy(true, 'Verlauf wird geladen …');
  try { await api.checkpoint(); vs = await Ver.list(api.doc().id); }
  catch (e) { console.error(e); toast('Verlauf konnte nicht geladen werden', true); return; }
  finally { busy(false); }
  if (!vs.length) return toast('Noch keine Versionen gespeichert');
  vs[vs.length - 1].live = true;
  if (vs.length < 2) return toast('Noch keine älteren Versionen – sie entstehen automatisch beim Bearbeiten');

  T = { api, vs, x: vs.length - 1, tick: vs.length - 1, page: api.current(), pdfs: new Map(), order: [], cache: new Map(), chain: Promise.resolve(), gen: 0 };
  haptic();
  buildDock();
  attachVeil();
  scrubTo(T.x); info();
  prefetch();
  thumbs();
}

// ---------- Oberfläche ----------
function buildDock() {
  const host = T.api.host();
  host.classList.add('tt-on');
  const d = document.createElement('div');
  d.className = 'tt-dock';
  d.innerHTML = `
    <div class="tt-head">
      <span class="tt-ic">${icon('history')}</span>
      <div class="tt-titles"><b>Zeitreise</b><small data-sub></small></div>
      <button class="tt-x" data-x aria-label="Verlauf schließen">${icon('x')}</button>
    </div>
    <div class="tt-film">
      <div class="tt-strip" data-strip>
        ${T.vs.map((v, i) => `<button class="tt-frame${v.live ? ' live' : ''}" data-i="${i}" aria-label="${esc(v.label)}"><canvas></canvas>${v.live ? '<em>Jetzt</em>' : v.orig ? '<em class="o">Original</em>' : ''}</button>`).join('')}
      </div>
      <div class="tt-head-line" aria-hidden="true"></div>
    </div>
    <input class="tt-range" type="range" min="0" max="${T.vs.length - 1}" step="any" value="${T.x}" aria-label="Version wählen">
    <div class="tt-info"><div class="tt-label" data-label></div><div class="tt-when" data-when></div></div>
    <button class="btn primary tt-restore" data-restore>${icon('restore')}<span>Diese Version wiederherstellen</span></button>`;
  host.appendChild(d);
  T.dock = d;
  T.strip = d.querySelector('[data-strip]');
  T.range = d.querySelector('.tt-range');
  T.frames = [...d.querySelectorAll('.tt-frame')];
  requestAnimationFrame(() => d.classList.add('show'));

  // Neueste Version zuerst sichtbar (ohne Animation)
  requestAnimationFrame(() => { T && (T.strip.scrollLeft = T.x * STEP); });

  T.strip.addEventListener('scroll', () => { if (!T || T.fromRange) return; scrubTo(T.strip.scrollLeft / STEP); }, { passive: true });
  T.range.addEventListener('input', () => {
    if (!T) return;
    T.strip.style.scrollSnapType = 'none';           // beim Regler-Ziehen nicht auf Miniaturen einrasten
    T.fromRange = true; scrubTo(+T.range.value); T.strip.scrollLeft = T.x * STEP;
    requestAnimationFrame(() => { if (T) T.fromRange = false; });
  });
  T.range.addEventListener('change', () => {
    if (!T) return;
    glide(Math.round(T.x));
    const t = T; setTimeout(() => { t.strip.style.scrollSnapType = ''; }, 450);
  });
  T.strip.addEventListener('click', e => { const f = e.target.closest('.tt-frame'); if (f) { haptic(); glide(+f.dataset.i); } });
  d.querySelector('[data-x]').onclick = () => { haptic(); closeTimeTravel(); };
  d.querySelector('[data-restore]').onclick = restore;

  // Weiterscrollen im Dokument → Überblendung wandert mit auf die neue Seite
  T.onScroll = () => { clearTimeout(T.st); T.st = setTimeout(follow, 140); };
  T.api.scrollEl().addEventListener('scroll', T.onScroll, { passive: true });
  // Kopfleiste (Zurück, Tabs, Mehr …) beendet zuerst die Zeitreise
  T.onTop = e => {
    if (!T || !e.target.closest('.ed-top [data-action]')) return;
    const back = e.target.closest('[data-action="ed-back"]');
    closeTimeTravel();
    if (back) { e.stopPropagation(); e.preventDefault(); }
  };
  document.addEventListener('click', T.onTop, true);
  T.onResize = () => { clearTimeout(T.st); T.st = setTimeout(follow, 140); };
  window.addEventListener('resize', T.onResize);
}

function glide(i) {
  if (!T) return;
  i = Math.max(0, Math.min(T.vs.length - 1, i));
  T.strip.scrollTo({ left: i * STEP, behavior: reduced() ? 'auto' : 'smooth' });
  if (reduced()) scrubTo(i);
}

function scrubTo(x) {
  const n = T.vs.length - 1;
  T.x = Math.max(0, Math.min(n, x));
  const r = Math.round(T.x);
  if (r !== T.tick) { T.tick = r; haptic(); info(); }
  if (!T.fromRange) T.range.value = T.x;
  // Miniaturen nahe der Mitte wachsen leicht (Lupen-Effekt)
  T.frames.forEach((f, i) => {
    const d = Math.min(1, Math.abs(i - T.x));
    f.style.transform = `scale(${(1 + 0.16 * (1 - d)).toFixed(3)})`;
    f.classList.toggle('on', i === r);
  });
  apply(T.x);
}

function info() {
  const v = T.vs[T.tick], d = T.dock;
  d.querySelector('[data-label]').textContent = v.label || 'Version';
  d.querySelector('[data-when]').textContent = (v.live ? 'Aktueller Stand · ' : '') + when(v.t) + ' · ' + kb(v.size);
  d.querySelector('[data-sub]').textContent = `${T.vs.length} Versionen · Seite ${T.page + 1} · Version ${T.tick + 1}/${T.vs.length}`;
  const b = d.querySelector('[data-restore]');
  b.disabled = !!v.live;
  b.querySelector('span').textContent = v.live ? 'Das ist der aktuelle Stand' : 'Diese Version wiederherstellen';
}
function when(t) {
  const d = new Date(t), now = new Date(), hm = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const s = (now - d) / 1000;
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.round(s / 60)} Min.`;
  if (d.toDateString() === now.toDateString()) return 'heute, ' + hm;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'gestern, ' + hm;
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' }) + ', ' + hm;
}
const kb = n => n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';

// ---------- Überblend-Ebene auf der Seite ----------
function attachVeil() {
  if (T.veil) { T.veil.remove(); freeCanvas(T.A?.c); freeCanvas(T.B?.c); }
  const el = T.api.pageEl(T.page); if (!el) return;
  const v = document.createElement('div');
  v.className = 'tt-veil';
  v.innerHTML = '<canvas class="tt-a"></canvas><canvas class="tt-b"></canvas><div class="tt-stamp"></div>';
  el.appendChild(v);
  T.veil = v; T.A = { c: v.querySelector('.tt-a'), key: null }; T.B = { c: v.querySelector('.tt-b'), key: null };
  T.w = el.clientWidth; T.h = el.clientHeight;
  requestAnimationFrame(() => v.classList.add('show'));
}

function follow() {
  if (!T) return;
  const p = T.api.current(), el = T.api.pageEl(p);
  if (!el) return;
  if (p === T.page && el.clientWidth === T.w && T.veil?.isConnected) return;
  T.page = p; T.gen++;
  attachVeil(); dropCache(); info(); apply(T.x); prefetch(); thumbs();
}
// Gerenderte Versionen anderer Seiten/Größen freigeben – sonst sammeln sich beim Weiterblättern
// (Versionen × Seiten) große Leinwände an (je bis zu 20 MB)
function dropCache() {
  for (const [k, c] of T.cache) {
    const [, pg, w] = k.split(':');
    if (+pg !== T.page || +w !== T.w) { freeCanvas(c); T.cache.delete(k); }
  }
}

function apply(x) {
  if (!T?.veil) return;
  const n = T.vs.length - 1, a = Math.floor(x), b = Math.min(n, a + 1), f = x - a;
  const va = T.vs[a], vb = T.vs[b];
  let oa, ob = 0;
  if (va.live) oa = 0;                         // „Jetzt“: Ebene durchsichtig, die echte Seite ist zu sehen
  else if (vb.live && f > 0) oa = 1 - f;       // Übergang zur aktuellen Seite: alte Version blendet aus
  else { oa = 1; ob = f; }
  show(T.A, va.live ? null : va, oa);
  show(T.B, ob > 0.002 ? vb : null, ob);
  const stamp = T.veil.querySelector('.tt-stamp');
  const cur = T.vs[Math.round(x)];
  stamp.textContent = cur.live ? '' : cur.label;
  stamp.classList.toggle('show', !cur.live);
}

function show(L, v, o) {
  L.c.style.opacity = o.toFixed(3);
  const key = v ? v.id + ':' + T.page : null;
  if (L.key === key) return;
  L.key = key;
  if (!v) return;
  const hit = T.cache.get(key + ':' + T.w);
  if (hit) return paint(L, hit);
  render(v, T.page).then(c => { if (T && L.key === key && c) paint(L, c); });
}
function paint(L, src) {
  const c = L.c;
  if (c.width !== src.width || c.height !== src.height) { c.width = src.width; c.height = src.height; }
  const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0);
}

// ---------- Versionen rendern ----------
// Vorschau-PDF einer Version: gespeicherte Bytes + Objekte eingebrannt (wie beim Fertigstellen).
// Höchstens 3 Vorschau-PDFs gleichzeitig offen (iOS-Speicher).
function previewPdf(v) {
  if (T.pdfs.has(v.id)) { T.order = T.order.filter(x => x !== v.id).concat(v.id); return T.pdfs.get(v.id); }
  const p = (async () => {
    const raw = await Ver.bytesOf(v);
    let pdf = await loadPdf(raw);
    const objs = JSON.parse(v.objs || '[]').filter(o => o.type !== 'voice' && o.type !== 'slot');
    if (objs.length) {
      try { const out = await flatten(raw, objs, await pageInfos(pdf)); closePdf(pdf); pdf = await loadPdf(out); }
      catch (e) { console.warn('Zeitreise: Objekte konnten nicht eingebrannt werden', e); }
    }
    return pdf;
  })();
  T.pdfs.set(v.id, p); T.order.push(v.id);
  const max = T.api.lowMem() ? 2 : 3;
  while (T.order.length > max) { const id = T.order.shift(); const old = T.pdfs.get(id); T.pdfs.delete(id); old?.then(closePdf).catch(() => {}); }
  return p;
}

// Strikt nacheinander rendern – nie mehrere pdf.js-Renderings gleichzeitig
function serial(fn) { const r = T.chain.then(fn, fn); T.chain = r.catch(() => {}); return r; }

function render(v, i) {
  const t = T, key = v.id + ':' + i + ':' + t.w, gen = t.gen;
  if (t.cache.has(key)) return Promise.resolve(t.cache.get(key));
  return serial(async () => {
    if (T !== t || t.gen !== gen) return null;
    if (t.cache.has(key)) return t.cache.get(key);
    const c = await draw(v, i, t.w, t.h, Math.min(t.api.lowMem() ? 1.5 : 2, window.devicePixelRatio || 1), t.api.lowMem() ? 2.5e6 : 5e6);
    if (T !== t || t.gen !== gen) { freeCanvas(c); return null; }   // inzwischen geschlossen / andere Seite
    t.cache.set(key, c);
    return c;
  }).catch(e => { console.warn(e); return null; });
}

async function draw(v, i, w, h, dpr, maxPx) {
  const pdf = await previewPdf(v);
  const c = document.createElement('canvas');
  let s = dpr;
  if (w * h * s * s > maxPx) s = Math.sqrt(maxPx / (w * h));
  c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  if (i >= pdf.numPages) {
    // Seite gab es in dieser Version (noch) nicht
    g.fillStyle = '#eceef2'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#8a8f99'; g.textAlign = 'center'; g.font = `600 ${Math.round(14 * s)}px -apple-system, sans-serif`;
    g.fillText(`Seite ${i + 1} gibt es in dieser Version nicht`, c.width / 2, c.height / 2);
    return c;
  }
  const page = await pdf.getPage(i + 1);
  const vp0 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: c.width / vp0.width });
  await page.render({ canvasContext: g, viewport: vp }).promise;
  page.cleanup();
  return c;
}

// Alle Versionen der aktuellen Seite vorbereiten – ausgehend von der gewählten Version
function prefetch() {
  const n = T.vs.length, from = Math.round(T.x);
  const idx = [...Array(n).keys()].sort((a, b) => Math.abs(a - from) - Math.abs(b - from));
  for (const i of idx) if (!T.vs[i].live) render(T.vs[i], T.page);
}

// Miniaturen im Filmstreifen: aktuelle Seite jeder Version (aus den großen Renderings verkleinert)
async function thumbs() {
  const t = T, gen = t.gen;
  for (let i = t.vs.length - 1; i >= 0; i--) {
    if (T !== t || t.gen !== gen) return;
    const v = t.vs[i], f = t.frames[i];
    const tc = f.querySelector('canvas');
    let src;
    if (v.live) {
      src = t.api.pageEl(t.page)?.querySelector('canvas:not(.tt-a):not(.tt-b)');
      if (!src?.width) src = await render(v, t.page);
    } else src = await render(v, t.page);
    if (!src || T !== t || t.gen !== gen) continue;
    const H = 84 * Math.min(2, window.devicePixelRatio || 1), W = Math.round(H * src.width / src.height);
    tc.width = W; tc.height = H;
    tc.getContext('2d').drawImage(src, 0, 0, W, H);
    f.classList.add('ready');
  }
}

// ---------- Wiederherstellen & Schließen ----------
async function restore() {
  if (!T) return;
  const v = T.vs[Math.round(T.x)];
  if (!v || v.live) return;
  haptic();
  const api = T.api;
  let bytes;
  try { bytes = await Ver.bytesOf(v); } catch (e) { console.error(e); return toast('Diese Version ist nicht mehr vorhanden', true); }
  closeTimeTravel();
  await api.restore(v, bytes);
}

export function closeTimeTravel() {
  const t = T; if (!t) return;
  T = null;
  clearTimeout(t.st);
  t.api.scrollEl().removeEventListener('scroll', t.onScroll);
  document.removeEventListener('click', t.onTop, true);
  window.removeEventListener('resize', t.onResize);
  t.api.host().classList.remove('tt-on');
  t.dock.classList.remove('show');
  t.veil?.classList.remove('show');
  const done = () => {
    t.dock.remove(); t.veil?.remove();
    for (const c of t.cache.values()) freeCanvas(c);
    t.cache.clear();
    freeCanvas(t.A?.c); freeCanvas(t.B?.c);
    t.frames?.forEach(f => freeCanvas(f.querySelector('canvas')));
    for (const p of t.pdfs.values()) p.then(closePdf).catch(() => {});
    t.pdfs.clear();
  };
  setTimeout(done, reduced() ? 0 : 420);
}
