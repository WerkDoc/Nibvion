// ================= Bewerbungs- & Unterlagen-Mappe =================
// Mehrere PDFs (Deckblatt, Anschreiben, Lebenslauf, Zeugnisse, Zertifikate …) zu einer Mappe:
//   · Reihenfolge per Ziehen (Griff) oder Hoch/Runter, jeder Abschnitt bekommt einen Titel
//   · Jede Seite wird proportional (ohne Verzerrung) auf DIN A4 eingepasst – Hochformat bleibt
//     A4 hoch, Querformat (z. B. Urkunden) A4 quer; /Rotate und CropBox werden berücksichtigt
//   · Inhaltsverzeichnis nach dem Deckblatt oder auf Seite 1 (Koralle/Anthrazit), exakte Seitenzahlen
//   · Jeder Eintrag ist ein echter interner Link (Link-Annotation mit /GoTo-Aktion auf die Zielseite)
//   · Zusätzlich PDF-Lesezeichen (Outline) – Nibvion zeigt sie als Inhalts-Chip im Viewer
// 100 % lokal mit pdf-lib. Es wird KEINE pdf.js-Instanz und KEIN Canvas angelegt: Vorschaubilder kommen
// aus den gespeicherten Thumbnails (d.thumb), Seitenzahlen aus d.pages. Die pdf-lib-Quelldokumente
// werden nach dem Speichern verworfen (Referenzen gelöscht), damit der Speicher frei wird.
//
// mappeTool({ ctx })   ctx: { allDocs(), docBytes(d), saveNewDoc(bytes, name), openDoc(id), importPdfs() → [ids] }

import { icon } from './icons.js';
import { toast, busy, sheet, esc, haptic } from './ui.js';
import { saveCard } from './savecard.js';

const A4 = [595.28, 841.89];
const L = () => window.PDFLib;

// ---------------------------------------------------------------------------------
// Titel aus dem Dateinamen raten
// ---------------------------------------------------------------------------------
const GUESS = [
  [/deckblatt|titelblatt|cover/i, 'Deckblatt'],
  [/anschreiben|bewerbungsschreiben|motivationsschreiben|cover.?letter/i, 'Anschreiben'],
  [/lebenslauf|\bcv\b|resume|vita/i, 'Lebenslauf'],
  [/arbeitszeugnis/i, 'Arbeitszeugnis'],
  [/schulzeugnis|abschlusszeugnis|abitur|zeugnis/i, 'Zeugnis'],
  [/zertifikat|certificate|urkunde/i, 'Zertifikat'],
  [/bescheinigung|nachweis/i, 'Nachweis'],
  [/referenz/i, 'Referenzen'],
];
export function guessTitle(name) {
  const base = String(name || '').replace(/\.pdf$/i, '');
  for (const [re, t] of GUESS) if (re.test(base)) return t;
  return base.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Dokument';
}

// ---------------------------------------------------------------------------------
// Seitenplan: welche Seite wo landet (reine Funktion – gut testbar)
//   counts = Seiten je Abschnitt, tocPos = 'after' (nach Deckblatt) | 'first' (Seite 1)
// ---------------------------------------------------------------------------------
export const TOC_PER_PAGE = 11;
export function planMappe(counts, tocPos = 'after') {
  const after = tocPos === 'after' && counts.length > 1;
  const entries = after ? counts.map((_, i) => i).slice(1) : counts.map((_, i) => i);
  const tocPages = Math.max(1, Math.ceil(entries.length / TOC_PER_PAGE));
  const starts = []; let no = 1, tocStart;
  if (after) { starts[0] = no; no += counts[0]; tocStart = no; no += tocPages; for (let i = 1; i < counts.length; i++) { starts[i] = no; no += counts[i]; } }
  else { tocStart = no; no += tocPages; counts.forEach((c, i) => { starts[i] = no; no += c; }); }
  return { after, entries, tocPages, tocStart, starts, total: no - 1 };
}

