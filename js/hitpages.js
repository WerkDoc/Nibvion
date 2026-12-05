// ================= Treffer-Seiten-Extraktor: „Alle Seiten mit Begriff X als eigenes PDF“ =================
// Zwei Einstiege: Pille in der Dokument-Suche (js/docsearch.js) und Karte im Werkzeuge-Tab.
// Durchsuchen speicherschonend in Häppchen à 16 Seiten (getTextContent, danach page.cleanup(),
// kurzer Yield) – auch bei 1.000+ Seiten bleibt der RAM auf dem iPhone niedrig. Das neue PDF entsteht
// verlustfrei mit pdf-lib (PDFDocument.create + copyPages), optional mit gelber Hervorhebung.
import { icon } from './icons.js';
import { toast, busy, sheet, esc, haptic } from './ui.js';
import { loadPdf, closePdf } from './pdfcore.js';

const L = () => window.PDFLib;
const CHUNK = 16;
const MAX_RECTS = 300;                         // Hervorhebungen je Seite (Schutz bei Seiten voller Treffer)
const HL_KEY = 'nibvion.hpHl';
const hlOn = () => { try { return localStorage.getItem(HL_KEY) !== '0'; } catch { return true; } };
const hlSet = v => { try { localStorage.setItem(HL_KEY, v ? '1' : '0'); } catch {} };
const yieldNow = () => new Promise(r => setTimeout(r, 0));

// Ein Zeichen → genau ein Vergleichszeichen (klein, ohne Akzente, Leerraum = ' '), damit Positionen 1:1 bleiben
const fc = new Map();
function fold(c) {
  let f = fc.get(c);
  if (f !== undefined) return f;
  if (/\s/.test(c)) f = ' ';
  else { const l = c.toLowerCase(); f = (l.normalize('NFD')[0] || l)[0]; }
  fc.set(c, f); return f;
}
const foldStr = s => { let o = ''; for (let i = 0; i < s.length; i++) o += fold(s[i]); return o.replace(/ +/g, ' ').trim(); };

// „Rechnung, Mahnung“ → ['Rechnung', 'Mahnung'] (ohne Leere und Doppelte)
export function parseTerms(text) {
  const seen = new Set(), out = [];
  for (const t of String(text || '').split(/[,;\n]+/)) {
    const s = t.trim().replace(/\s+/g, ' '), k = foldStr(s);
    if (s && k && !seen.has(k)) { seen.add(k); out.push(s); }
  }
  return out;
}

// Textinhalt einer Seite → gefalteter Text + Zuordnung Zeichen → Textstück/Position
function pageText(tc) {
  let str = '';
  const it = [], of = [];
  const push = (c, k, o) => {
    if (c === ' ' && (!str || str[str.length - 1] === ' ')) return;
    str += c; it.push(k); of.push(o);
  };
  tc.items.forEach((x, k) => {
    const s = x.str || '';
    for (let o = 0; o < s.length; o++) push(fold(s[o]), k, o);
    if (x.hasEOL) push(' ', -1, 0);
  });
  return { str, it, of };
}

// Breitenanteil eines Textstücks über echte Zeichenbreiten (Proportionalschrift) statt Zeichenzahl
let mctx = null;
function frac(str, a, b, x) {
  try {
    if (!mctx) { const c = document.createElement('canvas'); c.width = c.height = 1; mctx = c.getContext('2d'); }
    const fam = /mono|courier/i.test(x.fontName || '') ? 'monospace' : /times|serif/i.test(x.fontName || '') && !/sans/i.test(x.fontName || '') ? 'serif' : 'sans-serif';
    mctx.font = `100px ${fam}`;
    const all = mctx.measureText(str).width;
    if (all > 0) return [mctx.measureText(str.slice(0, a)).width / all, mctx.measureText(str.slice(0, b)).width / all];
  } catch {}
  return [a / str.length, b / str.length];
}

