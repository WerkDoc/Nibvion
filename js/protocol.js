// ================= Kommentar- & Markierungs-Protokoll =================
// Sammelt Markierungen, Notizen, Lesezeichen und Stempel eines Dokuments und erzeugt daraus
// eine übersichtliche Zusammenfassungs-Seite (A4): vorne als Seite 1 einfügen oder als eigene PDF.
import { icon } from './icons.js';
import { toast, busy, sheet, esc, haptic, confirmDlg } from './ui.js';
import { loadPdf, closePdf, pdfjsLib } from './pdfcore.js';
import { db } from './db.js';

const L = () => window.PDFLib;
const MAX_TEXT = 400;

export const KIND_LABEL = { hl: 'Markierung', ul: 'Unterstreichung', strike: 'Durchstreichung', note: 'Notiz', bookmark: 'Lesezeichen', stamp: 'Stempel' };
const KIND_COLOR = { hl: '#ffd84d', ul: '#ff6b57', strike: '#8b93a3', note: '#ffaa33', bookmark: '#3d8bff', stamp: '#9b6cff' };
const OBJ_KIND = { highlight: 'hl', underline: 'ul', strike: 'strike' };
const ANN_KIND = { Highlight: 'hl', Underline: 'ul', Squiggly: 'ul', StrikeOut: 'strike' };

const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
const isHex = c => typeof c === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c);
const rgbHex = c => {
  if (!c || c.length < 3) return null;
  return '#' + [c[0], c[1], c[2]].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
};

// Textitems einer Seite in Ansichtskoordinaten (Scale 1)
async function pageItems(page) {
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const items = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
    const h = Math.hypot(tx[2], tx[3]); if (h < 1) continue;
    const w = it.width; if (!(w > 0.5)) continue;
    items.push({ str: it.str, x: tx[4], top: tx[5] - 0.8 * h, bottom: tx[5] + 0.2 * h, base: tx[5], h, w });
  }
  return { vp, items };
}

// Text unter einem Rechteck (Lesereihenfolge)
function textInRect(items, r) {
  const hits = [];
  for (const it of items) {
    const ov = Math.min(it.bottom, r.y + r.h) - Math.max(it.top, r.y);
    if (ov < 0.35 * Math.min(it.bottom - it.top, r.h)) continue;
    const f0 = (Math.max(it.x, r.x) - it.x) / it.w, f1 = (Math.min(it.x + it.w, r.x + r.w) - it.x) / it.w;
    if (f1 - f0 < 0.02) continue;
    const len = it.str.length;
    const s = it.str.slice(Math.round(Math.max(0, f0) * len), Math.round(Math.min(1, f1) * len));
    if (s.trim()) hits.push({ s, x: it.x + Math.max(0, f0) * it.w, end: it.x + Math.min(1, f1) * it.w, line: Math.round(it.base / Math.max(4, it.h * 0.6)), h: it.h });
  }
  hits.sort((a, b) => a.line - b.line || a.x - b.x);
  let out = '', prev = null;
  for (const h of hits) {
    if (prev) out += (prev.line !== h.line || h.x - prev.end > prev.h * 0.1 || /\s$/.test(prev.s)) ? ' ' : '';
    out += h.s; prev = h;
  }
  return clean(out);
}