// ---------------------------------------------------------------------------------
// PDF bauen
// ---------------------------------------------------------------------------------
const hex = h => { const n = parseInt(h.slice(1), 16); return L().rgb((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
const mix = (a, b, t) => { const p = x => [x >> 16 & 255, x >> 8 & 255, x & 255], A = p(parseInt(a.slice(1), 16)), B = p(parseInt(b.slice(1), 16)); return L().rgb(...A.map((v, i) => (v + (B[i] - v) * t) / 255)); };
const C = { ink: '#2b2f36', ink2: '#6b7280', mute: '#9aa1ad', line: '#e6e8ec', dot: '#c9ccd3', coral: '#ff5a63', mid: '#ff7d57', orange: '#ffa04f' };

/** Waagrechter Koralle→Orange-Verlauf aus schmalen Streifen (pdf-lib kennt keine Verläufe) */
function gradRect(page, x, y, w, h, steps = 48) {
  const sw = w / steps;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    page.drawRectangle({ x: x + i * sw, y, width: sw + 0.4, height: h, color: t < .5 ? mix(C.coral, C.mid, t * 2) : mix(C.mid, C.orange, (t - .5) * 2) });
  }
}

/** Nur Zeichen, die die Standardschrift (WinAnsi) kennt – sonst „?“ */
function safeText(font, s) {
  return [...String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/[‘’‚]/g, "'")].map(c => { try { font.widthOfTextAtSize(c, 10); return c; } catch { return '?'; } }).join('').trim();
}
function clip(font, s, size, max) {
  if (font.widthOfTextAtSize(s, size) <= max) return s;
  while (s.length > 1 && font.widthOfTextAtSize(s + '…', size) > max) s = s.slice(0, -1);
  return s.trimEnd() + '…';
}
function spaced(page, text, { x, y, size, font, color, tracking }) {
  for (const ch of text) { page.drawText(ch, { x, y, size, font, color }); x += font.widthOfTextAtSize(ch, size) + tracking; }
}

/** Eine Quellseite proportional auf eine neue A4-Seite setzen (Hoch- oder Querformat wie das Original) */
function placeOnA4(out, emb, rot) {
  const { degrees } = L();
  const w = emb.width, h = emb.height, turned = rot === 90 || rot === 270;
  const vw = turned ? h : w, vh = turned ? w : h;
  const land = vw > vh * 1.02;
  const [PW, PH] = land ? [A4[1], A4[0]] : A4;
  const s = Math.min(PW / vw, PH / vh);
  const ox = (PW - vw * s) / 2, oy = (PH - vh * s) / 2;
  const page = out.addPage([PW, PH]);
  if (emb.blank) return page;
  // /Rotate dreht im Uhrzeigersinn, pdf-lib (rotate) gegen den Uhrzeigersinn um (x, y)
  const pos = { 0: [ox, oy], 90: [ox, oy + w * s], 180: [ox + w * s, oy + h * s], 270: [ox + h * s, oy] }[rot] || [ox, oy];
  page.drawPage(emb, { x: pos[0], y: pos[1], xScale: s, yScale: s, rotate: degrees(-rot || 0) });
  return page;
}

function linkTo(out, page, rect, target) {
  const { PDFName } = L(), ctx = out.context;
  const annot = ctx.obj({
    Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], F: 4,
    A: { Type: 'Action', S: 'GoTo', D: [target.ref, PDFName.of('Fit')] },
  });
  page.node.addAnnot(ctx.register(annot));
}

function addOutline(out, items) {
  const { PDFName, PDFHexString, PDFNumber } = L(), ctx = out.context;
  if (!items.length) return;
  const root = ctx.nextRef(), refs = items.map(() => ctx.nextRef());
  items.forEach((it, i) => {
    const d = ctx.obj({ Parent: root, Dest: [it.page.ref, PDFName.of('Fit')] });
    d.set(PDFName.of('Title'), PDFHexString.fromText(it.title));
    if (i > 0) d.set(PDFName.of('Prev'), refs[i - 1]);
    if (i < items.length - 1) d.set(PDFName.of('Next'), refs[i + 1]);
    ctx.assign(refs[i], d);
  });
  const o = ctx.obj({ Type: 'Outlines', First: refs[0], Last: refs[refs.length - 1] });
  o.set(PDFName.of('Count'), PDFNumber.of(items.length));
  ctx.assign(root, o);
  out.catalog.set(PDFName.of('Outlines'), root);
}

