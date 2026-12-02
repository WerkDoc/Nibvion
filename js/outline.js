// ================= Smart-Outline: Inhaltsverzeichnis erkennen & als PDF-Lesezeichen speichern =================
// Analysiert lokal über pdf.js alle Seiten: Zeilen werden aus den Textelementen gebaut, die häufigste
// Schriftgröße gilt als Fließtext. Überschrift = deutlich größer ODER fett/abgesetzt ODER typisches
// Gliederungsmuster (1., 1.1, § 1, Kapitel, Artikel …). Kopf-/Fußzeilen (wiederholen sich) fallen heraus.
// Ergebnis: Liste mit Ebene (Einrückung), Seite und Position – antippen springt hin, umbenennen/
// löschen/einrücken möglich, „Als PDF-Lesezeichen speichern“ schreibt echte /Outlines per window.PDFLib.
import { sheet, toast, haptic, esc, promptDlg, confirmDlg } from './ui.js';
import { icon } from './icons.js';

const L = () => window.PDFLib;
const MAX_PAGES = 600, MAX_ENTRIES = 400, MAX_DEPTH = 3;

const NUM_RE = /^(\d{1,3}(?:\.\d{1,3}){0,4})\.?\s+(?=\S)/;
const DATE_RE = /^\d{1,2}\.\d{1,2}\.\d{2,4}/;
const KW_RE = /^(Kapitel|Abschnitt|Teil|Artikel|Art\.|Anhang|Anlage|Titel|Paragraph)\s+([0-9]+|[IVXLC]+|[A-Z])\b/i;
const PARA_RE = /^§\s*\d+[a-z]?\b/;
const KW_DEPTH = { kapitel: 0, teil: 0, titel: 0, anhang: 0, anlage: 0, abschnitt: 1, artikel: 1, 'art.': 1, paragraph: 1 };
const PAGENO_RE = /^(seite|page|s\.)?\s*\d+(\s*(\/|von|of)\s*\d+)?$/i;
const BOLD_RE = /bold|black|heavy|semibold|demi|extrabold|-bd\b|,bd\b/i;
const tick = () => new Promise(r => setTimeout(r, 0));

// ---------- Zeilen einer Seite ----------
function pageLines(tc, page) {
  const items = [];
  for (const it of tc.items) {
    if (typeof it.str !== 'string' || !it.str.trim() || !it.transform) continue;
    const [a, b, , d, x, y] = it.transform;
    if (Math.abs(b) > Math.abs(a) * 0.3) continue;                         // senkrechter Text
    const size = Math.abs(d) || it.height || 0; if (size < 3) continue;
    let name = '';
    try { if (page.commonObjs.has(it.fontName)) name = page.commonObjs.get(it.fontName)?.name || ''; } catch {}
    const bold = BOLD_RE.test(name) || BOLD_RE.test(tc.styles?.[it.fontName]?.fontFamily || '');
    items.push({ s: it.str, x, y, size, bold, w: it.width || 0 });
  }
  items.sort((p, q) => q.y - p.y || p.x - q.x);
  const rows = [];
  for (const it of items) {
    const r = rows.find(r => Math.abs(r.y - it.y) <= Math.max(r.size, it.size) * 0.4);
    if (r) r.items.push(it); else rows.push({ y: it.y, size: it.size, items: [it] });
  }
  rows.sort((p, q) => q.y - p.y);
  return rows.map(r => {
    r.items.sort((p, q) => p.x - q.x);
    let text = '', n = 0, bn = 0, sz = 0, end = null;
    for (const it of r.items) {
      if (end != null && it.x - end > it.size * 0.15 && !/\s$/.test(text) && !/^\s/.test(it.s)) text += ' ';
      text += it.s; end = it.x + it.w;
      const c = it.s.trim().length; n += c; sz += it.size * c; if (it.bold) bn += c;
    }
    return { text: text.replace(/\s+/g, ' ').trim(), size: n ? sz / n : r.size, bold: n ? bn / n : 0, y: r.y, x: r.items[0].x, chars: n };
  }).filter(l => l.text);
}

