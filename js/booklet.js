// ================= Broschüren-Druck (Booklet-Ausschießen für Sattelheftung) =================
// Seitenzahl wird mit leeren Seiten auf ein Vielfaches von 4 aufgefüllt, dann je zwei Seiten
// nebeneinander auf A4 quer gesetzt (pdf-lib embedPage) – in Druck-Reihenfolge für Duplex:
//   8 Seiten → Bogen 1: vorn [8 | 1], hinten [2 | 7] · Bogen 2: vorn [6 | 3], hinten [4 | 5]
// Duplex über die kurze Kante (Standard): Rückseiten stehen normal. Über die lange Kante wird jede
// Rückseite um 180° gedreht gesetzt. Rechts-nach-Links-Bindung tauscht linke und rechte Hälfte.
// Vorschau: kleine Seitenbilder (pdf.js, einmal gerendert), Leinwände beim Schließen freigegeben.
import { icon } from './icons.js';
import { sheet, toast, busy, haptic, esc } from './ui.js';
import { loadPdf, closePdf } from './pdfcore.js';

const L = () => window.PDFLib;
const A4Q = [841.89, 595.28];                 // A4 quer in pt
const MM = 72 / 25.4;
const CORAL = '#F25C43';
const PREF = 'nibvion.booklet';

const loadPref = () => { try { return { edge: 'short', rtl: false, gutter: 4, marks: false, ...JSON.parse(localStorage.getItem(PREF) || '{}') }; } catch { return { edge: 'short', rtl: false, gutter: 4, marks: false }; } };
const savePref = o => { try { localStorage.setItem(PREF, JSON.stringify(o)); } catch {} };
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

/**
 * Druck-Reihenfolge berechnen. n = Seiten im Original.
 * → { total (aufgefüllt), blanks, sides: [{ sheet, back, left, right }] } – left/right 1-basiert,
 *   Werte > n sind leere Ausgleichsseiten.
 */
export function bookletOrder(n, { rtl = false } = {}) {
  const total = Math.max(4, Math.ceil(n / 4) * 4), sides = [];
  for (let s = 0; s < total / 4; s++) {
    let f = [total - 2 * s, 2 * s + 1], b = [2 * s + 2, total - 2 * s - 1];
    if (rtl) { f = f.reverse(); b = b.reverse(); }
    sides.push({ sheet: s, back: false, left: f[0], right: f[1] });
    sides.push({ sheet: s, back: true, left: b[0], right: b[1] });
  }
  return { total, blanks: total - n, sides };
}

// Sichtbare Größe einer Quellseite (Beschnittbox + /Rotate)
function pageBox(p) {
  const cb = p.getCropBox(), r = ((p.getRotation().angle % 360) + 360) % 360;
  return { cb, r, w: r % 180 ? cb.height : cb.width, h: r % 180 ? cb.width : cb.height };
}

/**
 * Booklet-PDF erzeugen.
 * o: { edge: 'short' | 'long', rtl, gutter (mm), marks }
 */