// Treffer [s, e) → Rechtecke in PDF-Koordinaten (unten links, gedreht wie der Text)
function rectsFor(tc, pt, s, e, out) {
  const span = new Map();
  for (let p = s; p < e; p++) {
    const k = pt.it[p]; if (k < 0) continue;
    const r = span.get(k);
    if (r) { r.a = Math.min(r.a, pt.of[p]); r.b = Math.max(r.b, pt.of[p] + 1); } else span.set(k, { a: pt.of[p], b: pt.of[p] + 1 });
  }
  span.forEach(({ a, b }, k) => {
    if (out.length >= MAX_RECTS) return;
    const x = tc.items[k], t = x.transform, len = (x.str || '').length;
    if (!t || !len || !(x.width > 0.5)) return;
    const fh = Math.hypot(t[2], t[3]), dl = Math.hypot(t[0], t[1]);
    if (fh < 1 || dl < 1e-6) return;
    const ux = t[0] / dl, uy = t[1] / dl, nx = -uy, ny = ux;
    const [fa, fb] = frac(x.str, a, b, x), x0 = x.width * fa, desc = 0.22 * fh;
    out.push({ x: t[4] + ux * x0 - nx * desc, y: t[5] + uy * x0 - ny * desc, w: Math.max(1, x.width * (fb - fa)), h: fh * 1.17, rot: Math.atan2(uy, ux) * 180 / Math.PI });
  });
}

/**
 * Durchsucht ein pdf.js-Dokument nach Begriffen – in Häppchen, mit page.cleanup() nach jeder Seite.
 * → { pages: [{ i, count, rects }], total, noText } oder null (abgebrochen)
 */
export async function scanPdf(pdf, terms, { onProgress, alive = () => true } = {}) {
  const qs = terms.map(foldStr).filter(Boolean);
  const n = pdf.numPages, pages = [];
  let total = 0, noText = 0;
  for (let c = 0; c < n; c += CHUNK) {
    for (let i = c; i < Math.min(n, c + CHUNK); i++) {
      if (!alive()) return null;
      let page = null;
      try {
        page = await pdf.getPage(i + 1);
        const tc = await page.getTextContent();
        const pt = pageText(tc);
        if (pt.str.replace(/ /g, '').length < 5) noText++;
        let count = 0;
        const rects = [];
        for (const q of qs) {
          let p = pt.str.indexOf(q);
          while (p >= 0) { count++; rectsFor(tc, pt, p, p + q.length, rects); p = pt.str.indexOf(q, p + q.length); }
        }
        if (count) { pages.push({ i, count, rects }); total += count; }
      } catch (e) { console.warn('Seite', i + 1, e); }
      finally { try { page?.cleanup(); } catch {} }
      onProgress && onProgress(i + 1, n);
    }
    await yieldNow();
  }
  return { pages, total, noText };
}

/** Neue PDF nur aus den gewählten Seiten (0-basiert), optional mit gelben Markierungen je Seite */
export async function buildHitPdf(bytes, idx, rectsOf) {
  const { PDFDocument, rgb, degrees, BlendMode } = L();
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const doc = await PDFDocument.create();
  const copied = await doc.copyPages(src, idx);
  copied.forEach((p, k) => {
    doc.addPage(p);
    const rs = rectsOf ? rectsOf(idx[k]) : null;
    if (!rs?.length) return;
    for (const r of rs) {
      p.drawRectangle({ x: r.x, y: r.y, width: r.w, height: r.h, rotate: degrees(r.rot || 0), color: rgb(1, 0.9, 0.15), opacity: 0.5, blendMode: BlendMode?.Multiply });
    }
  });
  return doc.save();
}

const safePart = s => String(s).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
const defaultName = (docName, terms) => {
  const base = safePart((docName || 'Dokument').replace(/\.pdf$/i, '')) || 'Dokument';
  const t = safePart(terms.join('_')).slice(0, 40) || 'Treffer';
  return `${base}_${t}.pdf`;
};
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

/**
 * Vorschau: Seiten-Chips (abwählbar), Hervorhebung, Name, Speichern/Teilen – in einen Container gerendert.
 * o: { doc, terms, res, getBytes(), rectsFor(i) (async, optional), onSaved(), close() }
 */
