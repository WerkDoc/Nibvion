// ================= Kassenbon-Entknitterer & Thermodruck-Restaurator =================
// Jede Seite offscreen rendern → Graustufen → Hintergrund schätzen (Block-Maximum + Weichzeichnen)
// und herausrechnen (entfernt Knitter-Schatten und Vergilbung) → Kontrast schärfen (Unsharp-Mask) →
// adaptiver Sauvola-Schwellenwert (lokaler Mittelwert + Streuung) → Staubpunkte weg.
// Ergebnis: 1-Bit-Schwarz-Weiß-Bild (FlateDecode, sehr klein), per pdf-lib zurück ins PDF.
// Alles lokal im Browser.
import { icon } from './icons.js';
import { sheet, toast, busy, haptic, reducedMotion } from './ui.js';
import { loadPdf, closePdf } from './pdfcore.js';

const L = () => window.PDFLib;

export const THERMO_LEVELS = {
  faded: { k: 0.1, sharp: 1.1, label: 'Blasser Druck' },
  standard: { k: 0.18, sharp: 0.8, label: 'Standard' },
  strong: { k: 0.28, sharp: 0.6, label: 'Starke Knitter' },
};

// ---------- Bildverarbeitung ----------
/** Hintergrund (Papierhelligkeit) über Block-Maxima schätzen, weichzeichnen und herausdividieren */
function flattenBackground(g, w, h) {
  const B = Math.max(8, Math.round(Math.min(w, h) / 40));
  const bw = Math.ceil(w / B), bh = Math.ceil(h / B);
  let sm = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    // 2. hellster Wert im Block (ein einzelner Glanzpunkt zählt nicht)
    let m1 = 0, m2 = 0;
    const y1 = Math.min(h, (by + 1) * B), x1 = Math.min(w, (bx + 1) * B);
    for (let y = by * B; y < y1; y += 2) for (let x = bx * B, o = y * w + x; x < x1; x += 2, o += 2) {
      const v = g[o]; if (v > m1) { m2 = m1; m1 = v; } else if (v > m2) m2 = v;
    }
    sm[by * bw + bx] = m2 || m1;
  }
  // Blöcke voller Text (dunkel) aus den Nachbarn auffüllen: Maximum-Filter 3×3, dann 2× Box-Blur
  const pass = (src, fn) => {
    const dst = new Float32Array(src.length);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      let acc = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx; if (yy < 0 || yy >= bh || xx < 0 || xx >= bw) continue;
        const v = src[yy * bw + xx]; if (fn === 'max') acc = Math.max(acc, v); else { acc += v; n++; }
      }
      dst[y * bw + x] = fn === 'max' ? acc : acc / n;
    }
    return dst;
  };
  sm = pass(pass(pass(sm, 'max'), 'avg'), 'avg');
  // bilinear hochrechnen und normalisieren: Papier → 255
  for (let y = 0; y < h; y++) {
    const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / B - 0.5)), y0 = Math.floor(fy), y1 = Math.min(bh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0, o = y * w; x < w; x++, o++) {
      const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / B - 0.5)), x0 = Math.floor(fx), x1 = Math.min(bw - 1, x0 + 1), tx = fx - x0;
      const a = sm[y0 * bw + x0] + (sm[y0 * bw + x1] - sm[y0 * bw + x0]) * tx;
      const b = sm[y1 * bw + x0] + (sm[y1 * bw + x1] - sm[y1 * bw + x0]) * tx;
      const bg = Math.max(40, a + (b - a) * ty);
      g[o] = Math.min(255, (g[o] * 255) / bg);
    }
  }
}