function drawToc(page, { font, bold, title, rows, part, parts }) {
  const [W, H] = A4, M = 56;
  gradRect(page, 0, H - 7, W, 7);
  spaced(page, 'INHALT', { x: M, y: H - 78, size: 10, font: bold, color: hex(C.coral), tracking: 2.2 });
  page.drawText(parts > 1 && part > 0 ? 'Inhaltsverzeichnis (Forts.)' : 'Inhaltsverzeichnis', { x: M, y: H - 114, size: 30, font: bold, color: hex(C.ink) });
  let y = H - 140;
  if (title) { page.drawText(clip(font, title, 13, W - 2 * M), { x: M, y, size: 13, font, color: hex(C.ink2) }); y -= 22; }
  gradRect(page, M, y, 56, 4, 16);
  const top = H - 214, RH = 46, numX = W - M;
  const links = [];
  rows.forEach((r, k) => {
    const yt = top - k * RH, base = yt - 22;
    // Nummer im Koralle-Kreis
    page.drawCircle({ x: M + 14, y: base + 4, size: 14, color: mix(C.coral, C.orange, Math.min(1, (r.n - 1) / 8)) });
    const nt = String(r.n).padStart(2, '0'), nw = bold.widthOfTextAtSize(nt, 10);
    page.drawText(nt, { x: M + 14 - nw / 2, y: base + 0.5, size: 10, font: bold, color: L().rgb(1, 1, 1) });
    // Seitenzahl rechtsbündig
    const pt = String(r.page), pw = bold.widthOfTextAtSize(pt, 14);
    page.drawText(pt, { x: numX - pw, y: base, size: 14, font: bold, color: hex(C.ink) });
    // Titel + Untertitel
    const tx = M + 42, tMax = numX - pw - 30 - tx;
    const t = clip(bold, r.title, 13, tMax), tw = bold.widthOfTextAtSize(t, 13);
    page.drawText(t, { x: tx, y: base + 4, size: 13, font: bold, color: hex(C.ink) });
    page.drawText(r.sub, { x: tx, y: base - 10, size: 9, font, color: hex(C.mute) });
    // Punktlinie bis zur Seitenzahl
    for (let x = tx + tw + 10; x < numX - pw - 10; x += 5) page.drawCircle({ x, y: base + 5, size: 0.8, color: hex(C.dot) });
    page.drawLine({ start: { x: M, y: yt - RH + 4 }, end: { x: W - M, y: yt - RH + 4 }, thickness: 0.6, color: hex(C.line) });
    links.push({ rect: [M, yt - RH + 4, W - M, yt + 4], target: r.target });
  });
  // Fuß: feine Verlaufslinie
  gradRect(page, M, 58, W - 2 * M, 1.2, 32);
  if (parts > 1) page.drawText(`Teil ${part + 1} von ${parts}`, { x: M, y: 44, size: 8.5, font, color: hex(C.mute) });
  return links;
}

function stampNumber(page, { font, n, total }) {
  const { width: W } = page.getSize();
  const t = `Seite ${n} von ${total}`, size = 8.5, tw = font.widthOfTextAtSize(t, size);
  // weiße Unterlage, damit die Zahl auch auf Scans lesbar bleibt
  page.drawRectangle({ x: (W - tw) / 2 - 7, y: 14, width: tw + 14, height: 15, color: L().rgb(1, 1, 1), opacity: 0.85 });
  page.drawText(t, { x: (W - tw) / 2, y: 18.5, size, font, color: hex(C.ink2) });
}

/**
 * buildMappe([{ bytes, title }], { title, tocPos: 'after'|'first', numbers }) → Uint8Array
 */