// ---------- Erkennung ----------
export async function detectHeadings(pdf, { onProgress, cancelled } = {}) {
  const N = Math.min(pdf.numPages, MAX_PAGES), pages = [], hist = new Map();
  for (let p = 1; p <= N; p++) {
    if (cancelled?.()) return null;
    const page = await pdf.getPage(p);
    try {
      const lines = pageLines(await page.getTextContent(), page);
      pages.push(lines);
      for (const l of lines) { const k = Math.round(l.size * 2) / 2; hist.set(k, (hist.get(k) || 0) + l.chars); }
    } finally { try { page.cleanup(); } catch {} }
    onProgress?.(p / N);
    if (p % 4 === 0) await tick();
  }
  let body = 0, best = 0;
  for (const [k, v] of hist) if (v > best) { best = v; body = k; }
  if (!body) return [];
  const heads = [];
  pages.forEach((lines, pi) => {
    let prev = null;                                     // zuletzt übernommene Überschrift dieser Seite
    lines.forEach((ln, i) => {
      const t = ln.text, words = t.split(' ').length, up = lines[i - 1];
      const gap = up ? up.y - ln.y : 99;
      const ok = t.length >= 2 && t.length <= 110 && /[A-Za-zÄÖÜäöüß]{2}/.test(t) && !PAGENO_RE.test(t) && !/\.{4,}|·{4,}|…{2,}/.test(t) && !/,$/.test(t) && words <= 16;
      if (!ok) { prev = null; return; }
      let num = null, kw = null;
      const m = t.match(NUM_RE);
      if (m && !DATE_RE.test(t) && /^[A-ZÄÖÜ0-9]/.test(t.slice(m[0].length))) num = m[1].split('.').length - 1;
      const k = t.match(KW_RE);
      if (k) kw = KW_DEPTH[k[1].toLowerCase()] ?? 1; else if (PARA_RE.test(t)) kw = 1;
      const big = ln.size >= body * 1.18 && words <= 14 && !/[;:]$/.test(t);
      const spaced = gap >= ln.size * 1.55;
      const boldLine = ln.bold >= 0.9 && ln.size >= body * 0.98 && t.length <= 70 && words <= 9 && /^[A-ZÄÖÜ0-9§]/.test(t) && spaced && !/[.;:]$/.test(t);
      const pat = (num != null || kw != null) && t.length <= 90 && ((ln.bold >= 0.6 || ln.size >= body * 1.05) || (ln.size >= body * 0.97 && spaced && !/[.;:]$/.test(t)));
      if (!(big || boldLine || pat)) { prev = null; return; }
      // umgebrochene Überschrift: gleiche Größe, enger Abstand, kein eigenes Muster → anhängen
      if (prev && Math.abs(prev.size - ln.size) < 0.6 && num == null && kw == null && prev.y - ln.y <= ln.size * 1.5 && prev.title.length < 140) {
        prev.title = (prev.title + ' ' + t).replace(/\s+/g, ' ');
        prev.y = ln.y; return;
      }
      const h = { title: t, page: pi, top: Math.round((ln.y + ln.size * 1.15) * 10) / 10, size: Math.round(ln.size * 2) / 2, y: ln.y, num, kw };
      heads.push(h); prev = h;
    });
  });
  // Kopf-/Fußzeilen: gleicher Text (ohne Ziffern) auf sehr vielen Seiten
  const cnt = new Map();
  for (const h of heads) { const k = h.title.toLowerCase().replace(/\d+/g, '#'); (cnt.get(k) || cnt.set(k, new Set()).get(k)).add(h.page); }
  const limit = Math.max(3, Math.ceil(N * 0.4));
  let list = heads.filter(h => cnt.get(h.title.toLowerCase().replace(/\d+/g, '#')).size < limit).slice(0, MAX_ENTRIES);
  // Ebenen: Nummer → Tiefe, Schlüsselwort → Tiefe, sonst Rang der Schriftgröße
  const sizes = [...new Set(list.filter(h => h.num == null && h.kw == null).map(h => h.size))].sort((a, b) => b - a);
  list = list.map(h => ({ ...h, depth: Math.min(MAX_DEPTH, h.num != null ? h.num : h.kw != null ? h.kw : sizes.indexOf(h.size)) }));
  // Normalisieren: oberste Ebene = 0, keine Sprünge > 1
  const min = Math.min(...list.map(h => h.depth), 0);
  let last = -1;
  for (const h of list) { h.depth = Math.max(0, h.depth - min); h.depth = Math.min(h.depth, last + 1); last = h.depth; }
  return list.map((h, i) => ({ id: i + 1, title: h.title, page: h.page, top: h.top, depth: h.depth }));
}