/** Kontrast-Schärfung: Unsharp-Mask mit 3×3-Box */
function sharpen(g, w, h, amt) {
  const src = g.slice();
  for (let y = 1; y < h - 1; y++) for (let x = 1, o = y * w + 1; x < w - 1; x++, o++) {
    const blur = (src[o - w - 1] + src[o - w] + src[o - w + 1] + src[o - 1] + src[o] + src[o + 1] + src[o + w - 1] + src[o + w] + src[o + w + 1]) / 9;
    const v = src[o] + amt * (src[o] - blur);
    g[o] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
}

/** Sauvola: T = m · (1 + k · (s / R − 1)), Mittelwert/Streuung über gleitende Fenster (Zeilen-Präfixsummen) */
function sauvola(g, w, h, r, k, out) {
  const n = w * h, hs = new Float32Array(n), hq = new Float32Array(n), cx = new Uint16Array(w);
  const ps = new Float64Array(w + 1), pq = new Float64Array(w + 1);
  for (let x = 0; x < w; x++) cx[x] = Math.min(w, x + r + 1) - Math.max(0, x - r);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) { const v = g[row + x]; ps[x + 1] = ps[x] + v; pq[x + 1] = pq[x] + v * v; }
    for (let x = 0; x < w; x++) { const a = Math.max(0, x - r), b = Math.min(w, x + r + 1); hs[row + x] = ps[b] - ps[a]; hq[row + x] = pq[b] - pq[a]; }
  }
  const cs = new Float64Array(w), cq = new Float64Array(w);
  for (let y = 0; y <= Math.min(h - 1, r); y++) for (let x = 0; x < w; x++) { cs[x] += hs[y * w + x]; cq[x] += hq[y * w + x]; }
  for (let y = 0; y < h; y++) {
    const cy = Math.min(h, y + r + 1) - Math.max(0, y - r);
    for (let x = 0, o = y * w; x < w; x++, o++) {
      const cnt = cx[x] * cy, m = cs[x] / cnt, vr = cq[x] / cnt - m * m;
      const s = vr > 0 ? Math.sqrt(vr) : 0;
      const v = g[o];
      const T = m * (1 + k * (s / 128 - 1));
      out[o] = v > 228 ? 1 : v < 55 ? 0 : v <= T ? 0 : 1;      // 0 = Schwarz, 1 = Weiß
    }
    // Fenster eine Zeile weiter schieben
    const add = y + r + 1, rem = y - r;
    if (add < h) for (let x = 0; x < w; x++) { cs[x] += hs[add * w + x]; cq[x] += hq[add * w + x]; }
    if (rem >= 0) for (let x = 0; x < w; x++) { cs[x] -= hs[rem * w + x]; cq[x] -= hq[rem * w + x]; }
  }
}

/** Einzelne schwarze Staubpunkte entfernen, winzige Löcher in Strichen füllen */
function despeckle(b, w, h) {
  const src = b.slice();
  for (let y = 1; y < h - 1; y++) for (let x = 1, o = y * w + 1; x < w - 1; x++, o++) {
    const dark = 8 - (src[o - w - 1] + src[o - w] + src[o - w + 1] + src[o - 1] + src[o + 1] + src[o + w - 1] + src[o + w] + src[o + w + 1]);
    if (!src[o] && dark <= 1) b[o] = 1;
    else if (src[o] && dark >= 7) b[o] = 0;
  }
}

/** RGBA → Bitmaske (0 schwarz / 1 weiß) */
export function restoreBits(rgba, w, h, level = 'standard') {
  const cfg = THERMO_LEVELS[level] || THERMO_LEVELS.standard;
  const g = new Float32Array(w * h);
  for (let i = 0, o = 0; i < g.length; i++, o += 4) {
    const a = rgba[o + 3] / 255;
    // Luminanz, transparente Stellen gelten als Papier
    g[i] = (rgba[o] * 0.299 + rgba[o + 1] * 0.587 + rgba[o + 2] * 0.114) * a + 255 * (1 - a);
  }
  flattenBackground(g, w, h);
  sharpen(g, w, h, cfg.sharp);
  const bits = new Uint8Array(w * h);
  const r = Math.max(7, Math.min(40, Math.round(Math.min(w, h) / 38)));
  sauvola(g, w, h, r, cfg.k, bits);
  despeckle(bits, w, h);
  return bits;
}

function bitsToImageData(bits, w, h) {
  const id = new ImageData(w, h), d = id.data;
  for (let i = 0, o = 0; i < bits.length; i++, o += 4) { const v = bits[i] ? 255 : 17; d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255; }
  return id;
}