export async function buildMappe(sections, { title = '', tocPos = 'after', numbers = true, onStep } = {}) {
  const { PDFDocument, StandardFonts } = L();
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica), bold = await out.embedFont(StandardFonts.HelveticaBold);
  let srcs = [];
  const secs = [];
  try {
    for (let i = 0; i < sections.length; i++) {
      onStep?.(`Abschnitt ${i + 1} von ${sections.length} wird eingelesen …`, i / sections.length * 0.7);
      const src = await PDFDocument.load(sections[i].bytes, { ignoreEncryption: true });
      // Ausgefüllte Formularfelder ins Seitenbild einbrennen (Widgets gingen beim Einbetten sonst verloren)
      try { const f = src.getForm(); if (f.getFields().length) f.flatten(); } catch (e) { console.warn('Formular', e); }
      srcs.push(src);
      const pages = [];
      for (const p of src.getPages()) {
        const cb = p.getCropBox(), rot = ((p.getRotation().angle % 360) + 360) % 360;
        // Leere Seiten (ohne /Contents) lassen sich nicht einbetten → als leere A4-Seite übernehmen
        const emb = p.node.Contents()
          ? await out.embedPage(p, { left: cb.x, bottom: cb.y, right: cb.x + cb.width, top: cb.y + cb.height })
          : { blank: true, width: cb.width, height: cb.height };
        pages.push({ emb, rot });
      }
      if (!pages.length) throw new Error(`„${sections[i].title}“ hat keine Seiten`);
      secs.push({ title: safeText(bold, sections[i].title) || `Abschnitt ${i + 1}`, pages, first: null });
    }
    const plan = planMappe(secs.map(s => s.pages.length), tocPos);
    const tocPages = [];
    const placeSec = s => s.pages.forEach((p, k) => { const pg = placeOnA4(out, p.emb, p.rot); if (!k) s.first = pg; });
    const placeToc = () => { for (let k = 0; k < plan.tocPages; k++) tocPages.push(out.addPage(A4)); };
    onStep?.('Seiten werden auf DIN A4 gebracht …', 0.75);
    if (plan.after) { placeSec(secs[0]); placeToc(); secs.slice(1).forEach(placeSec); }
    else { placeToc(); secs.forEach(placeSec); }

    // Inhaltsverzeichnis
    onStep?.('Inhaltsverzeichnis wird erstellt …', 0.85);
    const mt = safeText(font, title);
    const rows = plan.entries.map((i, k) => ({
      n: k + 1, title: secs[i].title, page: plan.starts[i], target: secs[i].first,
      sub: secs[i].pages.length === 1 ? '1 Seite' : `Seiten ${plan.starts[i]}–${plan.starts[i] + secs[i].pages.length - 1} · ${secs[i].pages.length} Seiten`,
    }));
    tocPages.forEach((pg, part) => {
      const links = drawToc(pg, { font, bold, title: mt, rows: rows.slice(part * TOC_PER_PAGE, (part + 1) * TOC_PER_PAGE), part, parts: tocPages.length });
      links.forEach(l => linkTo(out, pg, l.rect, l.target));
    });

    if (numbers) out.getPages().forEach((pg, k) => { if (k) stampNumber(pg, { font, n: k + 1, total: plan.total }); });

    // Lesezeichen in Seitenreihenfolge
    const bm = [];
    const tocBm = { title: 'Inhaltsverzeichnis', page: tocPages[0] };
    if (plan.after) { bm.push({ title: secs[0].title, page: secs[0].first }, tocBm); secs.slice(1).forEach(s => bm.push({ title: s.title, page: s.first })); }
    else { bm.push(tocBm); secs.forEach(s => bm.push({ title: s.title, page: s.first })); }
    addOutline(out, bm);

    if (mt) out.setTitle(mt);
    out.setCreator('Nibvion'); out.setProducer('Nibvion'); out.setLanguage('de-DE');
    onStep?.('Mappe wird gespeichert …', 0.92);
    return await out.save();
  } finally {
    srcs.length = 0; srcs = null; secs.length = 0;   // pdf-lib-Quelldokumente freigeben
  }
}