export async function buildBooklet(bytes, o = {}, onProgress) {
  const { PDFDocument, degrees, rgb } = L();
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  try { src.getForm().flatten(); } catch {}            // Formularfelder sichtbar übernehmen
  const pages = src.getPages(), n = pages.length;
  const { sides, blanks } = bookletOrder(n, o);
  const out = await PDFDocument.create();
  out.setTitle(`${o.title || 'Broschüre'} – Booklet`);
  out.setProducer('Nibvion'); out.setCreator('Nibvion');

  // Jede Quellseite genau einmal einbetten (in Häppchen, damit die UI atmen kann)
  const emb = new Array(n);
  for (let i = 0; i < n; i += 24) {
    const part = pages.slice(i, i + 24);
    const boxes = part.map(p => { const b = p.getCropBox(); return { left: b.x, bottom: b.y, right: b.x + b.width, top: b.y + b.height }; });
    const e = await out.embedPages(part, boxes);
    e.forEach((x, k) => { emb[i + k] = x; });
    onProgress && onProgress(Math.min(n, i + 24) / n * 0.5);
    await new Promise(r => setTimeout(r, 0));
  }

  const [W, H] = A4Q, g = Math.max(0, +o.gutter || 0) * MM;
  const cellW = (W - g) / 2, mark = o.marks ? 7 * MM : 0;       // Platz für Marken oben/unten
  const cellH = H - 2 * mark;
  const ink = rgb(0.35, 0.35, 0.35);

  for (let k = 0; k < sides.length; k++) {
    const s = sides[k], page = out.addPage([W, H]);
    const flip = o.edge === 'long' && s.back;                    // Rückseite 180° (Wendung lange Kante)
    const bounds = [];
    [[s.left, 0], [s.right, 1]].forEach(([no, half]) => {
      if (no > n) return;                                        // leere Ausgleichsseite
      const p = pages[no - 1], e = emb[no - 1], { r, w, h } = pageBox(p);
      const sc = Math.min(cellW / w, cellH / h);
      const vw = w * sc, vh = h * sc;
      // Zelle: links [0, cellW], rechts [cellW + g, W] – Seite darin zentriert
      let x = (half ? cellW + g : 0) + (cellW - vw) / 2, y = mark + (cellH - vh) / 2;
      let rot = r;
      if (flip) { x = W - x - vw; y = H - y - vh; rot = (r + 180) % 360; }
      bounds.push([x, x + vw, y, y + vh]);
      // pdf-lib dreht gegen den Uhrzeigersinn um (x, y); /Rotate dreht im Uhrzeigersinn
      const ew = e.width * sc, eh = e.height * sc;
      const at = rot === 90 ? [x, y + ew] : rot === 180 ? [x + ew, y + eh] : rot === 270 ? [x + eh, y] : [x, y];
      page.drawPage(e, { x: at[0], y: at[1], width: ew, height: eh, rotate: degrees(-rot) });
    });
    if (o.marks) {
      // Faltmarke (gestrichelt) in der Mitte oben/unten, Schnittmarken an den Außenkanten
      const cx = W / 2, len = mark * 0.8;
      for (const [y0, y1] of [[H, H - len], [0, len]]) page.drawLine({ start: { x: cx, y: y0 }, end: { x: cx, y: y1 }, thickness: 0.5, color: ink, dashArray: [2, 2] });
      if (bounds.length) {
        const x0 = Math.min(...bounds.map(b => b[0])), x1 = Math.max(...bounds.map(b => b[1]));
        for (const x of [x0, x1]) for (const [y0, y1] of [[H, H - len], [0, len]]) page.drawLine({ start: { x, y: y0 }, end: { x, y: y1 }, thickness: 0.4, color: ink });
      }
    }
    if (k % 16 === 15) { onProgress && onProgress(0.5 + (k + 1) / sides.length * 0.45); await new Promise(r => setTimeout(r, 0)); }
  }
  const res = await out.save({ useObjectStreams: true });
  onProgress && onProgress(1);
  return { bytes: res, sheets: sides.length / 2, blanks, n };
}

// ---------- Vorschau ----------
// Kleine Seitenbilder der Seiten, die auf den ersten zwei Bögen landen (höchstens 8 Seiten)
async function thumbs(pdf, list, H = 150) {
  const map = new Map();
  for (const no of list) {
    if (no > pdf.numPages || map.has(no)) continue;
    let page = null;
    try {
      page = await pdf.getPage(no);
      const v1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: H / v1.height });
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(vp.width)); c.height = Math.max(1, Math.round(vp.height));
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      try { await page.render({ canvasContext: ctx, viewport: vp }).promise; }
      catch (e) { c.width = c.height = 0; throw e; }          // fehlgeschlagene Vorschau nicht liegen lassen
      map.set(no, c);
    } catch (e) { console.warn('Vorschau Seite', no, e); }
    finally { try { page?.cleanup(); } catch {} }
  }
  return map;
}