/** Bitmaske → 1-Bit-Zeilen für PDF (DeviceGray, 1 = Weiß) */
function packBits(bits, w, h) {
  const stride = (w + 7) >> 3, out = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const row = y * w, o = y * stride;
    for (let x = 0; x < w; x++) if (bits[row + x]) out[o + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return out;
}

// ---------- Rendern ----------
async function renderPage(pdf, i, { maxSide, maxPx }) {
  const page = await pdf.getPage(i + 1);
  const v1 = page.getViewport({ scale: 1 });
  let s = Math.min(maxSide / Math.max(v1.width, v1.height), Math.sqrt(maxPx / (v1.width * v1.height)), 4.2);
  const vp = page.getViewport({ scale: s });
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.floor(vp.width)); c.height = Math.max(1, Math.floor(vp.height));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  try { await page.render({ canvasContext: ctx, viewport: vp }).promise; }
  catch (e) { c.width = c.height = 0; throw e; }              // halbfertige Leinwand nicht liegen lassen
  finally { page.cleanup?.(); }
  return { c, ctx, wPt: v1.width, hPt: v1.height };
}

/** Seiten restaurieren und als neues PDF zurückgeben (andere Seiten bleiben unverändert) */
export async function restorePdf(bytes, pages, level = 'standard', onProgress) {
  const { PDFDocument, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = L();
  const pdf = await loadPdf(bytes.slice(0));
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });   // im try: pdf.js wird auch bei Fehler beendet
    const list = pages || [...Array(pdf.numPages).keys()];
    for (let n = 0; n < list.length; n++) {
      const i = list[n];
      onProgress && onProgress(n + 1, list.length);
      const { c, ctx, wPt, hPt } = await renderPage(pdf, i, { maxSide: 4200, maxPx: 3.5e6 });
      const w = c.width, h = c.height;
      const bits = restoreBits(ctx.getImageData(0, 0, w, h).data, w, h, level);
      c.width = c.height = 0;
      const img = doc.context.flateStream(packBits(bits, w, h), {
        Type: 'XObject', Subtype: 'Image', Width: w, Height: h, ColorSpace: 'DeviceGray', BitsPerComponent: 1,
      });
      const ref = doc.context.register(img);
      // Neue Seite in Ansichtsgröße (Drehung & Beschnitt sind im Bild schon enthalten)
      const np = doc.insertPage(i, [wPt, hPt]);
      const name = np.node.newXObject('Bon', ref);
      np.pushOperators(pushGraphicsState(), concatTransformationMatrix(wPt, 0, 0, hPt, 0, 0), drawObject(name), popGraphicsState());
      doc.removePage(i + 1);
      await new Promise(r => setTimeout(r, 0));      // UI atmen lassen
    }
    return await doc.save({ useObjectStreams: true });
  } finally { closePdf(pdf); }
}

// ---------- Oberfläche: Vorher/Nachher ----------
/**
 * @param d     Dokument-Metadaten
 * @param ctx   { docBytes, storeResult, renderRecents, openDoc, beforeOpen? }
 * @param opts  { page: Startseite (0-basiert) }
 */