// ---------------------------------------------------------------------------------
// Oberfläche
// ---------------------------------------------------------------------------------
export async function mappeTool({ ctx }) {
  const picked = await pickDocs(ctx, (await ctx.allDocs()), [], 'Unterlagen wählen');
  if (!picked?.length) return;
  editor(picked, ctx);
}

// Mehrfachauswahl (Reihenfolge = Tipp-Reihenfolge) oder Import vom Gerät
function pickDocs(ctx, cands, skip, title) {
  cands = cands.filter(d => !skip.includes(d.id));
  return new Promise(res => {
    const order = [];
    let done = false;
    sheet({
      title,
      html: `<p style="color:var(--text2);margin:0 2px 12px;font-size:14px;line-height:1.4">Tippe die PDFs in der gewünschten Reihenfolge an – z. B. Deckblatt, Anschreiben, Lebenslauf, Zeugnisse. Sortieren und benennen kannst du gleich danach.</p>
        <div class="menu" data-l style="margin-bottom:12px"></div>
        <div class="btn-row"><button class="btn" data-imp>${icon('upload')} Vom Gerät</button><button class="btn primary" data-ok>${icon('check')} Übernehmen</button></div>`,
      onMount(el, api) {
        const l = el.querySelector('[data-l]');
        const paint = () => {
          l.innerHTML = cands.length ? cands.map(d => { const n = order.indexOf(d); return `<button class="row" data-id="${d.id}"><span class="doc-thumb" style="width:34px;height:44px;background-image:url('${d.thumb || ''}')"></span><span class="row-main"><span class="row-title" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(d.name)}</span><span class="row-sub">${d.pages || 1} ${(d.pages || 1) === 1 ? 'Seite' : 'Seiten'}</span></span><span class="mg-num${n >= 0 ? ' on' : ''}">${n >= 0 ? n + 1 : ''}</span></button>`; }).join('')
            : `<div class="empty" style="border:0">Noch keine PDFs vorhanden – importiere sie „Vom Gerät“.</div>`;
          l.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { const d = cands.find(x => x.id === b.dataset.id), k = order.indexOf(d); k >= 0 ? order.splice(k, 1) : order.push(d); haptic(); paint(); });
        };
        el.querySelector('[data-imp]').onclick = async () => {
          const ids = await ctx.importPdfs(); if (!ids?.length) return;
          const all = await ctx.allDocs();
          for (const id of ids) { const d = all.find(x => x.id === id); if (d && !order.includes(d)) { if (!cands.includes(d)) cands.unshift(d); order.push(d); } }
          paint();
        };
        el.querySelector('[data-ok]').onclick = () => { if (!order.length) return toast('Bitte mindestens eine PDF antippen', true); done = true; api.close(); res(order); };
        paint();
      },
      onClose() { if (!done) res(null); },
    });
  });
}