// Eine Bogenseite zeichnen: Papier, zwei Seiten, Mittelfalz gestrichelt in Koralle
function drawSide(cv, side, th, n, o) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const CW = 260, CH = Math.round(CW * A4Q[1] / A4Q[0]);
  cv.width = CW * dpr; cv.height = CH * dpr;
  const x = cv.getContext('2d');
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.fillStyle = '#fff'; x.fillRect(0, 0, CW, CH);
  const g = Math.max(0, +o.gutter || 0) * CW / 297;              // mm → Vorschau-Pixel (A4 quer = 297 mm)
  const cw = (CW - g) / 2, pad = 6;
  [[side.left, 0], [side.right, 1]].forEach(([no, half]) => {
    const x0 = half ? cw + g : 0;
    const c = no <= n ? th.get(no) : null;
    if (c) {
      const sc = Math.min((cw - pad * 2) / c.width, (CH - pad * 2) / c.height);
      const w = c.width * sc, h = c.height * sc;
      x.drawImage(c, x0 + (cw - w) / 2, (CH - h) / 2, w, h);
      x.strokeStyle = 'rgba(0,0,0,.12)'; x.lineWidth = 1; x.strokeRect(x0 + (cw - w) / 2 + 0.5, (CH - h) / 2 + 0.5, w - 1, h - 1);
    } else if (no > n) {
      x.fillStyle = '#f3f3f5'; x.fillRect(x0 + pad, pad, cw - pad * 2, CH - pad * 2);
      x.fillStyle = '#9aa0aa'; x.font = '600 11px -apple-system, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText('leer', x0 + cw / 2, CH / 2);
    }
    // Seitenzahl als kleines Abzeichen
    const lbl = String(no), bw = 10 + lbl.length * 7;
    x.fillStyle = 'rgba(30,32,36,.82)';
    x.beginPath(); x.roundRect ? x.roundRect(x0 + cw / 2 - bw / 2, CH - 22, bw, 16, 8) : x.rect(x0 + cw / 2 - bw / 2, CH - 22, bw, 16); x.fill();
    x.fillStyle = '#fff'; x.font = '700 10.5px -apple-system, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(lbl, x0 + cw / 2, CH - 14);
  });
  // Mittelfalz
  x.strokeStyle = CORAL; x.lineWidth = 1.4; x.setLineDash([5, 4]);
  x.beginPath(); x.moveTo(CW / 2, 2); x.lineTo(CW / 2, CH - 2); x.stroke(); x.setLineDash([]);
}

const safePart = s => String(s).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Oberfläche.
 * @param d    Dokument-Metadaten
 * @param ctx  { docBytes, saveNewDoc, renderRecents, openDoc }
 * @param opt  { bytes?: fertige Bytes (z. B. aus dem Viewer mit Änderungen), share?: (bytes, name) => … }
 */
