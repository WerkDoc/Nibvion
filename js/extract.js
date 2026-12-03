// ================= Seitenbereich-Extraktor: „1-3, 7, 12-15“ → neue PDF =================
// Eingabefeld mit Live-Vorschau der erkannten Seiten und Validierung. Das neue PDF entsteht lokal mit
// pdf-lib (nur die gewählten Seiten, in der eingegebenen Reihenfolge) und wird gespeichert oder geteilt.
import { icon } from './icons.js';
import { toast, busy, sheet, esc, haptic } from './ui.js';
import { loadPdf, closePdf } from './pdfcore.js';
import { parseRanges, groupLabel } from './split.js';

const L = () => window.PDFLib;

// Eingabe → { pages: [0-basiert, ohne Doppelte] } oder { error }
export function parsePages(text, n) {
  const r = parseRanges(text, n);
  if (r.error) return r;
  const seen = new Set(), pages = [];
  for (const g of r.groups) for (const p of g) if (!seen.has(p)) { seen.add(p); pages.push(p); }
  return { pages };
}

export async function extractPdfPages(bytes, pages) {
  const { PDFDocument } = L();
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const doc = await PDFDocument.create();
  (await doc.copyPages(src, pages)).forEach(p => doc.addPage(p));
  return doc.save();
}

// d: Dokument, ctx: { docBytes, saveNewDoc?, renderRecents?, openDoc? }, opt: { bytes } (z. B. aus dem Editor)
export async function extractSheet(d, ctx = {}, opt = {}) {
  if (!d) return;
  busy(true, 'PDF wird geladen …');
  let bytes = opt.bytes, pdf;
  try { bytes = bytes || await ctx.docBytes(d); pdf = await loadPdf(bytes); }
  catch (e) { console.error(e); busy(false); return toast('PDF konnte nicht geladen werden', true); }
  busy(false);
  const n = pdf.numPages;
  closePdf(pdf);
  const base = (d.name || 'Dokument').replace(/\.pdf$/i, '');
  sheet({
    title: 'Seitenbereiche extrahieren',
    html: `<p style="color:var(--text2);margin:0 2px 10px;font-size:14px;line-height:1.4">Aus dieser PDF (${n} ${n === 1 ? 'Seite' : 'Seiten'}) entsteht eine neue PDF genau aus den Seiten, die du eingibst.</p>
      <input class="field" data-r placeholder="z. B. 1-3, 7, 12-15" inputmode="text" autocomplete="off" autocapitalize="off">
      <div class="sp-sum" data-sum style="margin:10px 2px 0;font-size:14px;line-height:1.7;min-height:26px"></div>
      <div class="chips no-swipe" data-q style="margin-top:8px"><button class="chip" data-v="1-${Math.min(3, n)}">Anfang</button><button class="chip" data-v="${n}">Letzte Seite</button>${n > 2 ? `<button class="chip" data-v="1, ${n}">Erste &amp; letzte</button>` : ''}</div>
      <div class="btn-row"><button class="btn" data-share>${icon('share')} Teilen</button><button class="btn primary" data-save>${icon('check')} Als neue PDF speichern</button></div>`,
    onMount(el, api) {
      const inp = el.querySelector('[data-r]'), sum = el.querySelector('[data-sum]');
      const save = el.querySelector('[data-save]'), share = el.querySelector('[data-share]');
      const cur = () => parsePages(inp.value, n);
      const update = () => {
        const r = cur(), ok = !r.error && r.pages?.length;
        save.disabled = share.disabled = !ok;
        if (!inp.value.trim()) { sum.innerHTML = '<span style="color:var(--text3)">Seiten oder Bereiche eingeben, mit Komma getrennt</span>'; inp.classList.remove('bad'); return; }
        inp.classList.toggle('bad', !!r.error);
        if (r.error) { sum.innerHTML = `<span class="sp-err">${esc(r.error)}</span>`; return; }
        const p = r.pages;
        sum.innerHTML = `Erkannt: <b>${p.length} ${p.length === 1 ? 'Seite' : 'Seiten'}</b> – ${p.length <= 24 ? p.map(i => `<span class="sp-tag">${i + 1}</span>`).join('') : `<span class="sp-tag">${esc(groupLabel(p))}</span>`}`;
      };
      const build = async busyMsg => {
        const r = cur(); if (r.error || !r.pages.length) return null;
        busy(true, busyMsg);
        try { const out = await extractPdfPages(bytes, r.pages); return { out, pages: r.pages }; }
        catch (e) { console.error(e); busy(false); toast('Extrahieren fehlgeschlagen', true); return null; }
      };
      const nameFor = p => `${base} (${p.length === 1 ? 'Seite' : 'Seiten'} ${groupLabel(p)}).pdf`;
      inp.oninput = update;
      inp.onkeydown = e => { if (e.key === 'Enter') { inp.blur(); } };
      el.querySelectorAll('[data-q] .chip').forEach(b => b.onclick = () => { haptic(); inp.value = b.dataset.v; update(); });
      share.onclick = async () => {
        const r = await build('PDF wird erstellt …'); if (!r) return;
        busy(false); haptic();
        const { shareBytes } = await import('./editor.js');
        shareBytes(r.out, nameFor(r.pages));
      };
      save.onclick = async () => {
        const r = await build('PDF wird erstellt …'); if (!r) return;
        try {
          const saveNew = ctx.saveNewDoc || (await import('./app.js')).saveNewDoc;
          const o = d.folder ? { folder: d.folder, idCat: d.idCat } : {};
          const id = await saveNew(r.out, nameFor(r.pages), o);
          busy(false); haptic(); api.close();
          ctx.renderRecents && ctx.renderRecents();
          toast(`Neue PDF mit ${r.pages.length} ${r.pages.length === 1 ? 'Seite' : 'Seiten'} erstellt`);
          if (ctx.openDoc) ctx.openDoc(id);
        } catch (e) { console.error(e); busy(false); toast('Speichern fehlgeschlagen', true); }
      };
      update();
      setTimeout(() => inp.focus(), 250);
    },
  });
}