function editor(docs, ctx) {
  let secs = docs.map(d => ({ d, title: guessTitle(d.name) }));
  let tocPos = 'after', numbers = true, mTitle = 'Bewerbungsunterlagen', drag = null;
  const el = document.createElement('div'); el.className = 'idp mg mp';
  el.innerHTML = `
    <div class="mg-head"><button class="icon-btn" data-x aria-label="Zurück">${icon('chevronLeft')}</button><div class="mg-title">Bewerbungsmappe</div><span class="mg-sp"></span></div>
    <div class="mg-list mp-list">
      <div class="mp-set">
        <label class="mp-lbl" for="mp-t">Titel der Mappe</label>
        <input class="field" id="mp-t" maxlength="90" placeholder="z. B. Bewerbung als Mechatroniker – Max Muster" value="${esc(mTitle)}">
        <div class="mp-opt"><span>Inhaltsverzeichnis</span><div class="seg" data-pos><button data-v="after">Nach Deckblatt</button><button data-v="first">Auf Seite 1</button></div></div>
        <label class="mp-opt mp-chk"><span>Seitenzahlen einfügen</span><input type="checkbox" checked><span class="mg-box">${icon('check')}</span></label>
      </div>
      <div class="mp-hint">${icon('info')} Am Griff ziehen oder mit ▲▼ sortieren · Titel antippen zum Ändern</div>
      <div data-rows></div>
    </div>
    <div class="mg-foot">
      <div class="mp-sum" data-sum></div>
      <div class="btn-row" style="margin-top:10px"><button class="btn" data-add aria-label="PDF hinzufügen">${icon('filePlus')}<span class="mp-addt">Hinzufügen</span></button><button class="btn primary" data-go>${icon('toc')} Mappe erstellen</button></div>
    </div>`;
  document.body.appendChild(el);
  const rowsEl = el.querySelector('[data-rows]'), sumEl = el.querySelector('[data-sum]');

  const tocRow = plan => `<div class="mp-toc"><span class="mp-toc-ic">${icon('toc')}</span><span class="mp-main"><b>Inhaltsverzeichnis</b><span>wird automatisch erzeugt · ${plan.tocPages === 1 ? `Seite ${plan.tocStart}` : `Seiten ${plan.tocStart}–${plan.tocStart + plan.tocPages - 1}`} · mit klickbaren Links</span></span></div>`;
  const paint = (moved = -1) => {
    const plan = planMappe(secs.map(s => s.d.pages || 1), tocPos);
    const row = (s, i) => {
      const n = s.d.pages || 1, from = plan.starts[i];
      const cover = plan.after && i === 0;
      return `<div class="mg-row mp-row${i === moved ? ' mp-moved' : ''}" data-i="${i}">
        <div class="doc-thumb mp-th" style="background-image:url('${s.d.thumb || ''}')"></div>
        <div class="mp-main">
          <input class="mp-in" data-t value="${esc(s.title)}" maxlength="80" aria-label="Titel des Abschnitts" enterkeyhint="done">
          <span class="mp-meta">${cover ? '<em>Deckblatt</em>' : ''}${n === 1 ? `S. ${from}` : `S. ${from}–${from + n - 1}`} · ${esc(s.d.name.replace(/\.pdf$/i, ''))}</span>
        </div>
        <div class="mp-ud"><button data-up aria-label="Nach oben" ${i ? '' : 'disabled'}>${icon('chevronUp')}</button><button data-dn aria-label="Nach unten" ${i < secs.length - 1 ? '' : 'disabled'}>${icon('chevronDown')}</button></div>
        <button class="mg-rm" data-rm aria-label="Entfernen">${icon('x')}</button>
        <span class="mg-grip" data-grip aria-label="Ziehen"><i></i><i></i><i></i></span></div>`;
    };
    if (!secs.length) rowsEl.innerHTML = `<div class="empty" style="border:0">Keine PDF gewählt – tippe auf „PDF hinzufügen“.</div>`;
    else rowsEl.innerHTML = plan.after
      ? row(secs[0], 0) + tocRow(plan) + secs.slice(1).map((s, k) => row(s, k + 1)).join('')
      : tocRow(plan) + secs.map(row).join('');
    sumEl.textContent = secs.length ? `${secs.length} ${secs.length === 1 ? 'Abschnitt' : 'Abschnitte'} · ${plan.total} Seiten in DIN A4` : '';
    el.querySelectorAll('[data-pos] button').forEach(b => b.classList.toggle('on', b.dataset.v === tocPos));
    rowsEl.querySelectorAll('.mp-row').forEach(r => {
      const i = +r.dataset.i;
      r.querySelector('[data-t]').oninput = e => { secs[i].title = e.target.value; };
      r.querySelector('[data-t]').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
      r.querySelector('[data-up]').onclick = () => move(i, i - 1);
      r.querySelector('[data-dn]').onclick = () => move(i, i + 1);
      r.querySelector('[data-rm]').onclick = () => { secs.splice(i, 1); haptic(); paint(); };
      r.querySelector('[data-grip]').onpointerdown = e => startDrag(e, r);
    });
    requestAnimationFrame(() => rowsEl.classList.add('static'));   // Einblend-Animation nur beim ersten Mal
  };
  const move = (a, b) => {
    if (b < 0 || b >= secs.length) return;
    const [s] = secs.splice(a, 1); secs.splice(b, 0, s); haptic(); paint(b);
  };

  // Ziehen am Griff: Geisterzeile folgt per transform, Zeilen tauschen beim Überfahren
  const startDrag = (e, row) => {
    if (drag) return;
    e.preventDefault(); haptic();
    const r = row.getBoundingClientRect(), y0 = e.clientY;
    const ghost = row.cloneNode(true); ghost.classList.add('mg-ghost'); ghost.classList.remove('mp-moved');
    Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px' });
    document.body.appendChild(ghost); row.classList.add('ph');
    const mv = ev => {
      ev.preventDefault();
      ghost.style.transform = `translate3d(0,${ev.clientY - y0}px,0) scale(1.03)`;
      const rows = [...rowsEl.querySelectorAll('.mp-row')];
      const over = rows.find(n => { if (n === row) return false; const b = n.getBoundingClientRect(); return ev.clientY > b.top + b.height * .25 && ev.clientY < b.bottom - b.height * .25; });
      if (over) { const a = rows.indexOf(row), b = rows.indexOf(over); if (a < b) over.after(row); else over.before(row); haptic(); }
    };
    const up = () => {
      end();
      const was = secs[+row.dataset.i];
      secs = [...rowsEl.querySelectorAll('.mp-row')].map(n => secs[+n.dataset.i]);
      paint(secs.indexOf(was));
    };
    const end = () => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      ghost.remove(); row.classList.remove('ph'); drag = null;
    };
    drag = { end };
    addEventListener('pointermove', mv, { passive: false }); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };

  const close = () => { drag?.end(); el.classList.add('out'); setTimeout(() => el.remove(), 260); };
  el.querySelector('[data-x]').onclick = () => { haptic(); close(); };
  el.querySelector('#mp-t').oninput = e => { mTitle = e.target.value; };
  el.querySelectorAll('[data-pos] button').forEach(b => b.onclick = () => { tocPos = b.dataset.v; haptic(); paint(); });
  el.querySelector('.mp-chk input').onchange = e => { numbers = e.target.checked; haptic(); };
  el.querySelector('[data-add]').onclick = async () => {
    const more = await pickDocs(ctx, await ctx.allDocs(), secs.map(s => s.d.id), 'PDF hinzufügen');
    if (more?.length) { secs.push(...more.map(d => ({ d, title: guessTitle(d.name) }))); paint(); }
  };
  el.querySelector('[data-go]').onclick = async () => {
    if (!secs.length) return toast('Bitte mindestens eine PDF wählen', true);
    if (tocPos === 'after' && secs.length < 2) return toast('Nach dem Deckblatt braucht es mindestens einen weiteren Abschnitt', true);
    busy(true, 'Mappe wird erstellt …', { progress: 0 });
    try {
      const parts = [];
      for (const s of secs) parts.push({ bytes: await ctx.docBytes(s.d), title: s.title.trim() || guessTitle(s.d.name) });
      const out = await buildMappe(parts, { title: mTitle.trim(), tocPos, numbers, onStep: (t, p) => busy(true, t, { progress: p }) });
      parts.length = 0;
      const base = (mTitle.trim() || 'Bewerbungsmappe').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
      const name = `${base}.pdf`;
      const id = await ctx.saveNewDoc(out, name);
      busy(false); close();
      saveCard({ kind: 'merge', name, sub: 'Mit Inhaltsverzeichnis & Links', getBytes: async () => out });
      ctx.openDoc(id);
    } catch (e) { console.error(e); busy(false); toast(e?.message?.startsWith('„') ? e.message : 'Mappe konnte nicht erstellt werden', true); }
  };
  paint();
}