// ---------- Als echte PDF-Lesezeichen schreiben ----------
export async function writeOutline(bytes, entries) {
  const { PDFDocument, PDFName, PDFHexString } = L();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const ctx = doc.context, pages = doc.getPages();
  const list = entries.filter(e => e.page >= 0 && e.page < pages.length);
  const catalog = doc.catalog;
  if (!list.length) { catalog.delete(PDFName.of('Outlines')); return doc.save(); }
  // Baum aus (depth)-Liste
  const root = { kids: [] }, stack = [{ depth: -1, node: root }];
  for (const e of list) {
    const n = { e, kids: [], ref: ctx.nextRef() };
    while (stack.length > 1 && stack[stack.length - 1].depth >= e.depth) stack.pop();
    stack[stack.length - 1].node.kids.push(n); stack.push({ depth: e.depth, node: n });
  }
  const rootRef = ctx.nextRef();
  const total = n => n.kids.reduce((s, k) => s + 1 + total(k), 0);
  const build = (node, parentRef) => {
    node.kids.forEach((k, i) => {
      const d = ctx.obj({
        Title: PDFHexString.fromText(k.e.title),
        Parent: parentRef,
        Dest: [pages[k.e.page].ref, 'XYZ', null, typeof k.e.top === 'number' ? k.e.top : null, null],
      });
      if (i > 0) d.set(PDFName.of('Prev'), node.kids[i - 1].ref);
      if (i < node.kids.length - 1) d.set(PDFName.of('Next'), node.kids[i + 1].ref);
      if (k.kids.length) {
        d.set(PDFName.of('First'), k.kids[0].ref); d.set(PDFName.of('Last'), k.kids[k.kids.length - 1].ref);
        d.set(PDFName.of('Count'), ctx.obj(-total(k)));              // zugeklappt starten
        build(k, k.ref);
      }
      ctx.assign(k.ref, d);
    });
  };
  build(root, rootRef);
  ctx.assign(rootRef, ctx.obj({ Type: 'Outlines', First: root.kids[0].ref, Last: root.kids[root.kids.length - 1].ref, Count: root.kids.length }));
  catalog.set(PDFName.of('Outlines'), rootRef);
  catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  return doc.save();
}

// ---------- Oberfläche ----------
let cache = null;                                         // { key, entries } – bleibt beim Wiederöffnen erhalten

/**
 * openSmartOutline({ pdf, key, hasOutline, go(page, top), save(bytes) , getBytes() })
 */