function mountPreview(box, o) {
  const { res, terms } = o;
  const sel = new Set(res.pages.map(p => p.i));
  box.innerHTML = `
    <div class="hp-sum">${icon('search')}<span><b>${plural(res.total, 'Treffer', 'Treffer')}</b> auf <b>${plural(res.pages.length, 'Seite', 'Seiten')}</b> für ${terms.map(t => `„${esc(t)}“`).join(', ')}</span></div>
    ${res.noText ? `<div class="hp-note">${plural(res.noText, 'Seite', 'Seiten')} ohne Text (Scan) – dort wird erst nach „Text erkennen (OCR)“ gefunden.</div>` : ''}
    <div class="hp-head"><span class="lbl" style="margin:0">Seiten</span><button class="hp-all" data-all>Keine</button></div>
    <div class="hp-chips no-swipe" data-chips>${res.pages.map(p => `<button class="chip on hp-pg" data-i="${p.i}">S. ${p.i + 1}${p.count > 1 ? `<small>×${p.count}</small>` : ''}</button>`).join('')}</div>
    <label class="hp-opt"><span class="hp-opt-t"><span class="hp-mark">Aa</span>Suchbegriff auf den extrahierten Seiten gelb hervorheben</span><span class="ss-sw"><input type="checkbox" data-hl ${hlOn() ? 'checked' : ''}><i></i></span></label>
    <div class="lbl">Name</div>
    <input class="field" data-name autocomplete="off" autocapitalize="off" value="${esc(defaultName(o.doc?.name, terms))}">
    <div class="btn-row"><button class="btn" data-share>${icon('share')} Teilen / Exportieren</button><button class="btn primary" data-save>${icon('check')} In Nibvion speichern</button></div>`;
  const allBtn = box.querySelector('[data-all]'), save = box.querySelector('[data-save]'), share = box.querySelector('[data-share]');
  const hl = box.querySelector('[data-hl]'), nameIn = box.querySelector('[data-name]');
  const sync = () => {
    const k = sel.size;
    save.disabled = share.disabled = !k;
    save.innerHTML = `${icon('check')} ${k ? `${plural(k, 'Seite', 'Seiten')} speichern` : 'Keine Seite gewählt'}`;
    allBtn.textContent = k === res.pages.length ? 'Keine' : 'Alle';
  };
  box.querySelectorAll('.hp-pg').forEach(b => b.onclick = () => {
    const i = +b.dataset.i; haptic();
    if (sel.has(i)) sel.delete(i); else sel.add(i);
    b.classList.toggle('on', sel.has(i)); sync();
  });
  allBtn.onclick = () => {
    const all = sel.size !== res.pages.length; haptic();
    box.querySelectorAll('.hp-pg').forEach(b => { const i = +b.dataset.i; if (all) sel.add(i); else sel.delete(i); b.classList.toggle('on', all); });
    sync();
  };
  hl.onchange = () => { hlSet(hl.checked); haptic(); };
  const fileName = () => { let s = safePart(nameIn.value.replace(/\.pdf$/i, '')) || 'Treffer-Seiten'; return s + '.pdf'; };
  const build = async () => {
    const idx = [...sel].sort((a, b) => a - b);
    if (!idx.length) return null;
    busy(true, `PDF mit ${plural(idx.length, 'Seite', 'Seiten')} wird erstellt …`);
    try {
      let rmap = null;
      if (hl.checked) {
        rmap = new Map();
        for (const i of idx) rmap.set(i, o.rectsFor ? await o.rectsFor(i) : (res.pages.find(p => p.i === i)?.rects || []));
      }
      const bytes = await o.getBytes();
      const out = await buildHitPdf(bytes, idx, rmap ? i => rmap.get(i) : null);
      return { out, n: idx.length };
    } catch (e) { console.error(e); busy(false); toast('PDF konnte nicht erstellt werden', true); return null; }
  };
  share.onclick = async () => {
    const r = await build(); if (!r) return;
    busy(false); haptic();
    const { shareBytes } = await import('./editor.js');
    shareBytes(r.out, fileName());
  };
  save.onclick = async () => {
    const r = await build(); if (!r) return;
    try {
      const saveNew = o.saveNewDoc || (await import('./app.js')).saveNewDoc;
      const d = o.doc || {};
      const id = await saveNew(r.out, fileName(), d.folder ? { folder: d.folder, idCat: d.idCat } : {});
      busy(false); haptic();
      toast(`Neue PDF mit ${plural(r.n, 'Seite', 'Seiten')} gespeichert`);
      o.onSaved && o.onSaved(id);
    } catch (e) { console.error(e); busy(false); toast('Speichern fehlgeschlagen', true); }
  };
  sync();
}

