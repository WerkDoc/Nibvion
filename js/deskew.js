// ================= Auto-Schräglagen-Korrektur (Deskew) für PDF-Seiten =================
// Winkel-Erkennung über horizontale Projektionsprofile: Arbeitskopie (max. 600 px breit) →
// Graustufen → Binarisierung (Otsu) → dunkle Punkte. Für jeden Probewinkel werden die Punkte auf
// gedrehte Zeilen verteilt; die Varianz der Zeilensummen ist am größten, wenn die Textzeilen genau
// waagerecht liegen. Grobsuche −10°…+10° in 0,5°, dann Feinsuche ±0,5° in 0,1°.
// Korrektur: Seite hochauflösend rendern, um den Gegenwinkel drehen (weißes Papier, keine schwarzen
// Ecken), als JPEG per pdf-lib zurück ins PDF. Seiten ohne Schräglage bleiben unverändert (Vektor).
// Alle temporären Leinwände werden sofort freigegeben (width = height = 0).
import { icon } from './icons.js';
import { sheet, toast, busy, haptic, reducedMotion } from './ui.js';
import { loadPdf, closePdf } from './pdfcore.js';

const L = () => window.PDFLib;
const RAD = Math.PI / 180;
const MIN_FIX = 0.05;                     // darunter gilt die Seite als gerade
const free = c => { if (c) { c.width = 0; c.height = 0; } };
const fmtDeg = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1).replace('.', ',') + '°';

// ---------- Erkennung ----------
/**
 * Neigungswinkel der Textzeilen in Grad (positiv = Zeilen fallen nach rechts ab).
 * → { angle, conf } oder null (leere Seite / zu wenig Inhalt)
 */
export function detectSkew(src) {
  const sw = src.width, sh = src.height;
  if (!sw || !sh) return null;
  const s = Math.min(1, 600 / sw), w = Math.max(1, Math.round(sw * s)), h = Math.max(1, Math.round(sh * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  let pts;
  try {
    const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
    x.drawImage(src, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data;
    // Graustufen + Histogramm für Otsu
    const g = new Uint8Array(w * h), hist = new Uint32Array(256);
    for (let i = 0, o = 0; i < g.length; i++, o += 4) { const v = (d[o] * 77 + d[o + 1] * 150 + d[o + 2] * 29) >> 8; g[i] = v; hist[v]++; }
    let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sB = 0, wB = 0, best = 0, thr = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = g.length - wB; if (!wF) break;
      sB += t * hist[t];
      const mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = t; }
    }
    thr = Math.min(thr, 200);
    // Rand (3 %) auslassen: Scan-Kanten und Schatten verfälschen sonst das Profil
    const mx = Math.round(w * 0.03), my = Math.round(h * 0.03);
    const xs = [], ys = [];
    for (let y = my; y < h - my; y++) for (let x2 = mx, i = y * w + mx; x2 < w - mx; x2++, i++) if (g[i] < thr) { xs.push(x2); ys.push(y); }
    const n = xs.length;
    if (n < 150 || n > g.length * 0.5) return null;            // leer oder fast vollflächig dunkel
    // höchstens 60.000 Punkte (gleichmäßig ausgedünnt) – hält jede Probe unter 1 ms
    const step = Math.max(1, Math.floor(n / 60000));
    pts = { xs: Int16Array.from({ length: Math.ceil(n / step) }, (_, k) => xs[k * step]), ys: Int16Array.from({ length: Math.ceil(n / step) }, (_, k) => ys[k * step]), w, h };
  } finally { free(c); }

  const { xs, ys } = pts, n = xs.length, cx = w / 2, cy = h / 2;
  const off = Math.ceil(Math.hypot(w, h)) + 4, bins = new Float64Array(off * 2 + 1);   // halbe Pixel als Zeilen
  const score = deg => {
    const a = deg * RAD, sa = Math.sin(a), ca = Math.cos(a);
    bins.fill(0);
    for (let k = 0; k < n; k++) bins[Math.round(((ys[k] - cy) * ca - (xs[k] - cx) * sa) * 2) + off]++;
    let s2 = 0; for (let b = 0; b < bins.length; b++) s2 += bins[b] * bins[b];
    return s2;                                                 // ∝ Varianz der Zeilensummen (gleiche Punktzahl)
  };
  let bestA = 0, bestS = -1;
  for (let a = -10; a <= 10.0001; a += 0.5) { const sc = score(a); if (sc > bestS) { bestS = sc; bestA = a; } }
  const c0 = bestA;
  for (let k = -5; k <= 5; k++) { const a = c0 + k * 0.1, sc = score(a); if (sc > bestS) { bestS = sc; bestA = a; } }
  // Scheitel der Parabel durch die Nachbarn → Genauigkeit unter 0,1°
  const sL = score(bestA - 0.1), sR = score(bestA + 0.1), den = sL - 2 * bestS + sR;
  const refined = den < 0 ? bestA + 0.05 * (sL - sR) / den : bestA;
  const flat = score(0);
  const angle = Math.round(Math.max(-10, Math.min(10, refined)) * 10) / 10;
  return { angle: Math.abs(angle) < MIN_FIX ? 0 : angle, conf: flat > 0 ? bestS / flat : 1 };
}

// ---------- Drehen ----------
/** Leinwand um `deg` (Uhrzeigersinn) drehen – gleiche Größe, weißer Hintergrund */
export function rotateCanvas(src, deg, out) {
  const w = src.width, h = src.height;
  const c = out || document.createElement('canvas');
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const x = c.getContext('2d');
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.translate(w / 2, h / 2); x.rotate(deg * RAD); x.drawImage(src, -w / 2, -h / 2);
  x.setTransform(1, 0, 0, 1, 0, 0);
  return c;
}

async function renderPage(pdf, i, { maxSide, maxPx }) {
  const page = await pdf.getPage(i + 1);
  try {
    const v1 = page.getViewport({ scale: 1 });
    const s = Math.min(maxSide / Math.max(v1.width, v1.height), Math.sqrt(maxPx / (v1.width * v1.height)), 4);
    const vp = page.getViewport({ scale: s });
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.floor(vp.width)); c.height = Math.max(1, Math.floor(vp.height));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    try { await page.render({ canvasContext: ctx, viewport: vp }).promise; }
    catch (e) { free(c); throw e; }                       // Fehler/Abbruch: Leinwand nicht liegen lassen
    return { c, wPt: v1.width, hPt: v1.height };
  } finally { try { page.cleanup(); } catch {} }
}