// d: Dokument inkl. d.objects, bytes: PDF-Bytes (ohne eingebrannte Objekte)
export async function collectAnnotations(d, bytes) {
  const out = [];
  const objs = d.objects || [];
  let pdf = null;
  const cache = new Map();
  try { if (bytes) pdf = await loadPdf(bytes instanceof ArrayBuffer ? bytes.slice(0) : new Uint8Array(bytes).slice()); } catch (e) { console.warn(e); }
  const items = async i => {
    if (!pdf) return null;
    if (!cache.has(i)) { cache.set(i, (async () => { const p = await pdf.getPage(i + 1); try { return await pageItems(p); } finally { p.cleanup(); } })().catch(() => null)); }
    return cache.get(i);
  };
  try {
    // (a) Markierungen aus Objekten – zusammenhängende Zeilen gleicher Art/Farbe zu einem Eintrag
    const marks = objs.filter(o => OBJ_KIND[o.type]).sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
    const merged = [];
    for (const o of marks) {
      const m = merged[merged.length - 1];
      if (m && m.page === o.page && m.type === o.type && m.color === o.color && o.y > m.last.y + m.last.h * 0.5 && o.y < m.last.y + m.last.h * 1.8 && o.x <= m.last.x + 5) { m.rects.push(o); m.last = o; }
      else merged.push({ page: o.page, type: o.type, color: o.color, rects: [o], last: o });
    }
    for (const m of merged) {
      const pi = await items(m.page);
      const text = pi ? m.rects.map(r => textInRect(pi.items, r)).filter(Boolean).join(' ') : '';
      out.push({ page: m.page, y: m.rects[0].y, kind: OBJ_KIND[m.type], text, color: isHex(m.color) ? m.color : undefined });
    }
    // (b) Notizen / Kommentare (Notiz-Werkzeug: Text mit Hintergrund)
    for (const o of objs) {
      if (o.type === 'text' && o.bg && clean(o.text)) out.push({ page: o.page, y: o.y, kind: 'note', text: clean(o.text), color: isHex(o.bg) ? o.bg : undefined });
    }
    // (d) Stempel: pro Seite zusammenfassen
    const st = new Map();
    for (const o of objs) if ((o.type === 'stamp' || (o.type === 'image' && o.stamp))) { const s = st.get(o.page) || { n: 0, y: o.y }; s.n++; s.y = Math.min(s.y, o.y); st.set(o.page, s); }
    for (const [page, s] of st) out.push({ page, y: s.y, kind: 'stamp', text: s.n === 1 ? '1 Stempel' : `${s.n} Stempel` });
    // (c) Lesezeichen
    if (d.bookmark && Number.isFinite(d.bookmark.page)) out.push({ page: d.bookmark.page, y: (d.bookmark.frac || 0) * 842, kind: 'bookmark', text: 'Lesezeichen gesetzt' });
    // Vorhandene PDF-Annotationen
    if (pdf) {
      for (let i = 0; i < pdf.numPages; i++) {
        let page, anns = [];
        try { page = await pdf.getPage(i + 1); anns = await page.getAnnotations(); } catch { continue; }
        const vp = page.getViewport({ scale: 1 });
        for (const a of anns) {
          const sub = a.subtype, contents = clean(a.contentsObj?.str ?? a.contents);
          const color = rgbHex(a.color);
          if (ANN_KIND[sub]) {
            const rects = [];
            const q = a.quadPoints;
            if (q && q.length) {
              const pts = typeof q[0] === 'object' && q[0] && 'x' in q[0] ? q.flat() : null;
              const nums = pts ? pts.flatMap(p => [p.x, p.y]) : Array.from(q);
              for (let k = 0; k + 7 < nums.length; k += 8) {
                const xs = [0, 2, 4, 6].map(j => nums[k + j]), ys = [1, 3, 5, 7].map(j => nums[k + j]);
                rects.push(vp.convertToViewportRectangle([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]));
              }
            }
            if (!rects.length && a.rect) rects.push(vp.convertToViewportRectangle(a.rect));
            const pi = await items(i);
            const rs = rects.map(r => ({ x: Math.min(r[0], r[2]), y: Math.min(r[1], r[3]), w: Math.abs(r[2] - r[0]), h: Math.abs(r[3] - r[1]) })).sort((p, s) => p.y - s.y || p.x - s.x);
            let text = pi ? rs.map(r => textInRect(pi.items, r)).filter(Boolean).join(' ') : '';
            if (contents) text = text ? `${text} – „${contents}“` : contents;
            out.push({ page: i, y: rs[0]?.y ?? 0, kind: ANN_KIND[sub], text, color });
          } else if ((sub === 'Text' || sub === 'FreeText') && contents) {
            const r = a.rect ? vp.convertToViewportRectangle(a.rect) : [0, 0, 0, 0];
            out.push({ page: i, y: Math.min(r[1], r[3]), kind: 'note', text: contents, color });
          }
        }
        page.cleanup();
      }
    }
  } finally { if (pdf) closePdf(pdf); }
  out.sort((a, b) => a.page - b.page || (a.y || 0) - (b.y || 0));
  return out.map(({ y, ...e }) => e);
}