// ----- Einstieg 1: aus der Dokument-Suche im Viewer -----
// hits: Treffer aus js/docsearch.js ({ page, rects } in Ansichts-Koordinaten bei Zoom 1)
export function fromViewer(api, query, hits) {
  if (!hits?.length) return;
  const byPage = new Map();
  for (const h of hits) {
    let p = byPage.get(h.page);
    if (!p) byPage.set(h.page, p = { i: h.page, count: 0, vr: [] });
    p.count++; if (p.vr.length < MAX_RECTS) p.vr.push(...h.rects);
  }
  const pages = [...byPage.values()].sort((a, b) => a.i - b.i);
  const res = { pages, total: hits.length, noText: 0 };
  const pdf = api.pdf();
  // Ansichts-Rechtecke → PDF-Koordinaten (berücksichtigt gedrehte Seiten und Ränder)
  const rectsFor = async i => {
    const p = byPage.get(i); if (!p || !pdf) return [];
    const vp = (await pdf.getPage(i + 1)).getViewport({ scale: 1 });
    return p.vr.map(r => {
      const [x1, y1] = vp.convertToPdfPoint(r.x, r.y), [x2, y2] = vp.convertToPdfPoint(r.x + r.w, r.y + r.h);
      return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), rot: 0 };
    });
  };
  sheet({
    title: 'Treffer-Seiten als PDF',
    html: '<div data-box></div>',
    onMount(el, sapi) {
      mountPreview(el.querySelector('[data-box]'), {
        doc: api.doc(), terms: [query], res, rectsFor,
        getBytes: () => (api.exportBytes ? api.exportBytes() : new Uint8Array(api.bytes())),
        onSaved: () => sapi.close(),
      });
    },
  });
}

// ----- Einstieg 2: Werkzeuge-Tab → PDF wählen → Begriffe eingeben -----
export async function hitPagesTool(d, ctx = {}) {
  if (!d) return;
  busy(true, 'PDF wird geladen …');
  let bytes;
  try { bytes = await ctx.docBytes(d); }
  catch (e) { console.error(e); busy(false); return toast('PDF konnte nicht geladen werden', true); }
  busy(false);
  let gen = 0, open = true;
  sheet({
    title: 'Treffer-Seiten extrahieren',
    html: `<p class="hp-intro">Alle Seiten, auf denen einer der Begriffe vorkommt, werden zu einer eigenen PDF – z. B. „Rechnung, Mahnung“ oder ein Bauteil-Code.</p>
      <div class="hp-q"><input class="field" data-q placeholder="Begriffe, mit Komma getrennt" autocomplete="off" autocorrect="off" autocapitalize="off" enterkeyhint="search"><button class="btn primary" data-go>${icon('search')} Suchen</button></div>
      <div class="hp-prog" data-prog><div class="hp-track"><i data-bar></i></div><span data-pt></span></div>
      <div data-box></div>`,
    onClose() { open = false; gen++; },
    onMount(el, sapi) {
      const inp = el.querySelector('[data-q]'), go = el.querySelector('[data-go]'), box = el.querySelector('[data-box]');
      const prog = el.querySelector('[data-prog]'), bar = el.querySelector('[data-bar]'), pt = el.querySelector('[data-pt]');
      const run = async () => {
        const terms = parseTerms(inp.value);
        if (!terms.length) { inp.classList.add('bad'); inp.focus(); return; }
        inp.classList.remove('bad'); inp.blur(); haptic();
        const my = ++gen, alive = () => open && my === gen;
        box.innerHTML = ''; go.disabled = true;
        bar.style.transform = 'scaleX(0)'; pt.textContent = 'PDF wird geöffnet …'; prog.classList.add('show');
        let pdf = null, res = null;
        try {
          pdf = await loadPdf(bytes);
          let last = 0;
          res = await scanPdf(pdf, terms, {
            alive,
            onProgress(i, n) {
              const now = performance.now();
              if (i < n && now - last < 80) return;
              last = now;
              bar.style.transform = `scaleX(${(i / n).toFixed(4)})`;
              pt.textContent = `Durchsuche Seite ${i} von ${n} …`;
            },
          });
        } catch (e) { console.error(e); if (alive()) toast('PDF konnte nicht durchsucht werden', true); }
        finally { closePdf(pdf); pdf = null; }
        if (!alive()) return;
        go.disabled = false; prog.classList.remove('show');
        if (!res) return;
        if (!res.pages.length) {
          box.innerHTML = `<div class="hp-none">${icon('search')}<b>Keine Treffer</b>Keiner der Begriffe kommt im Text vor.${res.noText ? ` ${plural(res.noText, 'Seite ist', 'Seiten sind')} gescannt ohne Text – erst mit „Text erkennen (OCR)“ lesbar machen.` : ''}</div>`;
          return;
        }
        haptic();
        mountPreview(box, {
          doc: d, terms, res, getBytes: () => bytes, saveNewDoc: ctx.saveNewDoc,
          onSaved: id => { sapi.close(); ctx.renderRecents && ctx.renderRecents(); ctx.openDoc && ctx.openDoc(id); },
        });
      };
      go.onclick = run;
      inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); run(); } };
      setTimeout(() => inp.focus(), 250);
    },
  });
}