const toJpeg = c => new Promise((res, rej) => c.toBlob(b => b ? b.arrayBuffer().then(a => res(new Uint8Array(a)), rej) : rej(new Error('JPEG')), 'image/jpeg', 0.9));

/**
 * Seiten begradigen und neues PDF zurückgeben.
 * angleOf(i) → Korrekturwinkel in Grad oder undefined (= automatisch erkennen)
 * → { bytes, fixed: Anzahl gedrehter Seiten }
 */
export async function deskewPdf(bytes, pages, angleOf, onProgress, alive = () => true) {
  const { PDFDocument } = L();
  const pdf = await loadPdf(bytes.slice(0));
  let fixed = 0;
  try {
    // innerhalb von try: scheitert pdf-lib, wird die pdf.js-Instanz trotzdem beendet
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const list = pages || [...Array(pdf.numPages).keys()];
    for (let k = 0; k < list.length; k++) {
      if (!alive()) return null;
      const i = list[k];
      onProgress && onProgress(k + 1, list.length);
      let deg = angleOf ? angleOf(i) : undefined;
      let hi = null, rot = null;
      try {
        hi = await renderPage(pdf, i, { maxSide: 3000, maxPx: 5.5e6 });
        if (deg === undefined) { const r = detectSkew(hi.c); deg = r ? -r.angle : 0; }
        if (Math.abs(deg) < MIN_FIX) continue;                   // gerade → Seite bleibt Vektor
        rot = rotateCanvas(hi.c, deg);
        free(hi.c);
        const img = await doc.embedJpg(await toJpeg(rot));
        free(rot); rot = null;
        const np = doc.insertPage(i, [hi.wPt, hi.hPt]);
        np.drawImage(img, { x: 0, y: 0, width: hi.wPt, height: hi.hPt });
        doc.removePage(i + 1);
        fixed++;
      } finally { free(hi?.c); free(rot); }
      await new Promise(r => setTimeout(r, 0));
    }
    if (!fixed) return { bytes: null, fixed: 0 };
    return { bytes: await doc.save({ useObjectStreams: true }), fixed };
  } finally { closePdf(pdf); }
}

// ---------- Oberfläche: Vorher/Nachher mit Hilfsgitter und Feinregler ----------
/**
 * @param d    Dokument-Metadaten
 * @param ctx  { docBytes, storeResult, renderRecents, openDoc, beforeOpen? }
 * @param opt  { page, bytes?, onApply?(out, { copy, pages }) – z. B. aus dem Viewer: Bytes direkt übernehmen }
 */