export function openSmartOutline(o) {
  let dead = false, entries = cache?.key === o.key ? cache.entries : null;
  sheet({
    title: 'Inhaltsverzeichnis erkennen',
    html: `<div data-body></div>`,
    onClose: () => { dead = true; if (entries) cache = { key: o.key, entries }; },
    onMount(el, api) {
      const body = el.querySelector('[data-body]');
      const nextId = () => entries.reduce((m, e) => Math.max(m, e.id), 0) + 1;
      const render = () => {
        if (!entries.length) {
          body.innerHTML = `<div class="empty" style="border:0;padding:26px 8px">Keine Überschriften gefunden.<br><span style="font-size:12.5px;color:var(--text3)">Bei gescannten Seiten zuerst die Texterkennung (OCR) ausführen.</span></div>
            <button class="btn" data-redo>${icon('search')} Erneut suchen</button>`;
          body.querySelector('[data-redo]').onclick = run; return;
        }
        body.innerHTML = `<div class="toc-meta"><span>${entries.length} ${entries.length === 1 ? 'Eintrag' : 'Einträge'} · antippen = springen</span>
            <span class="toc-all"><button data-redo>Neu erkennen</button></span></div>
          <div class="menu toc nested" data-list>${entries.map(e => `<div class="toc-row so-row" data-id="${e.id}" style="--d:${e.depth}">
            <button class="toc-main" data-go><span class="toc-t" style="${e.depth === 0 ? 'font-weight:650' : ''}">${esc(e.title)}</span><span class="toc-p">${e.page + 1}</span></button>
            <span class="so-act"><button data-a="out" aria-label="Ausrücken" ${e.depth ? '' : 'disabled'}>${icon('chevronLeft')}</button><button data-a="in" aria-label="Einrücken" ${e.depth >= MAX_DEPTH ? 'disabled' : ''}>${icon('chevronRight')}</button><button data-a="ren" aria-label="Umbenennen">${icon('rename')}</button><button data-a="del" aria-label="Löschen">${icon('trash')}</button></span></div>`).join('')}</div>
          <div class="btn-row"><button class="btn primary" data-save>${icon('bookmark')} Als PDF-Lesezeichen speichern</button></div>
          <p style="color:var(--text3);font-size:12.5px;margin:12px 2px 0">${o.hasOutline ? 'Ein vorhandenes Inhaltsverzeichnis des PDFs wird dabei ersetzt. ' : ''}Die Lesezeichen erscheinen in jedem PDF-Reader (Vorschau, Acrobat, Browser).</p>`;
        body.querySelector('[data-redo]').onclick = run;
        body.querySelectorAll('.so-row').forEach(r => {
          const e = entries.find(x => x.id === +r.dataset.id);
          r.querySelector('[data-go]').onclick = () => { haptic(); api.close(); o.go(e.page, e.top); };
          r.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
            const a = b.dataset.a; haptic();
            if (a === 'in') e.depth = Math.min(MAX_DEPTH, e.depth + 1);
            if (a === 'out') e.depth = Math.max(0, e.depth - 1);
            if (a === 'del') entries = entries.filter(x => x !== e);
            if (a === 'ren') { const t = await promptDlg('Eintrag umbenennen', e.title, 'Speichern', 'Titel'); if (t) e.title = t; }
            fixDepths(); cache = { key: o.key, entries }; render();
          });
        });
        body.querySelector('[data-save]').onclick = save;
      };
      // Sprünge in der Einrückung vermeiden (erster Eintrag immer Ebene 0)
      const fixDepths = () => { let last = -1; for (const e of entries) { e.depth = Math.min(e.depth, last + 1); last = e.depth; } };
      const run = async () => {
        body.innerHTML = `<div class="so-prog"><div class="so-bar"><i data-bar></i></div><div class="toc-meta" style="justify-content:center;margin-top:10px" data-txt>Seiten werden analysiert …</div></div>`;
        const bar = body.querySelector('[data-bar]'), txt = body.querySelector('[data-txt]');
        let res;
        try { res = await detectHeadings(o.pdf, { cancelled: () => dead, onProgress: f => { bar.style.width = Math.round(f * 100) + '%'; txt.textContent = `Seiten werden analysiert … ${Math.round(f * 100)} %`; } }); }
        catch (e) { console.error(e); if (!dead) { body.innerHTML = `<div class="empty" style="border:0">Analyse fehlgeschlagen.</div>`; } return; }
        if (dead || !res) return;
        entries = res; cache = { key: o.key, entries }; render();
      };
      const save = async () => {
        if (!entries.length) return;
        if (o.hasOutline && !(await confirmDlg('Lesezeichen ersetzen?', 'Das vorhandene Inhaltsverzeichnis des PDFs wird durch diese Liste ersetzt.', 'Ersetzen', false))) return;
        const btn = body.querySelector('[data-save]'); btn.disabled = true;
        try {
          const out = await writeOutline(await o.getBytes(), entries);
          await o.save(out);
          haptic(); toast(`${entries.length} Lesezeichen im PDF gespeichert`);
          api.close();
        } catch (e) { console.error(e); toast('Lesezeichen konnten nicht gespeichert werden', true); btn.disabled = false; }
      };
      entries ? render() : run();
    },
  });
}