export async function bookletTool(d, ctx = {}, opt = {}) {
  if (!d) return;
  busy(true, 'Vorschau wird vorbereitet …');
  let bytes, pdf;
  try {
    bytes = opt.bytes ? new Uint8Array(await opt.bytes) : new Uint8Array(await ctx.docBytes(d));
    pdf = await loadPdf(bytes.slice(0));
  } catch (e) { console.error(e); busy(false); closePdf(pdf); return toast('PDF konnte nicht geladen werden', true); }
  const n = pdf.numPages;
  const o = loadPref();
  const first = bookletOrder(n, o).sides.slice(0, 4);
  let th = new Map();
  try { th = await thumbs(pdf, [...new Set(first.flatMap(s => [s.left, s.right]))]); } catch {}
  busy(false);
  const base = safePart((d.name || 'Dokument').replace(/\.pdf$/i, '')) || 'Dokument';
  let running = false, closed = false, prevEl = null;

  sheet({
    title: 'Broschüren-Druck',
    html: `<p class="bk-lead">Die Seiten werden so auf A4 quer angeordnet, dass du die Blätter doppelseitig druckst, in der Mitte faltest und ein fertiges Heft hast (Sattelheftung).</p>
      <div class="bk-sum" data-sum></div>
      <div class="bk-prev no-swipe" data-prev></div>
      <div class="lbl">Duplex-Druck</div>
      <div class="seg th-seg" data-edge><button data-v="short">Kurze Kante</button><button data-v="long">Lange Kante</button></div>
      <div class="lbl">Bindung</div>
      <div class="seg th-seg" data-rtl><button data-v="0">Links → Rechts</button><button data-v="1">Rechts → Links</button></div>
      <div class="lbl bk-glbl"><span>Bundsteg (Abstand an der Falz)</span><b data-gv></b></div>
      <input type="range" class="range" min="0" max="20" step="1" data-gutter>
      <label class="hp-opt"><span class="hp-opt-t">Schnitt- & Faltmarken oben und unten</span><span class="ss-sw"><input type="checkbox" data-marks><i></i></span></label>
      <div class="lbl">Name</div>
      <input class="field" data-name autocomplete="off" autocapitalize="off" value="${esc(base + '_Booklet.pdf')}">
      <div class="wf-prog th-prog" data-prog hidden><div class="wf-bar"><i data-bar></i></div><span data-pct>0 %</span></div>
      <div class="btn-row"><button class="btn" data-share aria-label="Drucken oder teilen">${icon('share')} Drucken</button><button class="btn primary" data-save aria-label="In Nibvion speichern">${icon('check')} Speichern</button></div>`,
    onClose() {
      closed = true; for (const c of th.values()) c.width = c.height = 0; th.clear(); closePdf(pdf); pdf = null;
      const pe = prevEl;                                       // nach der Schließ-Animation (420 ms) freigeben – kein Aufblitzen
      setTimeout(() => pe?.querySelectorAll('canvas').forEach(c => { c.width = c.height = 0; }), 450);   // Bogen-Vorschauen (je ~0,8 MB)
    },
    onMount(el, api) {
      const prev = prevEl = el.querySelector('[data-prev]'), sum = el.querySelector('[data-sum]');
      const gIn = el.querySelector('[data-gutter]'), gv = el.querySelector('[data-gv]'), marks = el.querySelector('[data-marks]');
      const nameIn = el.querySelector('[data-name]');
      gIn.value = o.gutter; marks.checked = !!o.marks;

      // Zwei Bögen, je Vorder- und Rückseite – Rückseite bei „lange Kante“ mit 180°-Hinweis
      prev.innerHTML = [0, 1].filter(s => s < Math.ceil(Math.max(4, n) / 4)).map(s => `
        <div class="bk-sheet"><div class="bk-st">Bogen ${s + 1}</div>
          <figure><canvas data-c="${s * 2}"></canvas><figcaption>Vorderseite</figcaption></figure>
          <figure><canvas data-c="${s * 2 + 1}"></canvas><figcaption data-cap="${s * 2 + 1}">Rückseite</figcaption></figure>
        </div>`).join('');

      const paint = async () => {
        if (closed) return;                                   // z. B. Regler-rAF nach dem Schließen: nichts neu anlegen
        el.querySelectorAll('[data-edge] button').forEach(b => b.classList.toggle('on', b.dataset.v === o.edge));
        el.querySelectorAll('[data-rtl] button').forEach(b => b.classList.toggle('on', (b.dataset.v === '1') === !!o.rtl));
        gv.textContent = `${o.gutter} mm`;
        const ord = bookletOrder(n, o);
        sum.innerHTML = `${icon('book')}<span><b>${plural(n, 'Seite', 'Seiten')}</b> → <b>${plural(ord.total / 4, 'Bogen', 'Bögen')}</b> A4 quer (${ord.total / 2} Druckseiten)${ord.blanks ? `<small>${plural(ord.blanks, 'leere Ausgleichsseite', 'leere Ausgleichsseiten')} hinzugefügt</small>` : ''}</span>`;
        const need = [...new Set(ord.sides.slice(0, 4).flatMap(s => [s.left, s.right]))].filter(x => x <= n && !th.has(x));
        if (need.length && pdf) { const more = await thumbs(pdf, need); if (closed) { for (const c of more.values()) c.width = c.height = 0; return; } more.forEach((c, k) => th.set(k, c)); }
        ord.sides.slice(0, 4).forEach((s, k) => {
          const cv = prev.querySelector(`[data-c="${k}"]`); if (cv) drawSide(cv, s, th, n, o);
          const cap = prev.querySelector(`[data-cap="${k}"]`);
          if (cap) cap.textContent = o.edge === 'long' ? 'Rückseite · wird 180° gedreht gedruckt' : 'Rückseite';
        });
      };
      const set = (k, v) => { if (running) return; o[k] = v; savePref(o); haptic(); paint(); };
      el.querySelectorAll('[data-edge] button').forEach(b => b.onclick = () => set('edge', b.dataset.v));
      el.querySelectorAll('[data-rtl] button').forEach(b => b.onclick = () => set('rtl', b.dataset.v === '1'));
      let gt = 0;
      gIn.oninput = () => { o.gutter = +gIn.value; gv.textContent = `${o.gutter} mm`; cancelAnimationFrame(gt); gt = requestAnimationFrame(() => { savePref(o); paint(); }); };
      marks.onchange = () => { o.marks = marks.checked; savePref(o); haptic(); };

      const prog = el.querySelector('[data-prog]'), bar = el.querySelector('[data-bar]'), pct = el.querySelector('[data-pct]');
      const save = el.querySelector('[data-save]'), share = el.querySelector('[data-share]');
      const fileName = () => (safePart(nameIn.value.replace(/\.pdf$/i, '')) || base + '_Booklet') + '.pdf';
      const build = async () => {
        if (running) return null;
        running = true; save.disabled = share.disabled = true; prog.hidden = false;
        try {
          const r = await buildBooklet(bytes, { ...o, title: base }, p => { bar.style.transform = `scaleX(${p.toFixed(3)})`; pct.textContent = Math.round(p * 100) + ' %'; });
          return r;
        } catch (e) { console.error(e); toast('Broschüre konnte nicht erstellt werden', true); return null; }
        finally { running = false; save.disabled = share.disabled = false; setTimeout(() => { prog.hidden = true; bar.style.transform = 'scaleX(0)'; }, 400); }
      };
      const note = r => r.blanks ? ` · ${plural(r.blanks, 'leere Ausgleichsseite', 'leere Ausgleichsseiten')} hinzugefügt` : '';
      share.onclick = async () => {
        haptic();
        const r = await build(); if (!r || closed) return;
        const shareFn = opt.share || (await import('./editor.js')).shareBytes;
        shareFn(r.bytes, fileName());
        toast(`Broschüre mit ${plural(r.sheets, 'Bogen', 'Bögen')} erstellt${note(r)}`);
      };
      save.onclick = async () => {
        haptic();
        const r = await build(); if (!r || closed) return;
        try {
          busy(true, 'Broschüre wird gespeichert …');
          const id = await ctx.saveNewDoc(r.bytes, fileName(), d.folder ? { folder: d.folder, idCat: d.idCat } : {});
          busy(false); api.close();
          toast(`Broschüre gespeichert · ${plural(r.sheets, 'Bogen', 'Bögen')}${note(r)}`);
          await ctx.renderRecents?.();
          ctx.openDoc?.(id);
        } catch (e) { console.error(e); busy(false); toast('Speichern fehlgeschlagen', true); }
      };
      paint();
    },
  });
}