export async function thermoSheet(d, ctx, { page = 0 } = {}) {
  if (!d) return;
  busy(true, 'Vorschau wird vorbereitet …');
  let bytes, pdf;
  try {
    bytes = new Uint8Array(await ctx.docBytes(d));
    pdf = await loadPdf(bytes.slice(0));
  } catch (e) { console.error(e); busy(false); return toast('PDF konnte nicht geladen werden', true); }
  busy(false);
  const N = pdf.numPages;
  let cur = Math.max(0, Math.min(N - 1, page | 0)), level = 'standard', scope = N > 1 ? 'all' : 'page', copy = true, running = false, split = 0.5;
  const cache = new Map();   // Seite → Vorher-Canvas (Vorschau-Auflösung)
  let closed = false, ro = null;

  sheet({
    title: 'Thermobon restaurieren',
    html: `<p class="th-lead">Knitter-Schatten und Vergilbung werden herausgerechnet, blasse Schrift wird gestochen scharf schwarz-weiß.</p>
      <div class="th-cmp" data-cmp>
        <canvas data-before></canvas><canvas data-after></canvas>
        <span class="th-tag l">Vorher</span><span class="th-tag r">Nachher</span>
        <div class="th-handle" data-handle><i>${icon('chevronLeft')}${icon('chevronRight')}</i></div>
        <div class="th-wait" data-wait><span class="wf-spin"></span></div>
      </div>
      ${N > 1 ? `<div class="th-pager"><button class="icon-btn" data-prev aria-label="Vorherige Seite">${icon('chevronLeft')}</button><span data-pl></span><button class="icon-btn" data-next aria-label="Nächste Seite">${icon('chevronRight')}</button></div>` : ''}
      <div class="lbl">Stärke</div>
      <div class="seg th-seg" data-lv>${Object.entries(THERMO_LEVELS).map(([k, v]) => `<button data-v="${k}">${v.label}</button>`).join('')}</div>
      ${N > 1 ? `<div class="lbl">Seiten</div><div class="seg th-seg" data-scope><button data-v="page">Nur diese Seite</button><button data-v="all">Alle ${N} Seiten</button></div>` : ''}
      <div class="row" style="padding:12px 2px 2px;border:0"><span class="row-main"><span class="row-title">Als Kopie speichern</span><span class="row-sub" style="display:block">Aus: Original wird ersetzt</span></span>
        <div class="seg" data-copy><button data-v="1">An</button><button data-v="0">Aus</button></div></div>
      <div class="wf-prog th-prog" data-prog hidden><div class="wf-bar"><i data-bar></i></div><span data-pct>0 %</span></div>
      <div class="btn-row"><button class="btn primary" data-go>${icon('wand')} Restaurieren</button></div>`,
    onMount(el, api) {
      const cmp = el.querySelector('[data-cmp]'), cb = el.querySelector('[data-before]'), ca = el.querySelector('[data-after]');
      const wait = el.querySelector('[data-wait]'), handle = el.querySelector('[data-handle]');
      const paintSeg = () => {
        el.querySelectorAll('[data-lv] button').forEach(b => b.classList.toggle('on', b.dataset.v === level));
        el.querySelectorAll('[data-scope] button').forEach(b => b.classList.toggle('on', b.dataset.v === scope));
        el.querySelectorAll('[data-copy] button').forEach(b => b.classList.toggle('on', (b.dataset.v === '1') === copy));
        const pl = el.querySelector('[data-pl]'); if (pl) pl.textContent = `Seite ${cur + 1} von ${N}`;
      };
      let box = null;                // Maße der Vergleichsfläche – einmal je Geste gemessen, nie pro pointermove
      const measure = () => (box = cmp.getBoundingClientRect());
      ro = new ResizeObserver(() => { box = null; if (!closed) setSplit(split); });   // Drehen/Seitenformat → Griff neu ausrichten
      const setSplit = v => {        // Griff per transform (GPU) statt left → kein Layout pro Bewegung
        split = Math.max(0, Math.min(1, v)); ca.style.clipPath = `inset(0 0 0 ${(split * 100).toFixed(2)}%)`;
        handle.style.transform = `translate3d(${((split - 0.5) * (box || measure()).width).toFixed(1)}px,0,0)`;
      };
      let job = 0;
      const preview = async () => {
        const my = ++job;
        wait.classList.add('on');
        try {
          const at = cur;
          let src = cache.get(at);
          if (src) { cache.delete(at); cache.set(at, src); }   // zuletzt benutzt nach hinten
          else {
            src = await renderPage(pdf, at, { maxSide: 1500, maxPx: 1.4e6 });
            if (closed) { src.c.width = src.c.height = 0; return; }
            cache.set(at, src);
            while (cache.size > 3) { const k = cache.keys().next().value; cache.get(k).c.width = cache.get(k).c.height = 0; cache.delete(k); }   // je ~5,6 MB
          }
          if (my !== job) return;
          const { c } = src, w = c.width, h = c.height;
          cmp.style.aspectRatio = `${w} / ${h}`; box = null;
          for (const x of [cb, ca]) { x.width = w; x.height = h; }
          cb.getContext('2d').drawImage(c, 0, 0);
          await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
          if (my !== job) return;
          const bits = restoreBits(src.ctx.getImageData(0, 0, w, h).data, w, h, level);
          if (my !== job) return;
          ca.getContext('2d').putImageData(bitsToImageData(bits, w, h), 0, 0);
          if (!cmp.dataset.shown && !reducedMotion()) {
            // kleiner Hinweis: Regler einmal hin und her schwingen lassen
            cmp.dataset.shown = '1';
            const t0 = performance.now(); measure();
            const step = t => { if (closed) return; const p = Math.min(1, (t - t0) / 900); setSplit(0.5 + Math.sin(p * Math.PI * 2) * 0.18 * (1 - p)); if (p < 1) requestAnimationFrame(step); };
            requestAnimationFrame(step);
          }
        } catch (e) { if (!closed) { console.error(e); toast('Vorschau fehlgeschlagen', true); } }
        finally { if (my === job) wait.classList.remove('on'); }
      };
      // Vorher/Nachher-Regler ziehen
      const drag = e => { const r = box || measure(); setSplit((e.clientX - r.left) / r.width); };
      cmp.addEventListener('pointerdown', e => { if (running) return; cmp.setPointerCapture?.(e.pointerId); measure(); drag(e); cmp.classList.add('drag'); });
      cmp.addEventListener('pointermove', e => { if (cmp.classList.contains('drag')) drag(e); });
      ['pointerup', 'pointercancel'].forEach(ev => cmp.addEventListener(ev, () => cmp.classList.remove('drag')));

      el.querySelectorAll('[data-lv] button').forEach(b => b.onclick = () => { if (running || level === b.dataset.v) return; level = b.dataset.v; haptic(); paintSeg(); preview(); });
      el.querySelectorAll('[data-scope] button').forEach(b => b.onclick = () => { if (running) return; scope = b.dataset.v; haptic(); paintSeg(); });
      el.querySelectorAll('[data-copy] button').forEach(b => b.onclick = () => { if (running) return; copy = b.dataset.v === '1'; haptic(); paintSeg(); });
      const turn = dir => { if (running) return; const n = cur + dir; if (n < 0 || n >= N) return; cur = n; haptic(); paintSeg(); preview(); };
      el.querySelector('[data-prev]')?.addEventListener('click', () => turn(-1));
      el.querySelector('[data-next]')?.addEventListener('click', () => turn(1));

      const prog = el.querySelector('[data-prog]'), bar = el.querySelector('[data-bar]'), pct = el.querySelector('[data-pct]');
      const go = el.querySelector('[data-go]');
      go.onclick = async () => {
        if (running) return;
        running = true; haptic();
        go.disabled = true; go.innerHTML = `<span class="wf-spin"></span> Läuft …`; prog.hidden = false;
        try {
          const pages = scope === 'all' ? null : [cur];
          const out = await restorePdf(bytes, pages, level, (k, t) => { const p = (k - 0.5) / t; bar.style.transform = `scaleX(${p.toFixed(4)})`; pct.textContent = `Seite ${k}/${t}`; });
          bar.style.transform = 'scaleX(1)'; pct.textContent = '100 %';
          const id = await ctx.storeResult(d, out, 'Restauriert', copy);
          running = false; api.close(); haptic();
          await ctx.renderRecents?.();
          const n = pages ? 1 : N;
          toast(`${n} ${n === 1 ? 'Seite' : 'Seiten'} restauriert${copy ? ' · als Kopie gespeichert' : ''}`);
          await ctx.beforeOpen?.();
          ctx.openDoc(id);
        } catch (e) {
          console.error(e); running = false;
          go.disabled = false; go.innerHTML = `${icon('wand')} Restaurieren`; prog.hidden = true;
          toast('Restaurieren hat nicht geklappt', true);
        }
      };
      setSplit(0.5); paintSeg(); preview();
      ro.observe(cmp);
    },
    onClose: () => { closed = true; ro?.disconnect(); for (const { c } of cache.values()) { c.width = c.height = 0; } cache.clear(); closePdf(pdf); },
  });
}