// ----- PDF erzeugen -----
const hexRgb = (hex, fb = '#8b93a3') => {
  const { rgb } = L(); let h = (isHex(hex) ? hex : fb).slice(1);
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
function winAnsi(font, s) {
  s = String(s).replace(/[‘’‚]/g, '’').replace(/ |\t|[ -  ]/g, ' ').replace(/[‐‑‒]/g, '-').replace(/−/g, '-').replace(/[\r\n]+/g, ' ');
  let o = '';
  for (const ch of s) { try { font.encodeText(ch); o += ch; } catch { /* nicht kodierbar (Emoji …) */ } }
  return o;
}
function wrap(text, font, size, width) {
  const lines = []; let cur = '';
  const fits = t => font.widthOfTextAtSize(t, size) <= width;
  for (const word of text.split(' ')) {
    if (!word) continue;
    const t = cur ? cur + ' ' + word : word;
    if (fits(t)) { cur = t; continue; }
    if (cur) lines.push(cur);
    cur = word;
    while (!fits(cur)) {                       // sehr langes Wort hart trennen
      let k = cur.length - 1; while (k > 1 && !fits(cur.slice(0, k))) k--;
      lines.push(cur.slice(0, k)); cur = cur.slice(k);
    }
  }
  if (cur) lines.push(cur);
  return lines;
}
const rrect = (x, y, w, h, r) => `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;

// entries: [{page, kind, text, color?}] → Uint8Array (A4)
export async function buildProtocolPdf(entries, { title = 'Dokument', date = new Date(), pageCount = 0 } = {}) {
  const { PDFDocument, StandardFonts, rgb } = L();
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595, H = 842, M = 40, CW = W - M * 2, FOOT = 40;
  const ANTH = rgb(0.13, 0.14, 0.16), CORAL = hexRgb('#ff6b57'), ORANGE = hexRgb('#ff8a3d');
  const GRAY = rgb(0.4, 0.42, 0.46), INK = rgb(0.1, 0.11, 0.13), CARD = rgb(0.955, 0.958, 0.965), LINE = rgb(0.86, 0.87, 0.89);
  const pages = [];
  let pg = null, y = 0;
  const T = (s, x, yy, size, font = reg, color = INK) => { const t = winAnsi(font, s); if (t) pg.drawText(t, { x, y: H - yy, size, font, color }); };
  const R = (x, yy, w, h, color) => pg.drawRectangle({ x, y: H - yy - h, width: w, height: h, color });
  const RR = (x, yy, w, h, r, color, border) => pg.drawSvgPath(rrect(0, 0, w, h, r), { x, y: H - yy, color, borderColor: border, borderWidth: border ? 0.7 : 0 });
  const dot = (x, yy, r, color) => pg.drawCircle({ x, y: H - yy, size: r, color });

  const dateStr = (date instanceof Date ? date : new Date(date)).toLocaleDateString('de-DE', { day: '2-digit', month: 'long', year: 'numeric' });
  const total = entries.length;
  const cnt = k => entries.filter(e => k.includes(e.kind)).length;

  const newPage = first => {
    pg = doc.addPage([W, H]); pages.push(pg);
    if (first) {
      R(0, 0, W, 150, ANTH); R(0, 150, W / 2, 4, CORAL); R(W / 2, 150, W / 2, 4, ORANGE);
      R(M, 44, 34, 5, CORAL); R(M + 34, 44, 18, 5, ORANGE);
      T('Anmerkungs-Protokoll', M, 84, 26, bold, rgb(1, 1, 1));
      const tt = wrap(winAnsi(bold, title) || 'Dokument', reg, 12.5, CW)[0] || '';
      T(tt, M, 108, 12.5, reg, rgb(0.86, 0.87, 0.89));
      const bits = [dateStr, total === 1 ? '1 Anmerkung' : `${total} Anmerkungen`];
      if (pageCount) bits.push(pageCount === 1 ? '1 Seite' : `${pageCount} Seiten`);
      T(bits.join('  ·  '), M, 128, 10, reg, rgb(0.66, 0.68, 0.72));
      y = 176;
      const parts = [['Markierungen', cnt(['hl', 'ul', 'strike'])], ['Notizen', cnt(['note'])], ['Lesezeichen', cnt(['bookmark'])], ['Stempel', cnt(['stamp'])]];
      const bw = (CW - 3 * 8) / 4;
      parts.forEach(([l, n], i) => {
        const x = M + i * (bw + 8);
        RR(x, y, bw, 46, 8, CARD, LINE);
        T(String(n), x + 12, y + 24, 17, bold, INK);
        T(l, x + 12, y + 38, 8.5, reg, GRAY);
      });
      y += 46 + 20;
    } else {
      R(0, 0, W, 6, ANTH); R(0, 6, W / 2, 2, CORAL); R(W / 2, 6, W / 2, 2, ORANGE);
      T('Anmerkungs-Protokoll', M, 34, 9, bold, GRAY);
      T(wrap(winAnsi(reg, title), reg, 9, CW - 130)[0] || '', M + 98, 34, 9, reg, GRAY);
      y = 54;
    }
  };

  newPage(true);
  if (!total) {
    RR(M, y, CW, 70, 10, CARD, LINE);
    T('Keine Anmerkungen gefunden', M + 18, y + 30, 12, bold);
    T('In diesem Dokument gibt es keine Markierungen, Notizen, Lesezeichen oder Stempel.', M + 18, y + 48, 9.5, reg, GRAY);
  }

  // je Seite eine Karte
  const groups = new Map();
  for (const e of entries) { if (!groups.has(e.page)) groups.set(e.page, []); groups.get(e.page).push(e); }
  const LH = 13, TS = 10, PAD = 12, HEAD = 34;
  for (const [pageNo, list] of [...groups].sort((a, b) => a[0] - b[0])) {
    const blocks = list.map(e => {
      let t = clean(e.text);
      if (t.length > MAX_TEXT) t = t.slice(0, MAX_TEXT - 1).trimEnd() + '…';
      const lines = wrap(winAnsi(reg, t), reg, TS, CW - PAD * 2 - 22);
      return { e, lines, h: 13 + Math.max(1, lines.length) * LH + 9 };
    });
    let i = 0, cont = false;
    while (i < blocks.length) {
      const avail = H - FOOT - y - PAD;
      if (avail < HEAD + blocks[i].h + 8) { newPage(false); continue; }
      let h = HEAD, j = i;
      while (j < blocks.length && h + blocks[j].h <= avail) { h += blocks[j].h; j++; }
      if (j === i) j = i + 1, h += blocks[i].h;
      h += PAD - 4;
      RR(M, y, CW, h, 10, CARD, LINE);
      const label = `Seite ${pageNo + 1}`;
      const lw = bold.widthOfTextAtSize(label, 9.5) + 18;
      RR(M + PAD, y + 10, lw, 17, 8.5, CORAL);
      T(label, M + PAD + 9, y + 22, 9.5, bold, rgb(1, 1, 1));
      if (cont) T('(Fortsetzung)', M + PAD + lw + 8, y + 22, 8.5, reg, GRAY);
      let cy = y + HEAD;
      for (let k = i; k < j; k++) {
        const b = blocks[k];
        dot(M + PAD + 5, cy + 5, 4, hexRgb(b.e.color, KIND_COLOR[b.e.kind]));
        T(KIND_LABEL[b.e.kind] || 'Eintrag', M + PAD + 17, cy + 8, 8, bold, GRAY);
        b.lines.forEach((ln, n) => T(ln, M + PAD + 17, cy + 13 + LH * (n + 1) - 3, TS, reg, INK));
        if (!b.lines.length) T('–', M + PAD + 17, cy + 13 + LH - 3, TS, reg, GRAY);
        cy += b.h;
      }
      y += h + 12; i = j; cont = true;
      if (i < blocks.length) newPage(false);
    }
  }
  pages.forEach((p, n) => {
    const s = `Seite ${n + 1} von ${pages.length}`;
    p.drawText(s, { x: W - M - reg.widthOfTextAtSize(s, 8), y: 22, size: 8, font: reg, color: GRAY });
    p.drawText('Erstellt mit Nibvion', { x: M, y: 22, size: 8, font: reg, color: GRAY });
    p.drawLine({ start: { x: M, y: 36 }, end: { x: W - M, y: 36 }, thickness: 0.5, color: LINE });
  });
  return doc.save();
}

// Protokoll-Seiten vorne in die PDF einfügen (bytes = fertige PDF ohne offene Objekte)
export async function insertProtocol(bytes, protoBytes) {
  const { PDFDocument } = L();
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const proto = await PDFDocument.load(protoBytes);
  const pages = await src.copyPages(proto, proto.getPageIndices());
  pages.forEach((p, k) => src.insertPage(k, p));
  return src.save();
}

const fmtDate = () => new Date().toLocaleDateString('de-DE', { day: '2-digit', month: 'long', year: 'numeric' });

// ctx: { docBytes, storeResult, saveNewDoc, renderRecents, openDoc }
export async function protocolSheet(d, ctx) {
  if (!d) return;
  busy(true, 'Anmerkungen werden gesammelt …');
  let entries, raw;
  try {
    const f = await db.get('files', d.id);
    raw = f?.data;
    entries = await collectAnnotations(d, raw);
  } catch (e) { console.error(e); busy(false); return toast('Anmerkungen konnten nicht gelesen werden', true); }
  busy(false);
  const base = d.name.replace(/\.pdf$/i, '');
  const n = entries.length;
  const cnt = k => entries.filter(e => k.includes(e.kind)).length;
  const byPage = new Map();
  for (const e of entries) { if (!byPage.has(e.page)) byPage.set(e.page, []); byPage.get(e.page).push(e); }
  const stat = (num, l) => `<div class="pr-stat"><b>${num}</b><span>${l}</span></div>`;
  const body = n ? [...byPage].map(([p, list]) => `
      <div class="pr-card"><span class="pr-badge">Seite ${p + 1}</span>
        ${list.map(e => `<div class="pr-entry"><i class="pr-dot" style="background:${isHex(e.color) ? e.color : KIND_COLOR[e.kind]}"></i><div><small>${KIND_LABEL[e.kind]}</small><p>${esc(e.text.length > MAX_TEXT ? e.text.slice(0, MAX_TEXT - 1) + '…' : e.text) || '<span class="pr-mute">–</span>'}</p></div></div>`).join('')}
      </div>`).join('')
    : `<div class="pr-empty">${icon('note')}<b>Keine Anmerkungen gefunden</b><span>Markiere Text, lege Notizen an oder setze ein Lesezeichen – danach erscheint hier das Protokoll.</span></div>`;
  let asCopy = true;
  sheet({
    title: 'Zusammenfassungs-Seite',
    html: `<div class="pr-head"><div class="pr-bar"></div><b>${esc(base)}</b><span>${fmtDate()} · ${n} ${n === 1 ? 'Anmerkung' : 'Anmerkungen'}</span></div>
      <div class="pr-stats">${stat(cnt(['hl', 'ul', 'strike']), 'Markierungen')}${stat(cnt(['note']), 'Notizen')}${stat(cnt(['bookmark']), 'Lesezeichen')}${stat(cnt(['stamp']), 'Stempel')}</div>
      <div class="pr-list no-swipe">${body}</div>
      <div class="row" style="padding:10px 2px 0;border:0"><span class="row-main"><span class="row-title">Beim Einfügen</span><span class="row-sub" style="display:block">Anmerkungen werden dabei fest ins PDF geschrieben</span></span>
        <div class="seg" data-copy><button data-v="1" class="on">Als Kopie</button><button data-v="0">Original</button></div></div>
      <div class="btn-row" style="flex-direction:column;gap:8px"><button class="btn primary" data-ins>${icon('toc')} Vorne als Seite 1 einfügen</button>
        <button class="btn" data-exp>${icon('download')} Als eigenes PDF exportieren</button></div>`,
    onMount(el, api) {
      el.querySelectorAll('[data-copy] button').forEach(b => b.onclick = () => { asCopy = b.dataset.v === '1'; el.querySelectorAll('[data-copy] button').forEach(x => x.classList.toggle('on', x === b)); haptic(); });
      const make = () => buildProtocolPdf(entries, { title: base, date: new Date(), pageCount: d.pages || 0 });
      el.querySelector('[data-exp]').onclick = async () => {
        api.close(); busy(true, 'Zusammenfassung wird erstellt …');
        try {
          const id = await ctx.saveNewDoc(await make(), `${base} (Zusammenfassung).pdf`);
          busy(false); await ctx.renderRecents?.(); haptic(); toast('Zusammenfassungs-Seite erstellt'); if (id) ctx.openDoc?.(id);
        } catch (e) { console.error(e); busy(false); toast('Das hat nicht geklappt', true); }
      };
      el.querySelector('[data-ins]').onclick = async () => {
        if (!asCopy && d.objects?.length && !(await confirmDlg('Original ersetzen?', 'Deine Änderungen werden fest ins PDF geschrieben und das Original wird um die Zusammenfassungs-Seite ergänzt.', 'Ersetzen', false))) return;
        api.close(); busy(true, 'Zusammenfassung wird eingefügt …');
        try {
          const cur = await ctx.docBytes(d);                       // inkl. eingebrannter Änderungen
          const out = await insertProtocol(cur, await make());
          const id = await ctx.storeResult(d, out, 'Protokoll', asCopy);
          busy(false); await ctx.renderRecents?.(); haptic(); toast('Zusammenfassungs-Seite erstellt');
          if (id) ctx.openDoc?.(id);
        } catch (e) { console.error(e); busy(false); toast('Das hat nicht geklappt', true); }
      };
    },
  });
}