export async function deskewTool(d, ctx = {}, opt = {}) {
  if (!d) return;
  busy(true, 'Seite wird analysiert …');
  let bytes, pdf;
  try {
    bytes = new Uint8Array(opt.bytes ? await opt.bytes : await ctx.docBytes(d));
    pdf = await loadPdf(bytes.slice(0));
  } catch (e) { console.error(e); busy(false); closePdf(pdf); return toast('PDF konnte nicht geladen werden', true); }
  busy(false);
  const N = pdf.numPages;
  let cur = Math.max(0, Math.min(N - 1, opt.page | 0)), scope = 'page', copy = !opt.onApply, running = false, split = 0.5, closed = false, ro = null;
  const auto = new Map();       // Seite → erkannter Korrekturwinkel
  const manual = new Map();     // Seite → von Hand eingestellter Winkel
  let src = null, srcPage = -1, view = null;
  const angleFor = i => manual.has(i) ? manual.get(i) : auto.get(i);

  sheet({
    title: 'Begradigen',
    html: `<p class="th-lead">Schief gescannte oder abfotografierte Seiten werden automatisch gerade gedreht – mit Hilfsgitter zum Prüfen.</p>
      <div class="th-cmp dk-cmp" data-cmp>
        <canvas data-before></canvas><canvas data-after></canvas><div class="dk-grid" data-grid></div>
        <span class="th-tag l">Vorher</span><span class="th-tag r">Nachher</span>
        <div class="th-handle" data-handle><i>${icon('chevronLeft')}${icon('chevronRight')}</i></div>
        <div class="th-wait" data-wait><span class="wf-spin"></span></div>
      </div>
      ${N > 1 ? `<div class="th-pager"><button class="icon-btn" data-prev aria-label="Vorherige Seite">${icon('chevronLeft')}</button><span data-pl></span><button class="icon-btn" data-next aria-label="Nächste Seite">${icon('chevronRight')}</button></div>` : ''}
      <div class="dk-angle"><span class="dk-badge" data-badge>…</span><button class="link-btn" data-auto>Automatisch</button></div>
      <div class="dk-slide"><span>−10°</span><input type="range" class="range" min="-10" max="10" step="0.1" value="0" data-slider aria-label="Feinjustierung in Grad"><span>+10°</span></div>
      ${N > 1 ? `<div class="lbl">Anwenden auf</div><div class="seg th-seg" data-scope><button data-v="page">Nur diese Seite</button><button data-v="all">Alle ${N} Seiten</button></div>` : ''}
      <div class="row" style="padding:12px 2px 2px;border:0"><span class="row-main"><span class="row-title">Als Kopie speichern</span><span class="row-sub" style="display:block">Aus: Original wird ersetzt</span></span>
        <div class="seg" data-copy><button data-v="1">An</button><button data-v="0">Aus</button></div></div>
      <p class="dk-note">Gedrehte Seiten werden als Bild neu gespeichert. Text bei Bedarf danach mit „Text erkennen (OCR)“ durchsuchbar machen.</p>
      <div class="wf-prog th-prog" data-prog hidden><div class="wf-bar"><i data-bar></i></div><span data-pct>0 %</span></div>
      <div class="btn-row"><button class="btn primary" data-go>${icon('rotate')} Begradigen</button></div>`,
    onClose() { closed = true; ro?.disconnect(); free(src); src = null; free(view?.cb); free(view?.ca); closePdf(pdf); pdf = null; },
    onMount(el, api) {
      const cmp = el.querySelector('[data-cmp]'), cb = el.querySelector('[data-before]'), ca = el.querySelector('[data-after]');
      const grid = el.querySelector('[data-grid]'), wait = el.querySelector('[data-wait]'), handle = el.querySelector('[data-handle]');
      const badge = el.querySelector('[data-badge]'), slider = el.querySelector('[data-slider]');
      view = { cb, ca };
      const paintSeg = () => {
        el.querySelectorAll('[data-scope] button').forEach(b => b.classList.toggle('on', b.dataset.v === scope));
        el.querySelectorAll('[data-copy] button').forEach(b => b.classList.toggle('on', (b.dataset.v === '1') === copy));
        const pl = el.querySelector('[data-pl]'); if (pl) pl.textContent = `Seite ${cur + 1} von ${N}`;
      };
      let box = null;                // Maße der Vergleichsfläche – einmal je Geste gemessen, nie pro pointermove
      const measure = () => (box = cmp.getBoundingClientRect());
      ro = new ResizeObserver(() => { box = null; if (!closed) setSplit(split); });   // Drehen/Seitenformat → Griff neu ausrichten
      const setSplit = v => {
        split = Math.max(0, Math.min(1, v));
        const clip = `inset(0 0 0 ${(split * 100).toFixed(2)}%)`;
        ca.style.clipPath = clip; grid.style.clipPath = clip;
        handle.style.transform = `translate3d(${((split - 0.5) * (box || measure()).width).toFixed(1)}px,0,0)`;
      };
      const paintBadge = () => {
        const a = angleFor(cur) ?? 0;
        badge.textContent = Math.abs(a) < MIN_FIX ? 'Seite ist gerade' : `${fmtDeg(a)} korrigiert`;
        badge.classList.toggle('man', manual.has(cur));
        slider.value = a.toFixed(1);
      };
      let raf = 0;
      const drawAfter = () => {
        if (raf) return;
        raf = requestAnimationFrame(() => { raf = 0; if (src && !closed) rotateCanvas(src, angleFor(cur) ?? 0, ca); });
      };
      let job = 0;
      const preview = async () => {
        const my = ++job;
        wait.classList.add('on');
        try {
          if (srcPage !== cur) {
            const r = await renderPage(pdf, cur, { maxSide: 1400, maxPx: 1.3e6 });
            if (my !== job || closed) { free(r.c); return; }
            free(src); src = r.c; srcPage = cur;
          }
          if (!auto.has(cur)) {
            await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
            if (my !== job || closed) return;
            const r = detectSkew(src);
            auto.set(cur, r ? -r.angle : 0);
          }
          const w = src.width, h = src.height;
          cmp.style.aspectRatio = `${w} / ${h}`; box = null;
          cb.width = w; cb.height = h; cb.getContext('2d').drawImage(src, 0, 0);
          rotateCanvas(src, angleFor(cur) ?? 0, ca);
          paintBadge();
          if (!cmp.dataset.shown && !reducedMotion()) {
            cmp.dataset.shown = '1';
            const t0 = performance.now(); measure();
            const step = t => { if (closed) return; const p = Math.min(1, (t - t0) / 900); setSplit(0.5 + Math.sin(p * Math.PI * 2) * 0.18 * (1 - p)); if (p < 1) requestAnimationFrame(step); };
            requestAnimationFrame(step);
          }
        } catch (e) { if (!closed) { console.error(e); toast('Vorschau fehlgeschlagen', true); } }
        finally { if (my === job) wait.classList.remove('on'); }
      };

      const drag = e => { const r = box || measure(); setSplit((e.clientX - r.left) / r.width); };
      cmp.addEventListener('pointerdown', e => { if (running) return; cmp.setPointerCapture?.(e.pointerId); measure(); drag(e); cmp.classList.add('drag'); });
      cmp.addEventListener('pointermove', e => { if (cmp.classList.contains('drag')) drag(e); });
      ['pointerup', 'pointercancel'].forEach(ev => cmp.addEventListener(ev, () => cmp.classList.remove('drag')));

      slider.oninput = () => { if (running) return; manual.set(cur, Math.round(+slider.value * 10) / 10); paintBadge(); drawAfter(); };
      slider.onchange = () => haptic();
      el.querySelector('[data-auto]').onclick = () => { if (running) return; manual.delete(cur); haptic(); paintBadge(); drawAfter(); };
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
        const reset = () => { running = false; go.disabled = false; go.innerHTML = `${icon('rotate')} Begradigen`; prog.hidden = true; };
        try {
          const pages = scope === 'all' ? null : [cur];
          const res = await deskewPdf(bytes, pages, i => angleFor(i), (k, t) => {
            bar.style.transform = `scaleX(${((k - 0.5) / t).toFixed(4)})`; pct.textContent = `Seite ${k}/${t}`;
          }, () => !closed);
          if (!res || closed) return;
          if (!res.fixed) { reset(); return toast(pages ? 'Die Seite ist bereits gerade' : 'Alle Seiten sind bereits gerade'); }
          bar.style.transform = 'scaleX(1)'; pct.textContent = '100 %';
          const msg = `${res.fixed} ${res.fixed === 1 ? 'Seite' : 'Seiten'} begradigt${copy ? ' · als Kopie gespeichert' : ''}`;
          if (opt.onApply) {
            await opt.onApply(res.bytes, { copy, label: 'Begradigt' });
            running = false; api.close(); haptic(); toast(msg);
            return;
          }
          const id = await ctx.storeResult(d, res.bytes, 'Begradigt', copy);
          running = false; api.close(); haptic();
          await ctx.renderRecents?.();
          toast(msg);
          await ctx.beforeOpen?.();
          ctx.openDoc?.(id);
        } catch (e) {
          console.error(e); reset();
          toast('Begradigen hat nicht geklappt', true);
        }
      };
      requestAnimationFrame(() => setSplit(0.5));
      ro.observe(cmp);
      paintSeg(); preview();
    },
  });
}
