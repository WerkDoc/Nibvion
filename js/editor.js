// ================= Nibvion Editor =================
import { aiScan } from './aifx.js';
import { db, uid } from './db.js';
import { icon, hydrateIcons } from './icons.js';
import { sheet, toast, busy, confirmDlg, promptDlg, esc, pickFiles, today, haptic } from './ui.js';
import { arcMenu, closeArc } from './arcmenu.js';
import { saveCard } from './savecard.js';
import { scrollDepth } from './depth.js';
import { smoothAt } from './inksmooth.js';
import { pdfjsLib, IOS, loadPdf, closePdf, freeCanvas, pageInfos, flatten, pagesOp, renderThumb, inkPath, normalizeImage, TEXT_ASC, LINE_H, FONT_CSS, pdfFontInfo, addHighlights } from './pdfcore.js';
import { makeSymbol, recipientSlotsSheet, SLOT_KINDS } from './sign.js';
import { signatureSheet, stampSheet, freshStamp } from './assets.js';
import { analyzeAll, blankReview, duplexOrder } from './pageorder.js';
import { initScrubber, toggleScrubber, scrubberReset, scrubberSync } from './scrubber.js';
import { settings } from './settings.js';
import { createPageFlow } from './pageflow.js';
import { ocrEditItems, releaseEditOcr } from './ocr.js';
import { beamButton, openBeamer, closeBeamer } from './beamer.js';
import { initBookmark, ringHtml, setRing } from './bookmark.js';
import { initReadBar, readInfo, chapterMarks, readPct, wordsPerPage, shouldResume, showResumed, hideResumed } from './readprog.js';
import { initTabs } from './doctabs.js';
import { geom, labelBox, linesPath, fillPath, dotsPath, MEASURE_COLOR, DEFAULT_SCALE, ratioScale, calScale, scaleName, approxRatio, PRESETS, UNITS, snapAngle, createLoupe, labelSize, valueOf, fmtLen, fmtArea, pathLen as mLen, polyArea } from './measure.js';
import { stampDrop, poof, flipCapture, flipPlay, reducedMotion as noMotion, springKeys } from './fx.js';
import { recognize, morph, pathLen } from './shapes.js';
import { createInspector, objLayer } from './inspect.js';
import { createTouchLoupe } from './touchloupe.js';
import { createBackPill } from './backpill.js';
import { recordSheet, openPlayer, closePlayer, putVoice, sweepVoice, canRecord, PIN } from './voice.js';
import { ERASER_SIZES, ERASER_NAMES, cutStroke, imgEraser, crumbs, erasePulse } from './eraser.js';
import * as Ver from './versions.js';

const NS = 'http://www.w3.org/2000/svg';
const $ = id => document.getElementById(id);

const MODES = {
  view:    { label: 'Ansehen', icon: 'eye', tools: [] },
  edit:    { label: 'Bearbeiten', icon: 'textEdit', tools: [
    { id: 'textedit', label: 'Text ändern', icon: 'textEdit', kind: 'textedit', hint: 'Tippe auf einen Text, um ihn zu ändern' },
    { id: 'text', label: 'Text', icon: 'textPlus', kind: 'place', hint: 'Tippe auf die Stelle für den neuen Text' },
    { id: 'image', label: 'Bild', icon: 'image', kind: 'action' },
    { id: 'whiteout', label: 'Abdecken', icon: 'whiteout', kind: 'drag', hint: 'Ziehe ein Feld über den Bereich' },
    { id: 'select', label: 'Auswahl', icon: 'hand', kind: 'select' },
  ] },
  comment: { label: 'Kommentieren', icon: 'comment', tools: [
    { id: 'highlight', label: 'Markieren', icon: 'highlight', kind: 'drag', hint: 'Über Text ziehen oder auf ein Wort tippen' },
    { id: 'underline', label: 'Unterstreichen', icon: 'underline', kind: 'drag', hint: 'Über Text ziehen' },
    { id: 'strike', label: 'Durchstreichen', icon: 'strike', kind: 'drag', hint: 'Über Text ziehen' },
    { id: 'note', label: 'Notiz', icon: 'note', kind: 'place', hint: 'Tippe auf die Stelle für die Notiz' },
    { id: 'voice', label: 'Sprachnotiz', icon: 'mic', kind: 'place', hint: 'Tippe auf die Stelle für den Sprachnotiz-Pin · Pin antippen zum Abspielen' },
    { id: 'select', label: 'Auswahl', icon: 'hand', kind: 'select' },
  ] },
  draw:    { label: 'Zeichnen', icon: 'draw', tools: [
    { id: 'pen', label: 'Stift', icon: 'pen', kind: 'ink' },
    { id: 'marker', label: 'Marker', icon: 'marker', kind: 'ink' },
    { id: 'eraser', label: 'Radierer', icon: 'eraser', kind: 'eraser' },
    { id: 'select', label: 'Scrollen', icon: 'hand', kind: 'select' },
  ] },
  measure: { label: 'Messen & Maßstab', short: 'Messen', icon: 'ruler', tools: [
    { id: 'mline', label: 'Strecke', icon: 'ruler', kind: 'measure', hint: 'Linie ziehen – oder zwei Punkte antippen' },
    { id: 'mpath', label: 'Polygonzug', icon: 'polyline', kind: 'measure', hint: 'Punkte nacheinander antippen · ✓ zum Abschließen' },
    { id: 'marea', label: 'Fläche', icon: 'area', kind: 'measure', hint: 'Eckpunkte antippen · ersten Punkt erneut tippen zum Schließen' },
    { id: 'mscale', label: 'Maßstab', icon: 'sliders', kind: 'action' },
    { id: 'mlist', label: 'Messungen', icon: 'list', kind: 'action' },
    { id: 'select', label: 'Verschieben', icon: 'hand', kind: 'select' },
  ] },
  sign:    { label: 'Füllen & unterschreiben', short: 'Unterschreiben', icon: 'sign', tools: [
    { id: 'signature', label: 'Unterschrift', icon: 'sign', kind: 'action' },
    { id: 'text', label: 'Text', icon: 'text', kind: 'place', hint: 'Tippe auf die Stelle für den Text' },
    { id: 'date', label: 'Datum', icon: 'calendar', kind: 'place', hint: 'Tippe auf die Stelle für das Datum' },
    { id: 'check', label: 'Haken', icon: 'checkSquare', kind: 'place', hint: 'Tippe auf die Stelle für den Haken' },
    { id: 'cross', label: 'Kreuz', icon: 'xSquare', kind: 'place', hint: 'Tippe auf die Stelle für das Kreuz' },
    { id: 'stamp', label: 'Stempel', icon: 'stamp', kind: 'action' },
    { id: 'profile', label: 'Mein Profil', icon: 'user', kind: 'place', hint: 'Tippe auf ein Formularfeld – oder wähle zuerst einen Wert im Profil' },
    { id: 'slots', label: 'Empfänger', icon: 'form', kind: 'action' },
    { id: 'select', label: 'Auswahl', icon: 'hand', kind: 'select' },
  ] },
};
const DEFAULT_TOOL = { view: null, edit: 'textedit', comment: 'highlight', draw: 'pen', sign: 'select', measure: 'mline' };
const OPT_TOOLS = ['pen', 'marker', 'eraser', 'highlight', 'underline', 'strike', 'text', 'whiteout', 'note'];

const E = {
  open: false, doc: null, bytes: null, pdf: null, infos: [], objects: [], pages: [],
  mode: 'view', tool: null, zoom: 1, base: 1, sel: null,
  undo: [], redo: [], onClose: null, saveTimer: null, dirtyThumb: false,
};
const scale = () => E.base * E.zoom;
const toolDef = () => MODES[E.mode].tools.find(t => t.id === E.tool);
const kind = () => toolDef()?.kind || (E.mode === 'view' ? 'none' : 'select');

// ======================= Öffnen / Schließen =======================
// Absturzschutz: iOS beendet die App, wenn eine PDF zu viel Speicher braucht. Vor dem Öffnen wird
// eine Markierung gesetzt und nach erfolgreichem Anzeigen wieder entfernt. Steht sie beim nächsten
// Start noch da, öffnet Nibvion danach sparsam (js/app.js → crashCheck).
export const GUARD = 'nibvion.openGuard';
const guardSet = (docId, what) => { try { localStorage.setItem(GUARD, JSON.stringify({ id: docId, what, t: Date.now() })); } catch {} };
const guardClear = () => { try { localStorage.removeItem(GUARD); } catch {} };
const lowMem = () => !!settings.get('lowMem') || safeDoc();
// „Flugschreiber“: jeder Schritt beim Öffnen wird notiert. Beendet iOS die App, zeigt der nächste
// Start (js/app.js → crashCheck), bei welchem Schritt es passiert ist.
export const CRUMB = 'nibvion.crumb';
// Zusätzlich als Cookie: das schreibt Safari sofort (synchron), localStorage dagegen verzögert.
const crumb = step => {
  const v = JSON.stringify({ step, doc: (E.doc?.name || '').slice(0, 60), pages: E.infos?.length || 0, t: Date.now() });
  try { document.cookie = 'nibcrumb=' + encodeURIComponent(v) + ';path=/;max-age=86400;SameSite=Lax'; } catch {}
  try { localStorage.setItem(CRUMB, v); } catch {}
};
// Notfallmodus für einzelne PDFs, bei denen die App trotz Sparmodus abgestürzt ist
const safeDoc = () => !!E.doc && (settings.get('safeDocs') || []).includes(E.doc.id);

export async function openEditor(docId, mode = 'view', onClose, page = 0) {
  // Editor schon offen (z. B. „+“ in der Tab-Leiste) → als weiteren Tab öffnen
  if (E.open) return switchDoc(docId, { mode, page });
  guardSet(docId, 'open');
  busy(true, 'PDF wird geladen …');
  try {
    await loadDoc(docId);
    E.zoom = 1; E.onClose = onClose;
    await loadDocument();
    // Erste Seite scharf zeichnen, solange „PDF wird geladen“ noch steht – erst dann einfahren.
    // So gibt es kein Unscharf→Scharf und das Zeichnen konkurriert nicht mit der Einfahr-Animation.
    // Bei sehr schweren Seiten (große Bilder) höchstens 1,5 s warten, dann übernimmt das Vorschaubild.
    await Promise.race([E.pages[0]?.ready, new Promise(r => setTimeout(r, 1500))]);
    document.body.classList.add('in-editor');
    $('editor').classList.add('open'); $('editor').setAttribute('aria-hidden', 'false');
    E.open = true;
    setMode(mode === 'pages' ? 'view' : mode, true);
    if (mode === 'pages') pageManager();
    if (page > 0 && E.pages[page]) requestAnimationFrame(() => { const sc = $('ed-scroll'); sc.scrollTop = E.pages[page].el.offsetTop - 12; updPageChip(); });
    tabAdd(E.doc);
    afterOpen(mode, page);
    const vm = settings.get('viewMode');
    if (mode === 'view' && (vm === 'single' || vm === 'flip')) setTimeout(() => { if (E.open && E.doc?.id === docId) pageView(vm, true); }, 380);
    else setTimeout(() => { if (E.doc?.id === docId) { guardClear(); crumb('ok'); } }, 5000);
  } catch (err) {
    console.error(err); guardClear(); toast('PDF konnte nicht geöffnet werden', true);
  } finally { busy(false); }
}

async function loadDoc(docId) {
  const meta = await db.get('docs', docId);
  const file = await db.get('files', docId);
  if (!meta || !file) throw new Error('Datei nicht gefunden');
  closePlayer(); E.closing = false;
  E.doc = meta; E.bytes = file.data; E.objects = meta.objects || [];
  crumb('Datei geladen');
  E.undo = []; E.redo = []; E.sel = null; E.dirtyThumb = false;
  E.hb = { bytes: E.bytes, objs: JSON.stringify(E.objects) }; E.hArmed = false;   // Zeitreise: Stand beim Öffnen
}

// Nach dem Öffnen: „Zuletzt geöffnet“, Lesezeichen anbieten, Ring & Band aktualisieren
function afterOpen(mode, page) {
  E.doc.opened = Date.now(); db.put('docs', E.doc).catch(e => console.warn(e));
  placeOverlays();
  bm.reset();
  let resumed = false;
  if (!page && mode !== 'pages') resumed = autoResume();
  if (!page && mode !== 'pages' && !resumed) setTimeout(() => { if (E.open) bm.offerResume(); }, 450);
  updPageChip();
}
// Letzte Leseposition (Seite, Anteil, Zoom) wiederherstellen und kurz eine Pille zeigen
function autoResume() {
  const r = E.doc?.read, n = E.pages.length;
  if (!shouldResume(E.doc, n)) return false;
  const doc = E.doc;
  if (r.zoom && Math.abs(r.zoom - E.zoom) > 0.01) setZoom(r.zoom);
  restorePos(r);
  requestAnimationFrame(() => { if (E.doc === doc) restorePos(r); });     // nach dem ersten Layout nachziehen
  setTimeout(() => {
    if (!E.open || E.doc !== doc) return;
    showResumed({ root: $('editor'), page: r.page, pct: readPct(r, n), onStart: () => leap(0, () => jumpTo(0)) });
  }, 380);
  return true;
}
// Aktuelle Leseposition am Dokument merken (wird mit saveNow gespeichert)
function noteRead() {
  if (!E.doc || !E.pages.length || !E.open) return;
  const h = here(), n = E.pages.length;
  E.doc.read = { page: h.page, frac: h.frac, zoom: +E.zoom.toFixed(3), pct: +readPct(h, n).toFixed(4), t: Date.now() };
}

// ======================= Dokument-Tabs =======================
// Bis zu 4 PDFs bleiben „offen“: Zustand (Seite, Zoom, Modus, Undo) wird je Tab gemerkt,
// beim Wechsel wird das andere PDF frisch geladen (nur eins im Speicher – iOS).
const TAB_MAX = 4;
const T = { list: [] };   // { id, name, thumb, st }
function tabAdd(doc) {
  if (!T.list.some(t => t.id === doc.id)) {
    T.list.push({ id: doc.id, name: doc.name, thumb: doc.thumb || '', folder: doc.folder, st: null });
    if (T.list.length > TAB_MAX) {
      const drop = T.list.find(t => t.id !== doc.id);
      T.list.splice(T.list.indexOf(drop), 1);
      toast(`„${drop.name.replace(/\.pdf$/i, '')}“ aus den Tabs geschlossen (max. ${TAB_MAX})`);
    }
  }
  tabs.render();
}
function tabState() {
  return { ...here(), zoom: E.zoom, mode: E.mode, undo: E.undo, redo: E.redo };
}
function tabSync() {
  const t = T.list.find(x => x.id === E.doc?.id);
  if (t) { t.name = E.doc.name; t.thumb = E.doc.thumb || t.thumb; }
}
// Aufräumen, bevor ein anderes PDF in den Editor kommt (wie beim Schließen, aber ohne Editor zu)
// Speichern beim Verlassen darf das Schließen/Wechseln nie blockieren (sonst hängt der Editor fest)
const saveSafe = () => saveNow().catch(e => { console.warn(e); toast('Änderungen konnten nicht gespeichert werden', true); });
async function leaveDoc() {
  await saveSafe(); verCheckpoint();
  E.ocrGen++; ocrQueue = []; releaseEditOcr(); lens?.close(); import('./docsearch.js').then(m => m.closeDocSearch()).catch(() => {});
  if (E.dirtyThumb) await updateThumb();
  toggleScrubber(false);
  E.sel = null; hideSelMenu(); E.tsel = null; hideTselBar(); insp?.reset(); stopTts();
  bm.hidePop(); bm.hideResume(); hideResumed(); rt?.hide();
}
let switching = null;
async function switchDoc(id, { mode = null, page = 0 } = {}) {
  if (switching) await switching.catch(() => {});
  if (E.doc?.id === id) {
    if (mode && mode !== 'pages' && mode !== E.mode) setMode(mode); if (mode === 'pages') pageManager();
    if (page > 0 && E.pages[page]) leap(page, () => jumpTo(page));      // z. B. Suchtreffer im offenen PDF
    return;
  }
  switching = (async () => {
    const prev = T.list.find(t => t.id === E.doc?.id);
    if (prev) prev.st = tabState();
    const from = T.list.indexOf(prev);
    if (!T.list.some(t => t.id === id)) { const meta = await db.get('docs', id); if (meta) tabAdd(meta); }
    const to = T.list.findIndex(t => t.id === id), tab = T.list[to];
    const dir = from < 0 || to > from ? 1 : -1;
    const sc = $('ed-scroll');
    await leaveDoc();
    const out = tabs.animOut(sc, dir);
    guardSet(id, 'open');
    const slow = setTimeout(() => busy(true, 'PDF wird geladen …'), 260);
    try {
      await loadDoc(id);
      // Gemerkten Zustand nehmen – außer es wurde ausdrücklich ein Werkzeug/eine Seite gewählt
      const st = tab?.st && !page && (!mode || mode === 'view') ? tab.st : null;
      E.zoom = st?.zoom || 1;
      await out;
      await loadDocument();
      setMode(st ? st.mode : mode && mode !== 'pages' ? mode : 'view', true);
      if (st) { E.undo = st.undo || []; E.redo = st.redo || []; updUndoBtns(); }
      if (st) restorePos(st); else if (page > 0 && E.pages[page]) sc.scrollTop = E.pages[page].el.offsetTop - 12;
      if (mode === 'pages') pageManager();
      tabSync(); tabs.render();
      afterOpen(mode || 'view', st ? 1 : page);
      setTimeout(() => { if (E.doc?.id === id) { guardClear(); crumb('ok'); } }, 4000);
    } catch (err) {
      console.error(err); guardClear();
      T.list = T.list.filter(t => t.id !== id); tabs.render();
      toast('PDF konnte nicht geöffnet werden', true);
      if (prev && prev.id !== id && E.doc?.id !== prev.id) { switching = null; return switchDoc(prev.id); }
    } finally { clearTimeout(slow); busy(false); tabs.animIn(sc, dir); }
  })();
  try { await switching; } finally { switching = null; }
}
async function closeTab(id) {
  const i = T.list.findIndex(t => t.id === id); if (i < 0) return;
  if (id !== E.doc?.id) { T.list.splice(i, 1); tabs.render(); return; }
  const next = T.list[i + 1] || T.list[i - 1];
  if (!next) { T.list.splice(i, 1); tabs.render(); return closeEditor(); }
  await switchDoc(next.id);
  T.list = T.list.filter(t => t.id !== id); tabs.render();
}
/** Gesperrte Ordner: verborgene Dokumente aus den Tabs nehmen und ggf. den Editor schließen */
export async function hideDocs(pred) {
  for (const t of T.list) if (t.id === E.doc?.id) t.folder = E.doc.folder;
  const cur = E.open && E.doc && pred(E.doc);
  T.list = T.list.filter(t => !pred(t) || (cur && t.id === E.doc.id));
  if (cur) {
    const next = T.list.find(t => t.id !== E.doc.id);
    if (next) { await switchDoc(next.id); T.list = T.list.filter(t => !pred(t)); }
    else { T.list = []; await closeEditor(); }
  }
  tabs?.render();
}
let docPicker = null;
export const setDocPicker = fn => { docPicker = fn; };
let toolCtxFn = null;
export const setToolCtx = fn => { toolCtxFn = fn; };

// ======================= Lese-Position & Lesezeichen =======================
// Position = Seite + Anteil innerhalb der Seite (unabhängig vom Zoom)
// Bezugspunkt = Mitte des Bildschirms (wie die Seitenanzeige „7 / 12“)
const midOff = () => $('ed-scroll').clientHeight / 2;
function here() {
  const sc = $('ed-scroll'), y = sc.scrollTop + midOff();
  let lo = 0, hi = E.pages.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (E.pages[m].el.offsetTop <= y) lo = m; else hi = m - 1; }
  const p = E.pages[lo]; if (!p) return { page: 0, frac: 0 };
  return { page: lo, frac: +Math.max(0, Math.min(1, (y - p.el.offsetTop) / Math.max(1, p.el.offsetHeight))).toFixed(4) };
}
function posTop(m) { const p = E.pages[m.page]; return p ? Math.max(0, p.el.offsetTop + (m.frac || 0) * p.el.offsetHeight - midOff()) : 0; }
function restorePos(m) { const sc = $('ed-scroll'); sc.scrollTop = posTop(m); updPageChip(); }
function jumpMark(m) {
  const sc = $('ed-scroll'), top = posTop(m);
  sc.scrollTo({ top, behavior: Math.abs(top - sc.scrollTop) < sc.clientHeight * 4 && !reduceMotion() ? 'smooth' : 'auto' });
  setTimeout(() => { updPageChip(); bm.sync(); }, 480);
}
function saveMark(m) {
  if (!E.doc) return;
  if (m) E.doc.bookmark = m; else delete E.doc.bookmark;
  E.doc.objects = E.objects;
  db.put('docs', E.doc).catch(e => console.warn(e));
}
// Band & Tab-Leiste sitzen direkt unter Kopf- bzw. Werkzeugleiste
function placeOverlays() {
  const sc = $('ed-scroll');
  bm?.setTop(sc.offsetTop);
  tabs?.setTop($('editor').querySelector('.ed-top').offsetHeight);
}
// Fortschrittsring: Anteil gescrollt, Punkt = Lesezeichen
let ringRaf = 0;
function updRing() {
  if (ringRaf) return;
  ringRaf = requestAnimationFrame(() => {
    ringRaf = 0; if (!E.open && !E.doc) return;
    const sc = $('ed-scroll'), max = sc.scrollHeight - sc.clientHeight;
    const m = E.doc?.bookmark;
    setRing($('page-chip').querySelector('.pc-ring'), max > 4 ? sc.scrollTop / max : 1, m && E.pages[m.page] ? Math.min(1, posTop(m) / Math.max(1, max)) : null);
    bm?.sync();
    updReadBar();
  });
}
// Kapitel- & Restlesezeit-Leiste (nur Ansehen, ab 2 Seiten)
function updReadBar() {
  if (!rt) return;
  const n = E.pages.length;
  if (!E.open || E.mode !== 'view' || n < 2 || E.wpp == null) return rt.hide();
  if (rtFor !== E.outline) { rtFor = E.outline; rtMarks = E.outline ? chapterMarks(tocFlat()) : null; }
  rt.set(readInfo(rtMarks, here(), n, E.wpp));
}
let rtFor = null, rtMarks = null;
// Wörter je Seite schätzen: höchstens 3 Seiten, danach page.cleanup() – nie das ganze Buch
async function loadReadStats() {
  const pdf = E.pdf, doc = E.doc; E.wpp = null; rt?.hide();
  if (!pdf || !doc || pdf.numPages < 2) return;
  await new Promise(r => setTimeout(r, 900));          // erst nach dem ersten Zeichnen
  if (pdf !== E.pdf) return;
  try { E.wpp = await wordsPerPage(pdf, doc.id + ':' + (doc.size || 0), () => pdf === E.pdf); } catch { E.wpp = 0; }
  if (pdf === E.pdf) updRing();
}

async function loadDocument() {
  if (E.pdf) closePdf(E.pdf);
  crumb('PDF wird geöffnet');
  E.pdf = await loadPdf(E.bytes, { safe: safeDoc() });
  E.formFields = null; E.formFieldsP = null;
  crumb('Seitenmaße werden gelesen');
  E.infos = await pageInfos(E.pdf);
  crumb('Seiten werden aufgebaut');
  E.tsel = null; hideTselBar(); E.words = {}; insp?.reset(); pill?.hide(); tloupe?.hide();
  E.text = {}; E.lines = {}; E.ocr = {}; E.needOcr = {}; E.scanFx = {}; E.ocrGen = (E.ocrGen || 0) + 1; ocrQueue = [];
  buildPages();
  crumb('Seiten aufgebaut');
  scrubberReset(E.pdf);
  loadOutline().then(() => updRing()).catch(() => {});
  loadReadStats();
  document.dispatchEvent(new CustomEvent('nibvion:doc'));      // Zusatzfunktionen (z. B. Tresor-Vermerk) prüfen das neue PDF
}

// ======================= Inhaltsverzeichnis (PDF-Outline) =======================
// pdf.js liefert doc.getOutline(): [{ title, dest, url, items, bold, italic }]. Ziele (Name oder
// Array) werden in Seitenindex + Höhe auf der Seite aufgelöst; Tippen springt direkt dorthin.
async function loadOutline() {
  const pdf = E.pdf; E.outline = null; E.tocOpen = null;
  const chip = $('toc-chip'); chip.hidden = true;
  let raw = null;
  try { raw = await pdf.getOutline(); } catch {}
  if (!raw?.length || pdf !== E.pdf) return;
  const refCache = new Map();
  const resolve = async dest => {
    try {
      if (typeof dest === 'string') dest = await pdf.getDestination(dest);
      if (!Array.isArray(dest) || !dest.length) return null;
      const ref = dest[0];
      let page = null;
      if (ref && typeof ref === 'object') {
        const k = `${ref.num}R${ref.gen}`;
        if (!refCache.has(k)) refCache.set(k, await pdf.getPageIndex(ref).catch(() => null));
        page = refCache.get(k);
      } else if (Number.isInteger(ref)) page = ref;
      if (page == null || page < 0 || page >= pdf.numPages) return null;
      // Höhe auf der Seite (nur bei /XYZ und /FitH bzw. /FitBH mit Wert)
      const kind = dest[1]?.name, y = kind === 'XYZ' ? dest[3] : (kind === 'FitH' || kind === 'FitBH') ? dest[2] : null;
      return { page, top: typeof y === 'number' ? y : null };
    } catch { return null; }
  };
  let count = 0;
  const walk = async (items, depth) => {
    const out = [];
    for (const it of items || []) {
      if (++count > 3000) break;
      const t = await resolve(it.dest);
      out.push({ id: count, title: String(it.title || '').replace(/\s+/g, ' ').trim() || 'Ohne Titel', page: t?.page ?? null, top: t?.top ?? null,
        url: it.url || null, bold: !!it.bold, italic: !!it.italic, depth, items: depth < 8 ? await walk(it.items, depth + 1) : [] });
    }
    return out;
  };
  const tree = await walk(raw, 0);
  if (pdf !== E.pdf || !tree.length) return;
  E.outline = tree; E.tocOpen = new Set();
  chip.hidden = false;
}

function tocFlat(nodes = E.outline || [], out = []) { for (const n of nodes) { out.push(n); tocFlat(n.items, out); } return out; }

// Aktuelles Kapitel = letzter Eintrag, dessen Seite ≤ aktueller Seite
function tocCurrent() {
  const cur = currentPage(); let best = null;
  for (const n of tocFlat()) if (n.page != null && n.page <= cur && (!best || n.page >= best.page)) best = n;
  return best;
}

function jumpTo(page, top) {
  const p = E.pages[page]; if (!p) return;
  const sc = $('ed-scroll'), info = E.infos[page];
  let y = 0;
  if (top != null && info && !info.rot) y = Math.max(0, (info.view[3] - top) * scale() - 8);
  sc.scrollTo({ top: Math.max(0, p.el.offsetTop + y - 12), behavior: reduceMotion() ? 'auto' : 'smooth' });
  setTimeout(updPageChip, 450);
}
// Weiche Zoom-Fahrt zu einer Fundstelle (Seitenkoordinaten): erst Zoom (falls der Treffer klein ist),
// dann sanft in die Bildmitte scrollen. Bei „Bewegung reduzieren“ ohne Animation.
let flyRaf = 0;
function flyToRect(page, r) {
  const p = E.pages[page]; if (!p || !r) return;
  const sc = $('ed-scroll'), wrap = $('ed-pages');
  cancelAnimationFrame(flyRaf); wrap.style.transition = 'none'; wrap.style.transform = '';
  const calm = reduceMotion(), vr = sc.getBoundingClientRect();
  // Zielzoom: Treffer ≈ 55 % der Breite, aber nie kleiner als jetzt und höchstens 2,5×
  const z0 = E.zoom, want = 0.55 * vr.width / Math.max(8, r.w * scale());
  const z1 = Math.min(2.5, Math.max(z0, z0 * Math.min(want, 3)));
  const center = () => {                                // Treffermitte in Scroll-Koordinaten
    const pr = p.el.getBoundingClientRect(), s = scale();
    return [sc.scrollLeft + (pr.left - vr.left) + (r.x + r.w / 2) * s, sc.scrollTop + (pr.top - vr.top) + (r.y + r.h / 2) * s];
  };
  const goal = () => {                                  // Scroll-Ziel: Treffer horizontal mittig, vertikal bei 40 %
    const [cx, cy] = center();
    return [Math.max(0, cx - vr.width / 2), Math.max(0, cy - vr.height * 0.4)];
  };
  let k = 1;
  if (z1 / z0 > 1.06) {
    // Hit-Mitte bleibt beim Zoomen an derselben Bildschirmstelle; der umgekehrte Transform lässt die Seite „hineinfahren“
    const [cx, cy] = center(), px = cx - sc.scrollLeft, py = cy - sc.scrollTop;
    setZoom(z1, px, py); k = z1 / z0;
    if (!calm) {
      const wr = wrap.getBoundingClientRect();
      wrap.style.transformOrigin = `${vr.left + px - wr.left}px ${vr.top + py - wr.top}px`;
      wrap.style.transform = `scale(${1 / k})`;
    }
  }
  const [gx, gy] = goal(), sx = sc.scrollLeft, sy = sc.scrollTop;
  if (calm) { sc.scrollLeft = gx; sc.scrollTop = gy; updPageChip(); return; }
  const dur = Math.min(720, 380 + Math.hypot(gx - sx, gy - sy) * 0.12), t0 = performance.now();
  const ease = t => 1 - Math.pow(1 - t, 3);
  const tick = now => {
    const t = Math.min(1, (now - t0) / dur), e = ease(t);
    sc.scrollLeft = sx + (gx - sx) * e; sc.scrollTop = sy + (gy - sy) * e;
    if (k !== 1) wrap.style.transform = `scale(${(1 / k) + (1 - 1 / k) * e})`;
    if (t < 1) flyRaf = requestAnimationFrame(tick);
    else { wrap.style.transform = ''; wrap.style.transformOrigin = ''; updPageChip(); }
  };
  flyRaf = requestAnimationFrame(tick);
}
// Sprung mit „Zurück zur Lesestelle“: Position vorher merken, nach dem Sprung ggf. Pille zeigen
function leap(to, go) {
  const from = E.pages.length ? here() : null;
  go();
  if (from && Math.abs(to - from.page) >= 3) bm?.hideResume();     // nicht zwei Pillen übereinander
  pill?.jumped(from, to);
}

// Smart-Outline: Überschriften per pdf.js erkennen, bearbeiten und als echte PDF-Lesezeichen speichern
function smartOutline() {
  import('./outline.js').then(m => m.openSmartOutline({
    pdf: E.pdf, key: E.doc.id + ':' + E.bytes.byteLength, hasOutline: !!E.outline,
    go: (page, top) => leap(page, () => jumpTo(page, top)),
    getBytes: () => E.bytes,
    save: async out => {
      E.bytes = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
      await commitBytes('Lesezeichen gespeichert');
      E.doc.size = E.bytes.byteLength; await saveNow();
      await loadDocument(); setMode(E.mode, true);
    },
  })).catch(e => { console.error(e); toast('Funktion konnte nicht geladen werden', true); });
}

function tocSheet() {
  if (!E.outline) return smartOutline();
  const flat = tocFlat(), cur = tocCurrent();
  // Pfad zum aktuellen Kapitel aufklappen
  const parents = new Map();
  (function link(nodes, par) { for (const n of nodes) { parents.set(n.id, par); link(n.items, n); } })(E.outline, null);
  for (let p = cur && parents.get(cur.id); p; p = parents.get(p.id)) E.tocOpen.add(p.id);
  const search = flat.length > 20;
  sheet({
    title: 'Inhaltsverzeichnis',
    html: `${search ? `<input class="field toc-q" type="search" placeholder="Kapitel suchen" data-q autocomplete="off">` : ''}
      <div class="toc-meta">${flat.length} ${flat.length === 1 ? 'Eintrag' : 'Einträge'} · ${E.pages.length} Seiten
        ${flat.some(n => n.items.length) ? `<span class="toc-all"><button data-all="1">Alle aufklappen</button><button data-all="0">Zuklappen</button></span>` : ''}</div>
      <div class="menu toc" data-list></div>
      <button class="btn" style="margin-top:14px" data-smart>${icon('wand')} Inhaltsverzeichnis neu erkennen</button>`,
    onMount(el, api) {
      el.querySelector('[data-smart]').onclick = () => { haptic(); api.close(); smartOutline(); };
      const list = el.querySelector('[data-list]'), q = el.querySelector('[data-q]');
      list.classList.toggle('nested', flat.some(n => n.items.length));
      const row = (n, depth, show) => {
        const has = n.items.length, open = E.tocOpen.has(n.id);
        const dis = n.page == null;
        return `<div class="toc-row${n === cur ? ' cur' : ''}${dis ? ' dis' : ''}" data-id="${n.id}" style="--d:${depth}">
          ${has && !show ? `<button class="toc-tw${open ? ' open' : ''}" data-tw aria-label="${open ? 'Zuklappen' : 'Aufklappen'}">${icon('chevronRight')}</button>` : '<span class="toc-tw sp"></span>'}
          <button class="toc-main" data-go ${dis ? 'disabled' : ''}><span class="toc-t" style="${n.bold || depth === 0 ? 'font-weight:650;' : ''}${n.italic ? 'font-style:italic;' : ''}">${esc(n.title)}</span>
          <span class="toc-p">${n.page != null ? n.page + 1 : n.url ? icon('globe') : '–'}</span></button></div>`;
      };
      const render = () => {
        const term = (q?.value || '').trim().toLowerCase();
        let html = '';
        if (term) {
          const hits = flat.filter(n => n.title.toLowerCase().includes(term));
          html = hits.map(n => row(n, 0, true)).join('') || `<div class="empty" style="border:0;padding:22px">Kein Kapitel gefunden</div>`;
        } else {
          const rec = (nodes, d) => { for (const n of nodes) { html += row(n, d, false); if (n.items.length && E.tocOpen.has(n.id)) rec(n.items, d + 1); } };
          rec(E.outline, 0);
        }
        list.innerHTML = html;
        list.querySelectorAll('.toc-row').forEach(r => {
          const n = flat.find(x => x.id === +r.dataset.id);
          r.querySelector('[data-tw]')?.addEventListener('click', () => { E.tocOpen.has(n.id) ? E.tocOpen.delete(n.id) : E.tocOpen.add(n.id); haptic(); render(); });
          r.querySelector('[data-go]').onclick = () => {
            if (n.page == null) { if (n.url) window.open(n.url, '_blank', 'noopener'); return; }
            haptic(); api.close(); leap(n.page, () => jumpTo(n.page, n.top));
          };
        });
      };
      if (q) q.oninput = render;
      el.querySelectorAll('[data-all]').forEach(b => b.onclick = () => {
        haptic();
        if (b.dataset.all === '1') flat.forEach(n => n.items.length && E.tocOpen.add(n.id)); else E.tocOpen.clear();
        render();
      });
      render();
      requestAnimationFrame(() => list.querySelector('.toc-row.cur')?.scrollIntoView({ block: 'center' }));
    },
  });
}

export async function closeEditorIfOpen() { if (E.open) await closeEditor(); }

async function closeEditor() {
  closeArc();
  closePlayer();
  await saveSafe(); verCheckpoint();
  if (E.doc) sweepVoice(E.doc.id, E.objects);
  E.ocrGen++; ocrQueue = []; releaseEditOcr(); lens?.close();
  if (E.dirtyThumb) await updateThumb();
  E.open = false; E.closing = true;
  for (const p of E.pages) { try { p.task?.cancel?.(); } catch {} p.task = null; }   // laufende Renderings sofort stoppen
  // Startliste aktualisieren, solange der Editor sie noch verdeckt – nicht erst während/nach dem
  // Ausfahren (sonst springt die sichtbare Liste kurz). Höchstens 200 ms warten.
  const cb = E.onClose;
  if (cb) await Promise.race([Promise.resolve().then(cb).catch(e => console.warn(e)), new Promise(r => setTimeout(r, 200))]);
  if (E.open) return;                                       // inzwischen wieder ein PDF geöffnet
  toggleScrubber(false);
  $('editor').classList.remove('open'); $('editor').setAttribute('aria-hidden', 'true');
  document.body.classList.remove('in-editor');
  E.sel = null; hideSelMenu(); E.tsel = null; hideTselBar(); insp?.reset(); stopTts();
  bm.hidePop(); bm.hideResume(); hideResumed(); rt?.hide(); tabs.hide(); pill?.hide(); tloupe?.hide();
  // Nach der Ausblend-Animation alles freigeben: Seiten-Leinwände, pdf.js-Dokument, PDF-Bytes, Undo-Stapel.
  // Nur wenn inzwischen kein anderes PDF geöffnet wurde (schnelles Schließen → Öffnen).
  const doc = E.doc;
  const teardown = () => {
    if (E.open || E.doc !== doc) return;
    io?.disconnect(); releasePages(); $('ed-pages').innerHTML = '';
    closePdf(E.pdf); E.pdf = null; scrubberReset(null);
    E.bytes = null; E.hb = null; E.undo = []; E.redo = []; E.formFields = null; E.formFieldsP = null; E.profKey = null;
    E.text = {}; E.words = {}; E.lines = {}; E.ocr = {}; E.needOcr = {}; E.scanFx = {};
  };
  // Schweres Aufräumen erst nach der Ausblend-Animation, wenn der Hauptthread frei ist
  setTimeout(() => { if ('requestIdleCallback' in window) requestIdleCallback(teardown, { timeout: 1500 }); else teardown(); }, 500);
}

async function updateThumb() {
  try { E.doc.thumb = await renderThumb(E.pdf, 1); await db.put('docs', E.doc); } catch {}
}

// ======================= Speichern / Undo =======================
function scheduleSave() {
  // Zeitreise: vor der ersten Änderung seit dem letzten Zwischenstand den bisherigen Stand sichern
  // (das eigentliche Schreiben läuft erst verzögert mit dem Speichern – nie direkt nach einem Strich)
  if (!E.hArmed && E.doc && E.hb) { E.hArmed = true; E.hPend = { id: E.doc.id, ...E.hb }; }
  clearTimeout(E.saveTimer);
  E.saveTimer = setTimeout(saveIdle, 500);
}
// Nie während einer laufenden Geste (Stift, Radierer, Verschieben …) in die IndexedDB schreiben
function saveIdle() { if (G) { E.saveTimer = setTimeout(saveIdle, 400); return; } saveNow(); }
function flushVer() { const h = E.hPend; E.hPend = null; if (h) Ver.save(h.id, h.bytes, h.objs); }
async function saveNow() {
  clearTimeout(E.saveTimer);
  flushVer();
  if (!E.doc) return;
  noteRead();
  E.doc.objects = E.objects; E.doc.updated = Date.now();
  await db.put('docs', E.doc);
}
// Zeitreise: aktuellen Stand als Version sichern (beim Verlassen, im Hintergrund, vor der Zeitreise)
function verCheckpoint() {
  flushVer();
  if (!E.doc || !E.hArmed || !E.bytes) return Promise.resolve();
  const objs = JSON.stringify(E.objects);
  E.hb = { bytes: E.bytes, objs }; E.hArmed = false;
  return Ver.save(E.doc.id, E.bytes, objs);
}
// PDF-Bytes endgültig speichern – vorher den alten Stand, danach den neuen als Version sichern
async function commitBytes(label) {
  flushVer();
  const id = E.doc.id;
  try {
    const [f, d] = await Promise.all([db.get('files', id), db.get('docs', id)]);
    if (f?.data) Ver.save(id, f.data, d?.objects || []);
  } catch (e) { console.warn(e); }
  await db.put('files', { id, data: E.bytes });
  const objs = JSON.stringify(E.objects);
  Ver.save(id, E.bytes, objs, label);
  E.hb = { bytes: E.bytes, objs }; E.hArmed = false;
}
function snapshot() {
  E.undo.push(JSON.stringify(E.objects));
  if (E.undo.length > 80) E.undo.shift();
  E.redo = [];
  updUndoBtns();
}
function pushUndo(st) {
  E.undo.push(st);
  if (E.undo.length > 80) E.undo.shift();
  E.redo = [];
  updUndoBtns();
}
// Stift: Undo-Stand wird erst nach dem Strich serialisiert (beim Aufsetzen nur eine flache Kopie der Liste)
function flushBase(g) { if (g.base) { pushUndo(JSON.stringify(g.base)); g.base = null; } }
function changed(pages) {
  scheduleSave();
  (pages ?? [...live]).forEach(renderLayer);           // ohne Angabe: nur eingehängte Seiten
  updUndoBtns();
}
function updUndoBtns() { $('btn-undo').disabled = !E.undo.length; $('btn-redo').disabled = !E.redo.length; }
function undo() {
  if (!E.undo.length) return;
  const u = E.undo.pop();
  if (typeof u === 'object') { E.redo.push({ bytes: E.bytes, objects: JSON.stringify(E.objects) }); return swapBytes(u, 'Einbrennen rückgängig'); }
  E.redo.push(JSON.stringify(E.objects)); E.objects = JSON.parse(u); E.sel = null; hideSelMenu(); changed(); haptic();
}
function redo() {
  if (!E.redo.length) return;
  const r = E.redo.pop();
  if (typeof r === 'object') { E.undo.push({ bytes: E.bytes, objects: JSON.stringify(E.objects) }); return swapBytes(r, 'Wieder eingebrannt'); }
  E.undo.push(JSON.stringify(E.objects)); E.objects = JSON.parse(r); E.sel = null; hideSelMenu(); changed(); haptic();
}
// Undo-Schritt mit ganzem PDF (z. B. „Maße einbrennen“): Bytes + Objekte zurücktauschen
async function swapBytes(st, msg) {
  busy(true, 'Wird zurückgesetzt …');
  try {
    const pos = here();
    E.bytes = st.bytes; E.objects = JSON.parse(st.objects); E.sel = null; hideSelMenu();
    await commitBytes(msg);
    E.doc.size = E.bytes.byteLength; await saveNow();
    const u = E.undo, r = E.redo;
    await loadDocument(); setMode(E.mode, true); E.undo = u; E.redo = r; updUndoBtns();
    restorePos(pos); await updateThumb(); haptic(); toast(msg);
  } catch (e) { console.error(e); toast('Das hat nicht geklappt', true); }
  finally { busy(false); }
}

// ======================= Seiten-Layout =======================
// Lange PDFs (1.000+ Seiten): Nur die sichtbaren Seiten ± Puffer haben Leinwand + Zeichen-Ebene im DOM.
// Alle anderen sind leichte Platzhalter (div in Seitengröße mit „Seite N“) – so bleiben Layout,
// Stift-Eingabe und Scrollen auch bei sehr vielen Seiten flüssig und der Speicher klein.
let io, depth;
const live = new Set();                                   // Seiten mit Canvas + SVG im DOM
const PUF = () => (safeDoc() || lowMem()) ? 1 : 2;        // Pufferseiten davor/danach
// Seiten-Leinwände sofort freigeben (iOS) und laufende pdf.js-Renderings abbrechen.
// drop = false: Seiten bleiben stehen und werden später neu gezeichnet (rerenderVisible).
function releasePages(drop = true) {
  for (const p of E.pages) { try { p.task?.cancel?.(); } catch {} p.task = null; freeCanvas(p.canvas); p.rs = 0; }
  if (drop) { E.pages = []; live.clear(); }
}
function buildPages() {
  releasePages();
  const wrap = $('ed-pages'); wrap.innerHTML = '';
  wrap.classList.toggle('anim', E.infos.length <= 20);      // Einblend-Animation nur bei kurzen PDFs (iOS-Speicher)
  const sc = $('ed-scroll');
  let maxW = 0; for (const f of E.infos) if (f.w > maxW) maxW = f.w;
  E.base = Math.max(0.2, (sc.clientWidth - 24) / maxW);
  io?.disconnect(); io = null;
  const frag = document.createDocumentFragment();
  E.pages = E.infos.map((info, i) => {
    const el = document.createElement('div');
    el.className = 'page'; el.dataset.i = i;
    if (i < 5) el.style.animationDelay = i * 60 + 'ms';
    // Erste Seite: gespeichertes Vorschaubild sofort zeigen, die scharfe Seite wird danach darübergelegt
    const pre = i === 0 && E.doc?.thumb && /^data:image\//.test(E.doc.thumb);
    el.innerHTML = `<div class="ph${pre ? ' ph-img' : ''}">${pre ? '' : `Seite ${i + 1}`}</div><div class="page-num">${i + 1}</div>`;
    if (pre) el.firstChild.style.backgroundImage = `url("${E.doc.thumb}")`;
    frag.appendChild(el);
    return { el, canvas: null, svg: null, rs: 0, task: null, on: false };
  });
  wrap.appendChild(frag);
  layoutPages();
  depth?.observe(E.pages.map(p => p.el));
  sc.scrollTop = 0; sc.scrollLeft = 0;
  syncPages();
  updPageChip();
}
// Seite „einhängen“: Canvas + Zeichen-Ebene anlegen (einmalig) und in den Platzhalter setzen
function mountPage(i) {
  const p = E.pages[i]; if (!p || p.on) return;
  if (!p.svg) {
    const info = E.infos[i], svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'layer');
    svg.setAttribute('viewBox', `0 0 ${info.w} ${info.h}`);
    svg.addEventListener('pointerdown', e => onDown(e, i));
    p.svg = svg; p.canvas = document.createElement('canvas');
  }
  p.el.insertBefore(p.canvas, p.el.querySelector('.page-num'));
  p.el.appendChild(p.svg);
  if (p.guides) p.el.appendChild(p.guides);
  p.on = true; live.add(i);
  renderLayer(i);
  if (E.mode === 'edit' || E.mode === 'comment') loadText(i);
  p.ready = renderPage(i);
}
// Seite „aushängen“: Rendering abbrechen, Leinwand freigeben, nur der leichte Platzhalter bleibt
function unmountPage(i) {
  const p = E.pages[i]; if (!p?.on) return;
  try { p.task?.cancel?.(); } catch {} p.task = null;
  freeCanvas(p.canvas); p.rs = 0;
  p.canvas.remove(); p.svg.remove(); p.guides?.remove();
  p.svg.textContent = '';                                   // wird beim Einhängen neu gezeichnet
  p.el.querySelector('.scan-fx')?.remove();                 // stoppt auch deren Animationsschleife
  if (!p.el.querySelector('.ph')) p.el.insertAdjacentHTML('afterbegin', `<div class="ph">Seite ${i + 1}</div>`);
  p.on = false; live.delete(i);
}
// Sichtbarer Bereich per binärer Suche (Seiten liegen untereinander) – kein Durchlauf über alle Seiten
function visRange() {
  const n = E.pages.length, sc = $('ed-scroll');
  const top = sc.scrollTop, bot = top + sc.clientHeight;
  let lo = 0, hi = n - 1;
  while (lo < hi) { const m = (lo + hi) >> 1, el = E.pages[m].el; if (el.offsetTop + el.offsetHeight < top) lo = m + 1; else hi = m; }
  let b = lo; while (b + 1 < n && E.pages[b + 1].el.offsetTop <= bot) b++;
  return [lo, b];
}
function syncPages() {
  if (!E.pages.length) return;
  const [a, b] = visRange(), k = PUF();
  const from = Math.max(0, a - k), to = Math.min(E.pages.length - 1, b + k);
  // Seiten mit laufender Geste, Messung, Textauswahl oder Auswahl bleiben eingehängt
  const keep = new Set([G?.page, E.md?.page, E.tsel?.page, E.sel ? byId(E.sel)?.page : undefined]);
  for (const i of [...live]) if ((i < from || i > to) && !keep.has(i)) unmountPage(i);
  for (let i = from; i <= to; i++) mountPage(i);
}
let syncRaf = 0;
const syncSoon = () => { if (!syncRaf) syncRaf = requestAnimationFrame(() => { syncRaf = 0; syncPages(); }); };

function layoutPages() {
  const s = scale();
  E.pages.forEach((p, i) => { p.el.style.width = E.infos[i].w * s + 'px'; p.el.style.height = E.infos[i].h * s + 'px'; });
  $('zoom-label').textContent = Math.round(E.zoom * 100) + '%';
  syncSoon();
}

// Seiten strikt nacheinander rendern – nie mehrere pdf.js-Renderings gleichzeitig (iOS-Speicher)
let renderChain = Promise.resolve();
function renderPage(i) {
  const pdf = E.pdf;
  renderChain = renderChain.then(() => {
    if (pdf !== E.pdf || E.closing) return;                  // Editor inzwischen geschlossen
    const p = E.pages[i]; if (!p?.on) return;                // inzwischen ausgehängt
    const sr = $('ed-scroll').getBoundingClientRect(), r = p.el.getBoundingClientRect();
    if (r.bottom < sr.top - 1000 || r.top > sr.bottom + 1000) return;    // inzwischen weggescrollt
    return renderPageNow(i);
  }).catch(() => {});
  return renderChain;
}
async function renderPageNow(i) {
  const p = E.pages[i], info = E.infos[i]; if (!p?.on || !E.pdf) return;
  if (E.hidden) return;                                   // Editor liegt unter einer Vollbild-Ansicht
  const dpr = Math.min(safeDoc() ? 1.25 : lowMem() ? 2 : 3, window.devicePixelRatio || 1);
  let rs = scale() * dpr;
  const maxPx = safeDoc() ? 1.5e6 : lowMem() ? 4e6 : 9e6;
  if (info.w * info.h * rs * rs > maxPx) rs = Math.sqrt(maxPx / (info.w * info.h));
  if (!p.force && Math.abs(p.rs - rs) < 0.01) return;
  p.force = false;                                        // erzwungenes Neuzeichnen (Ebenen-Filter) erledigt
  p.task?.cancel?.();
  let c = null, beat = null;
  const S = `Seite ${i + 1}`;
  // Herzschlag: läuft die App noch, wird der letzte Schritt jede Sekunde mit Wartezeit neu notiert.
  // So zeigt „Letzter Absturz“, ob iOS die App beendet hat (kurze Zeit) oder sie hängen blieb (lange Zeit).
  let step = '', since = Date.now();
  const mark = t => { step = t; since = Date.now(); crumb(t); };
  try {
    beat = setInterval(() => { const s = Math.round((Date.now() - since) / 1000); if (s >= 1) crumb(`${step} (läuft seit ${s} s)`); }, 1000);
    if (!p.on || E.closing || !E.pdf) return;
    mark(`${S}: wird geladen`);
    const page = await E.pdf.getPage(i + 1);
    const vp = page.getViewport({ scale: rs });
    c = document.createElement('canvas');
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    mark(`${S}: Leinwand ${c.width}×${c.height}`);
    const ctx = c.getContext('2d', { willReadFrequently: false });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    let chunk = 0;
    // Kein separates getOperatorList() mehr: das las jede Seite (inkl. Bilder) ein zweites Mal ein
    // ENABLE_STORAGE: Ebenen-Filter (js/inspect.js) blendet Annotationen über den pdf.js-Speicher aus
    p.task = page.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE_STORAGE });
    // iOS: zwischen den Abschnitten kurz an Safari zurückgeben (Aufräumen/GC statt Speicherstau)
    p.task.onContinue = cont => { mark(`${S}: zeichnen, Abschnitt ${++chunk}`); IOS ? setTimeout(cont, 0) : cont(); };
    mark(`${S}: zeichnen beginnt`);
    await p.task.promise;
    mark(`${S}: gezeichnet, wird angezeigt`);
    p.task = null;
    if (!p.on) return;                                      // während des Zeichnens ausgehängt → c wird unten freigegeben
    const old = p.canvas; p.el.replaceChild(c, old);
    old.width = old.height = 0;
    p.canvas = c; p.rs = rs; c = null;
    p.el.querySelector('.ph')?.remove();
    page.cleanup();                                         // dekodierte Bilder sofort wieder freigeben
    crumb(`${S} fertig`);
  } catch (err) {
    if (err?.name !== 'RenderingCancelledException') { console.warn(err); crumb(`${S}: Fehler – ${String(err?.message || err).slice(0, 80)}`); }
  }
  finally { clearInterval(beat); if (c) c.width = c.height = 0; }  // abgebrochene Canvas sofort freigeben (iOS)
}
// Beim Scrollen gedrosselt das Seitenfenster nachziehen (weit entfernte Seiten aushängen = Speicher frei)
function sweepFar() { syncSoon(); }
let rerenderT;
function rerenderVisible() {
  clearTimeout(rerenderT);
  rerenderT = setTimeout(() => {
    syncPages();
    const sr = $('ed-scroll').getBoundingClientRect();
    for (const i of live) { const r = E.pages[i].el.getBoundingClientRect(); if (r.bottom > sr.top - 900 && r.top < sr.bottom + 900) renderPage(i); }
  }, 180);
}

function setZoom(z, cx, cy) {
  z = Math.min(5, Math.max(0.5, z));
  if (Math.abs(z - E.zoom) < 0.001) return;
  const sc = $('ed-scroll'), r = sc.getBoundingClientRect();
  const px = cx ?? r.width / 2, py = cy ?? r.height / 2;
  const ratio = z / E.zoom;
  const cxC = sc.scrollLeft + px, cyC = sc.scrollTop + py;
  E.zoom = z; layoutPages();
  sc.scrollLeft = cxC * ratio - px; sc.scrollTop = cyC * ratio - py;
  for (const i of live) renderLayer(i);
  rerenderVisible(); placeSelMenu();
}

// Seite in der Bildschirmmitte – binäre Suche statt getBoundingClientRect() über alle Seiten
function currentPage() {
  const n = E.pages.length; if (!n) return 0;
  const sc = $('ed-scroll'), mid = sc.scrollTop + sc.clientHeight / 2;
  let lo = 0, hi = n - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (E.pages[m].el.offsetTop <= mid) lo = m; else hi = m - 1; }
  const a = E.pages[lo].el, b = E.pages[lo + 1]?.el, end = a.offsetTop + a.offsetHeight;
  return b && mid > end && b.offsetTop - mid < mid - end ? lo + 1 : lo;
}
function updPageChip() { const c = currentPage(); $('page-label').textContent = `${c + 1} / ${E.pages.length}`; scrubberSync(c); updRing(); pill?.track(c); }

// ======================= Modus & Werkzeuge =======================
function setMode(mode, first) {
  if (E.md) mCancel();
  E.mode = mode; E.tool = DEFAULT_TOOL[mode]; E.profKey = null;
  if (E.tool === 'textedit') E.scanFx = {};
  $('mode-label').textContent = MODES[mode].short || MODES[mode].label;
  E.sel = null; hideSelMenu(); clearTsel(true); stopTts();
  renderToolbar();
  if (mode === 'edit' || mode === 'comment') for (const i of live) loadText(i);   // weitere Seiten beim Einhängen
  for (const i of live) renderLayer(i);
  if (!first) haptic();
  showToolHint();
  updReadBar();
}
function setTool(id) {
  const t = MODES[E.mode].tools.find(x => x.id === id);
  if (t.kind === 'action') return runAction(id);
  if (id === 'profile') return profileFlow();
  const was = E.tool;
  E.tool = (E.tool === id && id !== 'select' && E.mode !== 'edit') ? 'select' : id;
  if (E.tool === 'textedit' && was !== 'textedit') E.scanFx = {};
  E.sel = null; hideSelMenu();
  renderToolbar();
  for (const i of live) renderLayer(i);
  showToolHint(); haptic();
}
function renderToolbar() {
  const tools = MODES[E.mode].tools;
  $('ed-toolbar').classList.toggle('hidden', !tools.length);
  const pop = E.tbMode !== E.mode; E.tbMode = E.mode;
  $('ed-tools').classList.toggle('tb-anim', pop);
  $('ed-tools').innerHTML = tools.map((t, i) => `<button class="tool ${t.id === E.tool ? 'on' : ''}${t.id === 'mscale' ? ' ms-chip' : ''}" data-tool="${t.id}" style="animation-delay:${i * 35}ms">${icon(t.icon)}<span>${t.id === 'mscale' ? scaleName(scaleFor(currentPage())) : t.label}</span></button>`).join('');
  $('ed-tools').querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
  $('btn-options').style.display = OPT_TOOLS.includes(E.tool) ? '' : 'none';
  $('editor').classList.toggle('drawing', ['ink', 'eraser', 'drag', 'measure'].includes(kind()));
  if (kind() !== 'measure' && E.md && E.md.kind !== 'cal') mCancel();
  updUndoBtns();
}
let hintT;
function hint(msg) {
  const h = $('ed-hint'); h.textContent = msg; h.classList.add('show');
  clearTimeout(hintT); hintT = setTimeout(() => h.classList.remove('show'), 2200);
}
function showToolHint() { const t = toolDef(); if (t?.hint) hint(t.hint); }

function modeSheet() {
  sheet({
    title: 'Werkzeuge',
    html: `<div class="menu">${Object.entries(MODES).map(([k, m]) => `
      <button class="row ${k === E.mode ? 'active' : ''}" data-m="${k}"><span class="row-ic ${modeColor(k)}">${icon(m.icon)}</span><span class="row-main"><span class="row-title">${m.label}</span></span><span class="row-end">${k === E.mode ? icon('check') : ''}</span></button>`).join('')}</div>`,
    onMount(el, api) { el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { api.close(); setMode(b.dataset.m); }); },
  });
}
const modeColor = k => ({ view: 'c-blue', edit: 'c-red', comment: 'c-amber', draw: 'c-violet', sign: 'c-green', measure: 'c-orange' }[k]);

// ======================= Text des PDFs =======================
async function loadText(i) {
  if (E.text[i]) return E.text[i];
  E.text[i] = (async () => {
    const page = await E.pdf.getPage(i + 1);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items = [];
    tc.items.forEach((it, k) => {
      if (!it.str || !it.str.trim()) return;
      const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
      if (Math.abs(tx[1]) > 0.01 || Math.abs(tx[2]) > 0.01 && Math.abs(tx[0]) < 0.01) return;
      const fh = Math.hypot(tx[2], tx[3]); if (fh < 1) return;
      const st = tc.styles[it.fontName] || {};
      let asc = st.ascent ?? 0.8, desc = st.descent ?? -0.2;
      if (!(asc > 0.5 && asc < 1.15)) asc = 0.8;
      if (!(desc < 0 && desc > -0.5)) desc = -0.2;
      let fi = pdfFontInfo(null, st);
      let fname = '';
      try { const f = page.commonObjs.has(it.fontName) && page.commonObjs.get(it.fontName); fi = pdfFontInfo(f, st); fname = f?.name || ''; } catch {}
      const w = it.width; if (w < 0.5) return;
      items.push({ key: `${i}:${k}`, str: it.str, x: tx[4], base: tx[5], top: tx[5] - fh * asc, h: fh * (asc - desc), w, size: fh, bold: fi.bold, italic: fi.italic, font: fi.font, fname });
    });
    // Gescannte Seite? Kein Text oder nur eine unsichtbare Texterkennungs-Ebene → zum Ändern selbst lesen
    let invisible = false;
    const chars = items.reduce((n, t) => n + t.str.replace(/\s/g, '').length, 0);
    if (chars >= 5) {
      try {
        const ol = await page.getOperatorList(), OPS = pdfjsLib.OPS;
        for (let k = 0; k < ol.fnArray.length; k++) if (ol.fnArray[k] === OPS.setTextRenderingMode && (ol.argsArray[k][0] & 3) === 3) { invisible = true; break; }
      } catch {}
    }
    E.needOcr[i] = invisible || chars < 5;
    return items;
  })();
  const items = await E.text[i];
  E.text[i] = items;
  renderLayer(i);
  return items;
}
const textItems = i => Array.isArray(E.text[i]) ? E.text[i] : [];
// Für „Text ändern“: bei gescannten Seiten die selbst erkannten Textstücke
const editItems = i => E.needOcr[i] ? (Array.isArray(E.ocr[i]) ? E.ocr[i] : []) : textItems(i);

// ---------- Texterkennung für „Text ändern“ (eine Seite nach der anderen) ----------
let ocrQueue = [], ocrRunning = false;
function ensureOcr(i) {
  if (!E.needOcr[i] || E.ocr[i]) return;
  E.ocr[i] = 'pending';
  ocrQueue.push(i);
  ocrQueue.sort((a, b) => Math.abs(a - currentPage()) - Math.abs(b - currentPage()));
  runOcrQueue();
}
async function runOcrQueue() {
  if (ocrRunning) return;
  ocrRunning = true;
  const gen = E.ocrGen;
  try {
    while (ocrQueue.length && E.open && gen === E.ocrGen) {
      const i = ocrQueue.shift(), p = E.pages[i];
      p?.el.querySelector('.scan-fx .scan-msg')?.replaceChildren('Text wird erkannt …');
      let c = null, prep = null;
      try {
        const page = await E.pdf.getPage(i + 1);
        const base = page.getViewport({ scale: 1 });
        const sc = Math.min(2600 / Math.max(base.width, base.height), 4);
        const vp = page.getViewport({ scale: sc });
        c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
        const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        page.cleanup();
        // Tabellenlinien vorher entfernen, sonst werden Zellen nicht gelesen
        try { prep = (await import('./scan2office.js')).prepare(c); } catch (e) { console.warn(e); }
        const items = await ocrEditItems(c, sc, `${i}:o`, prep?.ocrCanvas);
        freeCanvas(prep?.ocrCanvas); freeCanvas(c); prep = c = null;
        if (gen !== E.ocrGen) break;
        E.ocr[i] = items;
        if (!items.length) toast(`Seite ${i + 1}: kein Text gefunden`);
      } catch (err) {
        console.warn(err);
        freeCanvas(prep?.ocrCanvas); freeCanvas(c);           // ~27 MB je Seite – auch im Fehlerfall freigeben
        if (gen === E.ocrGen) { E.ocr[i] = []; toast('Texterkennung fehlgeschlagen', true); }
      }
      if (gen === E.ocrGen) renderLayer(i);
    }
  } finally { ocrRunning = false; }
}

// Farben aus dem gerenderten Canvas lesen
function sampleColors(i, box) {
  const p = E.pages[i];
  const out = { bg: '#ffffff', fg: '#111318' };
  if (!p.rs || !p.canvas.width) return out;
  try {
    const s = p.canvas.width / E.infos[i].w;
    const x = Math.max(0, Math.floor((box.x - 1.5) * s)), y = Math.max(0, Math.floor((box.y - 1.5) * s));
    const w = Math.min(p.canvas.width - x, Math.ceil((box.w + 3) * s)), h = Math.min(p.canvas.height - y, Math.ceil((box.h + 3) * s));
    if (w < 2 || h < 2) return out;
    const d = p.canvas.getContext('2d').getImageData(x, y, w, h).data;
    const counts = {};
    const px = (xx, yy) => { const o = (yy * w + xx) * 4; return [d[o], d[o + 1], d[o + 2]]; };
    const add = c => { const k = c.map(v => v >> 3).join(','); counts[k] = counts[k] || { n: 0, c }; counts[k].n++; };
    for (let xx = 0; xx < w; xx++) { add(px(xx, 0)); add(px(xx, h - 1)); }
    for (let yy = 0; yy < h; yy++) { add(px(0, yy)); add(px(w - 1, yy)); }
    const bg = Object.values(counts).sort((a, b) => b.n - a.n)[0].c;
    // Schriftfarbe: Mittel der kräftigsten Schriftpixel (Kern der Striche, nicht ein einzelner Ausreißer)
    const ink = []; let bd = 0;
    for (let yy = 1; yy < h - 1; yy += 1) for (let xx = 1; xx < w - 1; xx += 1) {
      const c = px(xx, yy); const dd = Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]);
      if (dd > 60) ink.push([dd, c]); if (dd > bd) bd = dd;
    }
    const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
    out.bg = hex(bg);
    if (ink.length) {
      ink.sort((a, b) => b[0] - a[0]);
      const top = ink.filter(([dd]) => dd >= bd * 0.8).slice(0, Math.max(3, Math.round(ink.length * 0.35)));
      out.fg = hex([0, 1, 2].map(k => top.reduce((s0, q) => s0 + q[1][k], 0) / top.length));
    }
  } catch {}
  return out;
}

// ======================= Objekte =======================
const mctx = document.createElement('canvas').getContext('2d');
function measure(o) {
  if (o.type !== 'text') return o;
  mctx.font = `${o.italic ? 'italic ' : ''}${o.bold ? '700' : '400'} ${o.size}px ${FONT_CSS[o.font] || FONT_CSS.sans}`;
  const lines = String(o.text).split('\n');
  o.w = Math.max(o.size * 0.5, ...lines.map(l => mctx.measureText(l).width));
  o.h = o.size * (1 + (lines.length - 1) * LINE_H);
  return o;
}
function bbox(o) {
  if (o.type === 'measure') {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    o.pts.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
    const r = (o.fs || 9) * 0.8; return { x: x0 - r, y: y0 - r, w: x1 - x0 + 2 * r, h: y1 - y0 + 2 * r };
  }
  if (o.type === 'ink') {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    o.points.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
    const r = o.width / 2; return { x: x0 - r, y: y0 - r, w: x1 - x0 + 2 * r, h: y1 - y0 + 2 * r };
  }
  return { x: o.x, y: o.y, w: o.w, h: o.h };
}
const byId = id => E.objects.find(o => o.id === id);

// ---------- Drehen ----------
// Bilder (Stempel, Unterschriften, QR), Texte und Zeichnungen lassen sich am Eck-Punkt drehen.
// Bild/Text: Winkel in o.rot (Grad, im Uhrzeigersinn, um die Mitte). Zeichnung: Punkte werden direkt gedreht.
const canRotate = o => o.type === 'image' || o.type === 'ink' || (o.type === 'text' && !o.cover);
const normDeg = a => { a = ((a % 360) + 540) % 360 - 180; return Math.abs(a) < 0.05 ? 0 : +a.toFixed(2); };
function rotTf(o) {
  if (!o.rot || o.type === 'ink') return null;
  const b = bbox(o);
  return `rotate(${o.rot} ${b.x + b.w / 2} ${b.y + b.h / 2})`;
}
// Achsenparalleles Rechteck um das gedrehte Objekt (für Menü-Position)
function rbbox(o) {
  const b = bbox(o); if (!o.rot || o.type === 'ink') return b;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, r = o.rot * Math.PI / 180, c = Math.abs(Math.cos(r)), sn = Math.abs(Math.sin(r));
  const w = b.w * c + b.h * sn, h = b.w * sn + b.h * c;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}
function rotatePts(pts, cx, cy, deg, f = 1) {
  const r = deg * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
  return pts.map(([x, y]) => { const dx = (x - cx) * f, dy = (y - cy) * f; return [cx + dx * c - dy * sn, cy + dx * sn + dy * c]; });
}
let rotTip = null;
function showRotTip(e, deg, f, snapped) {
  if (!rotTip) { rotTip = document.createElement('div'); rotTip.className = 'rot-tip'; $('editor').appendChild(rotTip); }
  const er = $('editor').getBoundingClientRect();
  rotTip.innerHTML = `<b>${Math.round(deg)}°</b><span>${Math.round(f * 100)} %</span>`;
  rotTip.classList.toggle('snap', snapped);
  rotTip.style.left = (e.clientX - er.left) + 'px'; rotTip.style.top = (e.clientY - er.top - 64) + 'px';
  rotTip.classList.add('show');
}
const hideRotTip = () => rotTip?.classList.remove('show');

function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
  parent && parent.appendChild(n);
  return n;
}

// Sprachnotiz-Pin: korallfarbener Kreis mit Mikrofon, sanfte Ringe + kleine Wellenform (CSS, prefers-reduced-motion beachtet)
function drawVoicePin(o, g) {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2, r = o.w / 2 - 1.5;
  g.setAttribute('data-voice', o.id);
  el('rect', { x: o.x - 3, y: o.y - 3, width: o.w + 6, height: o.h + 6, fill: 'transparent' }, g);
  const fx = el('g', { class: 'vpin' }, g);
  el('circle', { class: 'vpin-ring', cx, cy, r }, fx);
  el('circle', { class: 'vpin-ring r2', cx, cy, r }, fx);
  el('circle', { class: 'vpin-dot', cx, cy, r }, fx);
  const k = r / 12;                                           // Mikrofon-Symbol (24er Raster) skaliert
  const m = el('g', { class: 'vpin-mic', transform: `translate(${cx - 12 * k * 0.62} ${cy - 12 * k * 0.62}) scale(${k * 0.62})` }, fx);
  el('rect', { x: 9, y: 3, width: 6, height: 11, rx: 3 }, m);
  el('path', { d: 'M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6' }, m);
  const w = el('g', { class: 'vpin-wave' }, fx);               // Wellenform rechts neben dem Pin
  [0, 1, 2].forEach(n => el('rect', { class: 'wv w' + n, x: o.x + o.w + 2 + n * 3.4, y: cy - 4, width: 2, height: 8, rx: 1 }, w));
}

// Empfänger-Platzhalter: halbtransparenter Korall-Slot mit gestricheltem Rahmen (wird beim Export zum Formularfeld)
function drawSlot(o, g) {
  const sk = SLOT_KINDS[o.slot] || SLOT_KINDS.sig, hl = o.h;
  el('rect', { class: 'slot-box', x: o.x, y: o.y, width: o.w, height: o.h, rx: 4, ry: 4 }, g);
  const fs = Math.max(3.5, Math.min(hl * 0.3, 9, (o.w - 8) / (sk.title.length * 0.56)));
  const lab = o.label ? el('text', { class: 'slot-lab', x: o.x + 4, y: o.y - 2.5, 'font-size': Math.max(3.5, Math.min(7, fs * 0.85)) }, g) : null;
  if (lab) lab.textContent = o.label;
  if (o.slot === 'sig') {
    el('line', { class: 'slot-line', x1: o.x + 5, x2: o.x + o.w - 5, y1: o.y + o.h * 0.74, y2: o.y + o.h * 0.74 }, g);
    el('text', { class: 'slot-x', x: o.x + 5, y: o.y + o.h * 0.68, 'font-size': fs * 1.2 }, g).textContent = '×';
  }
  const t = el('text', { class: 'slot-t', x: o.x + o.w / 2, y: o.slot === 'sig' ? o.y + o.h * 0.9 : o.y + o.h / 2 + fs * 0.36, 'text-anchor': 'middle', 'font-size': fs }, g);
  t.textContent = sk.title;
}

function drawObj(o, parent) {
  const g = el('g', { class: 'obj', 'data-id': o.id, 'data-layer': objLayer(o), transform: rotTf(o) }, parent);
  switch (o.type) {
    case 'text': {
      if (o.cover) el('rect', { x: o.cover.x, y: o.cover.y, width: o.cover.w, height: o.cover.h, fill: o.cover.color }, g);
      if (o.bg) el('rect', { x: o.x - 4, y: o.y - 3, width: o.w + 8, height: o.h + 6, rx: 2, fill: o.bg, stroke: '#e3c34a', 'stroke-width': 0.6 }, g);
      el('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: 'transparent' }, g);
      const t = el('text', { 'font-family': FONT_CSS[o.font] || FONT_CSS.sans, 'font-size': o.size, 'font-weight': o.bold ? 700 : 400, 'font-style': o.italic ? 'italic' : null, fill: o.color, style: 'white-space:pre' }, g);
      String(o.text).split('\n').forEach((ln, k) => { const s = el('tspan', { x: o.x, y: o.y + o.size * TEXT_ASC + k * o.size * LINE_H }, t); s.textContent = ln || ' '; });
      break;
    }
    case 'whiteout': el('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: o.color }, g); break;
    case 'highlight': el('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: o.color, 'fill-opacity': 0.4, style: 'mix-blend-mode:multiply' }, g); break;
    case 'underline': case 'strike': {
      el('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: 'transparent' }, g);
      const yy = o.type === 'underline' ? o.y + o.h - 0.5 : o.y + o.h * 0.55;
      el('line', { x1: o.x, x2: o.x + o.w, y1: yy, y2: yy, stroke: o.color, 'stroke-width': Math.max(0.8, o.h * 0.08) }, g);
      break;
    }
    case 'image': el('image', { href: o.src, x: o.x, y: o.y, width: o.w, height: o.h, preserveAspectRatio: 'none', opacity: o.opacity ?? 1 }, g); break;
    case 'measure': drawMeasure(o, g); break;
    case 'voice': drawVoicePin(o, g); break;
    case 'slot': drawSlot(o, g); break;
    case 'ink': {
      const d = inkPath(o.points, o.sharp);
      el('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(o.width, 12 / scale()), 'stroke-linecap': 'round' }, g);
      el('path', { d, fill: 'none', stroke: o.color, 'stroke-width': o.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-opacity': o.opacity ?? 1, style: (o.opacity ?? 1) < 1 ? 'mix-blend-mode:multiply' : null }, g);
      break;
    }
  }
  return g;
}

// ---------- Scan-Animation beim „Text ändern“ („Nibvion AI analysiert“, Linie von oben nach unten) ----------
const SWEEP = 1100;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function scanState(i) {
  const p = E.pages[i];
  const ready = Array.isArray(E.text[i]) && (!E.needOcr[i] || Array.isArray(E.ocr[i]));
  let st = E.scanFx[i];
  if (st === 'done' || st === 'reveal') return st;
  if (reduceMotion()) return (E.scanFx[i] = ready ? 'done' : 'loop');
  E.scanObj ||= {};
  if (!st || !E.scanObj[i]?.el.isConnected) {
    p.el.querySelector('.scan-fx')?.remove();
    E.scanObj[i] = aiScan(p.el, { src: () => p.canvas });
    st = E.scanFx[i] = 'loop';
  }
  if (ready) {
    // letzter Durchlauf: Textfelder erscheinen genau dann, wenn die Linie sie überstreicht
    E.scanFx[i] = 'reveal'; E.scanT0 = E.scanT0 || {}; E.scanT0[i] = performance.now();
    E.scanObj[i].finish(SWEEP).then(() => { if (E.scanFx[i] === 'reveal') E.scanFx[i] = 'done'; });
    return 'reveal';
  }
  return st;
}

function renderLayer(i) {
  const p = E.pages[i]; if (!p?.on) return;                // ausgehängt: wird beim Einhängen gezeichnet
  const svg = p.svg; svg.textContent = '';
  if (E.mode === 'edit' && E.tool === 'textedit') {
    const replaced = new Set(E.objects.filter(o => o.srcKey).map(o => o.srcKey));
    if (E.needOcr[i]) ensureOcr(i);
    const st = scanState(i);
    if (st !== 'loop') {
      const H = E.infos[i]?.h || 842, el0 = st === 'reveal' ? performance.now() - E.scanT0[i] : 0;
      editItems(i).forEach(t => {
        if (replaced.has(t.key)) return;
        const r = el('rect', { class: 'titem' + (st === 'reveal' ? ' rev' : ''), x: t.x - 0.5, y: t.top - 0.5, width: t.w + 1, height: t.h + 1, rx: 0.8, 'data-key': t.key }, svg);
        if (st === 'reveal') r.style.animationDelay = `${Math.round(SWEEP * (t.top + t.h / 2) / H - el0)}ms`;
      });
    }
  } else p.el.querySelector('.scan-fx')?.remove();
  E.objects.filter(o => o.page === i).forEach(o => drawObj(o, svg));
  if (E.md?.page === i) { E.md.g = el('g', { class: 'm-draft' }, svg); drawDraft(); }
  drawTsel(svg, i);
  insp?.drawLayer(svg, i);
  const s = E.sel && byId(E.sel);
  if (s && s.page === i && s.type === 'measure') {
    // Messpunkte zum Nachjustieren (mit Lupe)
    s.pts.forEach((p, k) => el('circle', { class: 'm-vert', cx: p[0], cy: p[1], r: 9 / scale(), 'data-mv': k }, svg));
  } else if (s && s.page === i) {
    const b = bbox(s), pad = 4 / scale(), r = 9 / scale();
    const sg = el('g', { transform: rotTf(s) }, svg);
    el('rect', { class: 'selbox', x: b.x - pad, y: b.y - pad, width: b.w + 2 * pad, height: b.h + 2 * pad, rx: 3 / scale() }, sg);
    const hg = s.type === 'voice' ? sg : el('g', { class: 'handle-g' + (canRotate(s) ? ' rot' : ''), 'data-handle': 1 }, sg);
    if (s.type !== 'voice') el('circle', { class: 'handle', cx: b.x + b.w + pad, cy: b.y + b.h + pad, r, 'data-handle': 1 }, hg);
    if (canRotate(s)) {
      // kleines Dreh-Symbol im Punkt
      const hx = b.x + b.w + pad, hy = b.y + b.h + pad, q = r * 0.5;
      el('path', { class: 'handle-ic', d: `M${hx - q} ${hy + q * 0.2}A${q} ${q} 0 1 1 ${hx + q * 0.25} ${hy + q * 0.95}`, 'data-handle': 1 }, hg);
      el('path', { class: 'handle-ic', d: `M${hx - q * 1.35} ${hy - q * 0.25}L${hx - q} ${hy + q * 0.35}L${hx - q * 0.4} ${hy}`, 'data-handle': 1 }, hg);
    }
  }
}

// ======================= Zeiger-Interaktion =======================
let G = null; // laufende Geste
const activePointers = new Set();
function svgPt(e, i) {
  const svg = E.pages[i].svg; const m = svg.getScreenCTM().inverse();
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
  return [p.x, p.y];
}

function onDown(e, i) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  lastPT = e.pointerType;
  activePointers.add(e.pointerId);
  if (activePointers.size > 1) { cancelGesture(); return; }
  const k = kind();
  const [x, y] = svgPt(e, i);
  if (insp?.on) {                      // Element-Details: Antippen zeigt Infos statt Werkzeug
    const cx = e.clientX, cy = e.clientY;
    G = { type: 'tap', page: i, pid: e.pointerId, sx: x, sy: y, moved: false, fn: () => insp.tapAt(i, x, y, cx, cy) };
    return;
  }
  const vp = e.target.closest?.('[data-voice]');
  if (vp && (k === 'none' || E.tool === 'voice')) {   // Pin antippen → Mini-Player
    const vo = byId(vp.dataset.voice);
    if (vo) { G = { type: 'tap', page: i, pid: e.pointerId, sx: x, sy: y, moved: false, fn: () => playPin(vo) }; return; }
  }
  if (k === 'none') {
    if (E.mode !== 'view') return;
    const svg0 = E.pages[i].svg, h = e.target.closest?.('[data-tsh]')?.dataset.tsh;
    if (h && E.tsel?.page === i) {          // Griff ziehen: anderes Ende bleibt fest
      const lo = Math.min(E.tsel.a, E.tsel.b), hi = Math.max(E.tsel.a, E.tsel.b);
      G = { type: 'tsel', page: i, pid: e.pointerId, sx: x, sy: y, moved: false, anchor: h === 'lo' ? hi : lo };
      hideTselBar(); try { svg0.setPointerCapture(e.pointerId); } catch {}
      e.preventDefault(); return;
    }
    G = { type: 'press', page: i, pid: e.pointerId, sx: x, sy: y, cx: e.clientX, cy: e.clientY, moved: false, t0: performance.now() };
    tselStart(i, x, y);
    return;
  }
  const target = e.target;
  const svg = E.pages[i].svg;
  const begin = (g) => { G = { ...g, page: i, pid: e.pointerId, sx: x, sy: y, moved: false }; try { svg.setPointerCapture(e.pointerId); } catch {} };

  const mv = target.closest?.('[data-mv]');
  if (mv && E.sel && byId(E.sel)?.type === 'measure') {
    const o = byId(E.sel); snapshot(); e.preventDefault();
    begin({ type: 'mvert', obj: o, k: +mv.dataset.mv, orig: JSON.parse(JSON.stringify(o.pts)), cx: e.clientX, cy: e.clientY });
    mLoupe(e, i, o.pts[+mv.dataset.mv], neighbor(o, +mv.dataset.mv));
    return;
  }
  if (k === 'measure') return mDown(e, i, x, y, begin);
  if (target.closest?.('[data-handle]') && E.sel) {
    const o = byId(E.sel); snapshot();
    if (canRotate(o)) {
      const b = bbox(o), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      return begin({ type: 'transform', obj: o, orig: JSON.parse(JSON.stringify(o)), cx, cy, a0: Math.atan2(y - cy, x - cx), d0: Math.max(1e-3, Math.hypot(x - cx, y - cy)), snapped: true });
    }
    return begin({ type: 'resize', obj: o, orig: JSON.parse(JSON.stringify(o)), b: bbox(o) });
  }
  if (k === 'ink') {
    const base = E.objects.slice();
    const isM = E.tool === 'marker';
    const o = { id: uid(), type: 'ink', page: i, points: [[x, y]], color: settings.get(isM ? 'markerColor' : 'penColor'), width: settings.get(isM ? 'markerWidth' : 'penWidth'), opacity: isM ? 0.45 : 1 };
    E.objects.push(o);
    const g = drawObj(o, svg);
    e.preventDefault();
    begin({ type: 'ink', obj: o, paths: g.querySelectorAll('path'), raw: [[x, y]], base, inv: svg.getScreenCTM()?.inverse() });
    holdArm(e);
    return;
  }
  if (k === 'eraser') {
    snapshot(); hideHover();
    if (E.sel) { E.sel = null; hideSelMenu(); renderLayer(i); }
    const dot = el('circle', { class: 'eraser-dot', cx: x, cy: y, r: eraserR() }, svg);
    const precise = settings.get('eraserMode') !== 'object';
    // Unterschriften vorab laden – dann kennt der Radierer ihre Pixel schon beim ersten Kontakt
    const imgs = new Map(precise ? E.objects.filter(o => o.page === i && isSig(o)).map(o => [o.id, imgEraser(o)]) : []);
    e.preventDefault();
    begin({ type: 'erase', dot, removed: 0, precise, imgs, last: [x, y], t: performance.now(), cx: e.clientX, cy: e.clientY });
    eraseSeg(i, [x, y], [x, y], e.clientX, e.clientY);
    return;
  }
  if (k === 'drag') {
    const d = el('rect', { class: 'draft', x, y, width: 0, height: 0 }, svg);
    e.preventDefault();
    return begin({ type: 'drag', draft: d });
  }
  const objEl = target.closest?.('.obj');
  if (objEl) {
    const o = byId(objEl.dataset.id);
    if (o) {
      const wasSel = E.sel === o.id;
      select(o.id);
      // Fangziele & Bezugskante einmalig beim Greifen berechnen – nicht bei jedem pointermove
      return begin({ type: 'move', obj: o, orig: JSON.parse(JSON.stringify(o)), wasSel, snap: false, T: guideTargets(i, o.id), b0: rbbox(o), base: baseOff(o), kx: null, ky: null });
    }
  }
  if (k === 'textedit' && target.dataset?.key) {
    return begin({ type: 'tap', fn: () => replaceText(i, target.dataset.key) });
  }
  if (k === 'place') return begin({ type: 'tap', fn: () => placeAt(i, x, y) });
  // leere Fläche: Auswahl aufheben (bei Tipp)
  begin({ type: 'tap', fn: () => { if (E.sel) { E.sel = null; hideSelMenu(); renderLayer(i); } } });
}

function onMove(e) {
  if (!G) return hoverEraser(e);
  if (e.pointerId !== G.pid) return;
  if (G.type === 'ink') { inkMove(e); touchLoupe(e); return; }
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  const [x, y] = svgPt(e, G.page);
  const dx = x - G.sx, dy = y - G.sy;
  if (!G.moved && Math.hypot(dx, dy) * scale() > 4) G.moved = true;
  switch (G.type) {
    case 'press': if (Math.hypot(e.clientX - G.cx, e.clientY - G.cy) > 8) { clearTimeout(G.timer); G = null; } break;
    case 'tsel': tselMove(x, y); e.preventDefault(); break;
    case 'erase': {
      for (const ev of evs) { const p = svgPt(ev, G.page); eraseSeg(G.page, G.last, p, ev.clientX, ev.clientY); G.last = p; }
      if (!G.dot.isConnected) E.pages[G.page].svg.appendChild(G.dot);
      G.dot.setAttribute('cx', x); G.dot.setAttribute('cy', y);
      e.preventDefault(); break;
    }
    case 'drag': {
      G.draft.setAttribute('x', Math.min(x, G.sx)); G.draft.setAttribute('y', Math.min(y, G.sy));
      G.draft.setAttribute('width', Math.abs(dx)); G.draft.setAttribute('height', Math.abs(dy));
      G.ex = x; G.ey = y; break;
    }
    case 'move': {
      if (!G.moved) return;
      if (!G.snap) { E.undo.push(JSON.stringify(E.objects.map(o => o.id === G.obj.id ? G.orig : o))); E.redo = []; G.snap = true; hideSelMenu(); }
      const s = precisionSnap(G, dx, dy);
      moveObj(G.obj, G.orig, s.dx, s.dy); renderLayer(G.page); drawGuides(G.page, s); break;
    }
    case 'resize': resizeObj(G.obj, G.orig, G.b, x, y); renderLayer(G.page); hideSelMenu(); break;
    case 'mdraw': mMove(e, x, y); break;
    case 'mvert': {
      const o = G.obj, nb = neighbor(o, G.k), sn = snapAngle(nb, [x, y], mSnapOn());
      if (sn.snapped !== false && sn.snapped !== G.lastSnap) haptic();
      G.lastSnap = sn.snapped; o.pts[G.k] = sn.p; renderLayer(G.page); hideSelMenu();
      mLoupe(e, G.page, sn.p, nb, sn.snapped); break;
    }
    case 'transform': transformObj(G, x, y, e); renderLayer(G.page); hideSelMenu(); break;
  }
  touchLoupe(e);
}

// Stift-Pfad: nur der laufende Strich auf der aktiven Seite. Die Umrechnung Bildschirm → Seite wird
// einmal beim Aufsetzen ermittelt (getScreenCTM erzwingt sonst bei jedem Ereignis ein Layout),
// der Pfad wird höchstens einmal pro Bildschirm-Frame neu gesetzt.
function inkMove(e) {
  const g = G;
  g.inv ||= E.pages[g.page].svg.getScreenCTM()?.inverse();
  if (!g.inv) return;
  let evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
  if (!evs?.length) evs = [e];
  const pts = g.obj.points, sc = scale(), minD = 0.8 / sc, raw = g.raw, smooth = settings.get('inkSmooth') !== false;
  let r = raw[raw.length - 1];
  for (const ev of evs) {
    const q = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(g.inv), rl = raw[raw.length - 1];
    r = [q.x, q.y];
    if (Math.hypot(r[0] - rl[0], r[1] - rl[1]) < minD * 0.5) continue;
    raw.push(r);
    const p = smooth ? smoothAt(raw) : r, l = pts[pts.length - 1];         // Handschrift-Glätter
    if (Math.hypot(p[0] - l[0], p[1] - l[1]) >= minD) pts.push(p);
  }
  if (!g.moved && Math.hypot(r[0] - g.sx, r[1] - g.sy) * sc > 4) g.moved = true;
  g.raf ||= requestAnimationFrame(() => {
    g.raf = 0; if (G !== g) return;
    const d = inkPath(g.obj.points); g.paths.forEach(p => p.setAttribute('d', d));
  });
  if (Math.hypot(e.clientX - g.hold.x, e.clientY - g.hold.y) > 5) holdArm(e);
}

function onUp(e) {
  activePointers.delete(e.pointerId);
  if (!G || e.pointerId !== G.pid) return;
  const g = G; G = null; tloupe?.hide();
  clearTimeout(g.hold?.timer); cancelAnimationFrame(g.raf || 0);
  switch (g.type) {
    case 'shaped': g.anim.then(() => { E.dirtyThumb = true; changed([g.page]); }); break;
    case 'ink': {
      const rl = g.raw[g.raw.length - 1], pl = g.obj.points[g.obj.points.length - 1];
      if (g.raw.length > 1 && (rl[0] !== pl[0] || rl[1] !== pl[1])) g.obj.points.push(rl);   // Strichende exakt am Finger
    }
      if (g.obj.points.length < 2 && !g.moved) g.obj.points.push([g.obj.points[0][0] + 0.3, g.obj.points[0][1]]);
      flushBase(g); E.dirtyThumb = true; changed([g.page]); break;
    case 'erase': g.dot.remove(); finishErase(g); break;
    case 'drag': g.draft.remove(); finishDrag(g); break;
    case 'move':
      hideGuides(g.page);
      if (g.snap) { changed([g.page]); placeSelMenu(); }
      else if (g.wasSel && g.obj.type === 'text') openTextEditor(g.obj, false);
      else placeSelMenu();
      break;
    case 'resize': changed([g.page]); placeSelMenu(); break;
    case 'mdraw': mUp(g); break;
    case 'mvert': loupe?.hide(); if (!g.moved) E.undo.pop(); else haptic(); E.dirtyThumb = true; changed([g.page]); placeSelMenu(); break;
    case 'transform': hideRotTip(); if (!g.moved) E.undo.pop(); changed([g.page]); placeSelMenu(); break;
    case 'tap': if (!g.moved) g.fn(); break;
    case 'press': clearTimeout(g.timer); if (E.tsel) clearTsel(); break;
    case 'tsel': showTselBar(); break;
  }
}
function cancelGesture() {
  tloupe?.hide();
  if (!G) return;
  const g = G; G = null;
  clearTimeout(g.hold?.timer); cancelAnimationFrame(g.raf || 0);
  if (g.type === 'shaped') g.anim.then(() => { E.dirtyThumb = true; changed([g.page]); });
  if (g.type === 'ink') { E.objects = E.objects.filter(o => o !== g.obj); if (g.base) g.base = null; else E.undo.pop(); renderLayer(g.page); }
  if (g.type === 'drag') g.draft.remove();
  if (g.type === 'erase') { g.dot.remove(); const snap = E.undo.pop(); if (g.removed && snap) E.objects = JSON.parse(snap); renderLayer(g.page); }
  if (g.type === 'mdraw') { loupe?.hide(); E.md && (E.md.cur = null); drawDraft(); }
  if (g.type === 'mvert') { loupe?.hide(); g.obj.pts = g.orig; E.undo.pop(); renderLayer(g.page); }
  if (g.type === 'move') hideGuides(g.page);
  if (g.type === 'move' && g.snap) { Object.assign(g.obj, g.orig); E.undo.pop(); renderLayer(g.page); }
  if (g.type === 'transform') { hideRotTip(); Object.assign(g.obj, g.orig); E.undo.pop(); renderLayer(g.page); placeSelMenu(); }
}

// ---------- Präzisionslupe über dem Daumen (nur Touch; js/touchloupe.js) ----------
// Markieren, Zeichnen, Radieren, Rahmen aufziehen und Objekte verschieben/anpassen. Messen hat eine eigene Lupe.
const LOUPE_G = new Set(['tsel', 'ink', 'shaped', 'erase', 'drag', 'move', 'resize', 'transform']);
let tloupe = null, lastPT = '', loupeBg = '';
function touchLoupe(e) {
  if (e.pointerType !== 'touch' || !G || !LOUPE_G.has(G.type) || !G.moved) return;
  tloupe ??= createTouchLoupe({ frame: loupeFrame });
  if (!tloupe.on) loupeBg = getComputedStyle($('ed-scroll')).backgroundColor;
  if (G.type !== 'ink') tloupe.invalidate();          // Annotationen geändert → Ausschnitt neu rastern
  tloupe.track(e.clientX, e.clientY);
}
function loupeFrame() {
  const g = G; if (!g || !E.pages[g.page]) return null;
  const i = g.page, pages = [];
  let rect = null;
  for (const j of [i - 1, i, i + 1]) {
    const p = E.pages[j]; if (!p?.on) continue;
    const r = p.el.getBoundingClientRect(); if (j === i) rect = r;
    pages.push({ rect: r, canvas: p.canvas });
  }
  const info = E.infos[i], s = rect.width / info.w;                     // CSS-Pixel je PDF-Einheit
  const ed = $('editor').classList, hidden = new Set([ed.contains('hide-comment') && 'comment', ed.contains('hide-stamp') && 'stamp'].filter(Boolean));
  return {
    bg: loupeBg, pages,
    layer: { svg: E.pages[i].svg, rect, w: info.w, skip: g.type === 'ink' ? g.obj.id : null, hidden },
    live(c, map, k) {
      if (g.type === 'ink') {                                           // laufender Strich – exakt und ohne Verzögerung
        const o = g.obj, P = o.points; if (!P.length) return;
        c.strokeStyle = o.color; c.globalAlpha = o.opacity ?? 1; c.lineWidth = Math.max(1, o.width * s * k);
        c.lineCap = c.lineJoin = 'round';
        if ((o.opacity ?? 1) < 1) c.globalCompositeOperation = 'multiply';
        c.beginPath();
        P.forEach(([x, y], n) => { const [a, b] = map(rect.left + x * s, rect.top + y * s); n ? c.lineTo(a, b) : c.moveTo(a, b); });
        if (P.length === 1) c.lineTo(...map(rect.left + P[0][0] * s + 0.01, rect.top + P[0][1] * s));
        c.stroke();
      } else if (g.type === 'erase') {
        const [a, b] = map(rect.left + g.last[0] * s, rect.top + g.last[1] * s), r = eraserR() * s * k;
        c.beginPath(); c.arc(a, b, r, 0, Math.PI * 2);
        c.fillStyle = 'rgba(255,255,255,.22)'; c.fill();
        c.lineWidth = 1.4 * k / 2.2; c.strokeStyle = 'rgba(40,42,48,.6)'; c.stroke();
      }
    },
  };
}

// ---------- Smart Shapes: Finger am Ende ~400 ms ruhig halten → Form erkennen und einrasten ----------
const HOLD_MS = 400;
function holdArm(e) {
  if (!G || G.type !== 'ink') return;
  clearTimeout(G.hold?.timer);
  const g = G;
  g.hold = { x: e.clientX, y: e.clientY, timer: setTimeout(() => smartShape(g), HOLD_MS) };
}
function smartShape(g) {
  if (G !== g || g.type !== 'ink' || settings.get('smartShapes') === false) return;
  const o = g.obj, sc = scale();
  if (pathLen(o.points) * sc < 40) return;                        // zu kurz (Punkt, Tippen)
  const shape = recognize(o.points, 18 / sc);
  if (!shape) return;
  // Undo: erst zurück zum freien Strich, dann ganz weg
  cancelAnimationFrame(g.raf || 0); g.raf = 0;
  flushBase(g);
  E.undo.push(JSON.stringify(E.objects)); if (E.undo.length > 80) E.undo.shift(); E.redo = [];
  const from = o.points.slice();
  o.points = shape.pts; o.sharp = true; o.shape = shape.kind;
  g.type = 'shaped';
  haptic();
  const paths = [...g.paths];
  g.anim = morph(from, shape, pts => { const d = inkPath(pts, true); paths.forEach(p => p.setAttribute('d', d)); if (G === g) tloupe?.refresh(); }, { reduced: reduceMotion() });
  tloupe?.refresh();
  hint(`${shape.label} erkannt`);
  updUndoBtns();
}
// Treffer auf eine Zeichnung (auch zwischen weit auseinanderliegenden Eckpunkten der Formen)
function inkHit(o, x, y, r) {
  const P = o.points;
  if (P.length === 1) return Math.hypot(P[0][0] - x, P[0][1] - y) < r;
  for (let k = 1; k < P.length; k++) {
    const [ax, ay] = P[k - 1], [bx, by] = P[k], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    if (Math.hypot(x - ax - t * dx, y - ay - t * dy) < r) return true;
  }
  return false;
}
window.addEventListener('pointermove', onMove, { passive: false });
window.addEventListener('pointerup', onUp);
window.addEventListener('pointercancel', e => { activePointers.delete(e.pointerId); if (G && G.pid === e.pointerId) { tloupe?.hide(); if (G.type === 'tap') G = null; else if (G.type === 'press') { clearTimeout(G.timer); G = null; } else onUp(e); } });

function moveObj(o, orig, dx, dy) {
  if (o.type === 'ink') o.points = orig.points.map(([x, y]) => [x + dx, y + dy]);
  else if (o.type === 'measure') o.pts = orig.pts.map(([x, y]) => [x + dx, y + dy]);
  else { o.x = orig.x + dx; o.y = orig.y + dy; }
}
// ======================= Präzision beim Verschieben =======================
// 1) Smart Guides: Kanten & Mitte des gezogenen Elements rasten an Seitenmitte, Seitenrändern,
//    inneren Druckrändern und an Kanten/Mittelachsen der anderen Elemente der Seite ein.
// 2) Linien-Magnet: Unterschriften, Datum und Texte setzen sich auf Unterschriften-Linien
//    (Vektor-Linien und „____“ aus dem PDF), die pro Seite einmal erkannt und gemerkt werden.
const SNAP_PX = 7;          // Fang-Radius in Bildschirm-Pixeln (wird durch den Zoom geteilt)
const SNAP_HOLD = 1.5;      // eingerastet: etwas größerer Radius, damit es nicht flackert
const PRINT_MARGIN = 56.69; // innerer Druckrand 20 mm
const LINE_GAP = 2.5;       // Unterkante sitzt so viele pt über der Linie
function guideTargets(i, skip) {
  const { w: W, h: H } = E.infos[i] || { w: 0, h: 0 };
  const xs = [{ v: W / 2, k: 'pc' }, { v: 0, k: 'p0' }, { v: W, k: 'p1' }, { v: PRINT_MARGIN, k: 'm0' }, { v: W - PRINT_MARGIN, k: 'm1' }];
  const ys = [{ v: H / 2, k: 'pc' }, { v: 0, k: 'p0' }, { v: H, k: 'p1' }, { v: PRINT_MARGIN, k: 'm0' }, { v: H - PRINT_MARGIN, k: 'm1' }];
  E.objects.forEach(o => {
    if (o.page !== i || o.id === skip) return;
    const b = rbbox(o);
    xs.push({ v: b.x, k: o.id + 'a' }, { v: b.x + b.w / 2, k: o.id + 'c' }, { v: b.x + b.w, k: o.id + 'b' });
    ys.push({ v: b.y, k: o.id + 'a' }, { v: b.y + b.h / 2, k: o.id + 'c' }, { v: b.y + b.h, k: o.id + 'b' });
  });
  return { xs, ys };
}
// Abstand von der Oberkante zur „Unterkante“, die auf einer Linie sitzen soll (0 = kein Linien-Magnet)
function baseOff(o) {
  if (!o || Math.abs(o.rot || 0) > 1) return 0;
  if (isSig(o)) return o.h;
  if (o.type === 'text' && !o.cover && !o.bg) return o.size * (TEXT_ASC + (String(o.text).split('\n').length - 1) * LINE_H);
  return 0;
}
function snapAxis(edges, targets, prev, R) {
  let best = null;
  edges.forEach((e, n) => targets.forEach(t => {
    const d = t.v - e, k = t.k + ':' + n, lim = k === prev ? R * SNAP_HOLD : R;
    if (Math.abs(d) <= lim && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, k, v: t.v };
  }));
  return best;
}
function precisionSnap(g, dx, dy) {
  const R = SNAP_PX / scale(), b = g.b0, x0 = b.x + dx, y0 = b.y + dy;
  const s = { dx, dy, gx: null, gy: null, line: null };
  // Unterschriften-Linie hat Vorrang vor waagerechten Hilfslinien
  const lines = g.base && Array.isArray(E.lines[g.page]) ? E.lines[g.page] : null;
  if (lines) {
    const cx = x0 + b.w / 2, bot = y0 + g.base;
    let best = null;
    for (const L of lines) {
      if (cx < L.x0 - R || cx > L.x1 + R) continue;                 // horizontal innerhalb der Linie
      const d = L.y - LINE_GAP - bot, lim = R * (g.ky === L.k ? 2.2 : 1.6);
      if (Math.abs(d) <= lim && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, L };
    }
    if (best) { s.dy += best.d; s.line = best.L; }
  }
  s.gx = snapAxis([x0, x0 + b.w / 2, x0 + b.w], g.T.xs, g.kx, R);
  if (s.gx) s.dx += s.gx.d;
  if (!s.line) { s.gy = snapAxis([y0, y0 + b.h / 2, y0 + b.h], g.T.ys, g.ky, R); if (s.gy) s.dy += s.gy.d; }
  // Haptik genau einmal im Einrast-Moment – nicht beim Entlanggleiten
  const kx = s.gx?.k || null, ky = s.line ? s.line.k : s.gy?.k || null;
  if ((kx && kx !== g.kx) || (ky && ky !== g.ky)) haptic();
  g.kx = kx; g.ky = ky;
  return s;
}
function guideLayer(i) {
  const p = E.pages[i]; if (!p) return null;
  if (p.guides?.isConnected) return p.guides;
  const info = E.infos[i], g = document.createElementNS(NS, 'svg');
  g.setAttribute('class', 'guides'); g.setAttribute('viewBox', `0 0 ${info.w} ${info.h}`);
  g.gx = el('line', { class: 'guide' }, g); g.gy = el('line', { class: 'guide' }, g); g.sl = el('line', { class: 'sigline' }, g); g.win = el('rect', { class: 'dinwin' }, g);
  p.el.appendChild(g);
  return (p.guides = g);
}
function drawGuides(i, s) {
  const g = guideLayer(i); if (!g) return;
  const { w: W, h: H } = E.infos[i];
  const set = (ln, on, a) => { ln.classList.toggle('on', !!on); if (on) for (const k in a) ln.setAttribute(k, a[k]); };
  set(g.gx, s.gx, s.gx && { x1: s.gx.v, y1: 0, x2: s.gx.v, y2: H });
  set(g.gy, s.gy, s.gy && { x1: 0, y1: s.gy.v, x2: W, y2: s.gy.v });
  set(g.sl, s.line, s.line && { x1: s.line.x0, y1: s.line.y, x2: s.line.x1, y2: s.line.y });
}
// ---------- DIN-Lang-Brieffenster (A4: links 20 mm, oben 45 mm, 85 × 45 mm) ----------
const MM = 72 / 25.4, DIN = { x: 20, y: 45, w: 85, h: 45 };
function showDinFrame(i, ms = 3500) {
  const g = guideLayer(i); if (!g) return;
  g.win.setAttribute('x', DIN.x * MM); g.win.setAttribute('y', DIN.y * MM); g.win.setAttribute('width', DIN.w * MM); g.win.setAttribute('height', DIN.h * MM);
  g.win.classList.add('on'); clearTimeout(g.winT); g.winT = setTimeout(() => g.win.classList.remove('on'), ms);
}
function dinAlign(o, snap = true) {
  const info = E.infos[o.page]; if (!info || o.type !== 'text') return false;
  if (snap) snapshot();
  measure(o);
  o.rot = 0; o.x = DIN.x * MM; o.y = DIN.y * MM;
  E.dirtyThumb = true; changed([o.page]); haptic();
  const warn = [];
  if (Math.abs(info.w - 595.3) > 18 || Math.abs(info.h - 841.9) > 18) warn.push('Seite ist nicht A4');
  if (o.w > DIN.w * MM + 0.5) warn.push('Text breiter als 85 mm');
  if (o.h > DIN.h * MM + 0.5) warn.push('Text höher als 45 mm');
  if (settings.get('dinGuide') !== false) showDinFrame(o.page);
  toast(warn.length ? 'Im DIN-Lang-Fenster · ' + warn.join(' · ') : 'Im DIN-Lang-Fenster (20 / 45 mm)');
  return true;
}
function hideGuides(i) { const g = E.pages[i]?.guides; if (g) [g.gx, g.gy, g.sl].forEach(l => l.classList.remove('on')); }

// Waagerechte Linien einer Seite (einmal pro Seite, im Hintergrund – nie während pointermove)
function sigLines(i) {
  if (E.lines[i] || !E.pdf || safeDoc()) return;
  const pdf = E.pdf, lines = E.lines;
  lines[i] = 'pending';
  (async () => {
    const out = [];
    try {
      const page = await pdf.getPage(i + 1), vp = page.getViewport({ scale: 1 }), W = vp.width;
      const add = (x0, x1, y, min = 24) => { if (x0 > x1) [x0, x1] = [x1, x0]; const w = x1 - x0; if (w >= min && w <= W * 0.9) out.push({ x0, x1, y }); };
      // a) Vektor-Linien und schmale gefüllte Rechtecke
      const ol = await page.getOperatorList(), OPS = pdfjsLib.OPS, mul = pdfjsLib.Util.transform;
      let ctm = vp.transform.slice(); const stack = [];
      for (let k = 0; k < ol.fnArray.length; k++) {
        const fn = ol.fnArray[k], a = ol.argsArray[k];
        if (fn === OPS.save) stack.push(ctm);
        else if (fn === OPS.restore) ctm = stack.pop() || ctm;
        else if (fn === OPS.transform) ctm = mul(ctm, a);
        else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (Array.isArray(a?.[0]) || ArrayBuffer.isView(a?.[0])) ctm = mul(ctm, a[0]); }
        else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
        else if (fn === OPS.constructPath) pathLines(a, ol.fnArray[k + 1], ctm, OPS, add);
      }
      // b) Unterstrich-Folgen „___“ aus dem Text (genaue Start-/End-X und Y)
      const items = await loadText(i);
      (Array.isArray(items) ? items : []).forEach(it => {
        const re = /_{3,}/g; let m;
        while ((m = re.exec(it.str))) {
          let x0 = it.x, x1 = it.x + it.w;
          if (m[0].length !== it.str.length) {
            mctx.font = `${it.size}px ${FONT_CSS[it.font] || FONT_CSS.sans}`;
            const tot = mctx.measureText(it.str).width || 1, f = it.w / tot;
            x0 = it.x + mctx.measureText(it.str.slice(0, m.index)).width * f;
            x1 = x0 + mctx.measureText(m[0]).width * f;
          }
          add(x0, x1, it.base + it.size * 0.12, 12);
        }
      });
    } catch (e) { console.warn(e); }
    if (pdf !== E.pdf || lines !== E.lines) return;
    // gleiche Linien (z. B. Rechteck aus zwei Kanten, doppelt gezeichnet) zusammenfassen
    out.sort((a, b) => a.y - b.y || a.x0 - b.x0);
    const res = [];
    for (const L of out) {
      const q = res.find(r => Math.abs(r.y - L.y) < 1.5 && L.x0 <= r.x1 + 1 && L.x1 >= r.x0 - 1);
      if (q) { q.x0 = Math.min(q.x0, L.x0); q.x1 = Math.max(q.x1, L.x1); } else res.push({ ...L });
      if (res.length >= 400) break;
    }
    res.forEach((L, n) => L.k = 'L' + n);
    lines[i] = res;
  })();
}
// Pfad aus der pdf.js-Operatorliste → waagerechte Linien (pdf.js ≥ 5: [Zeichen-Op, [Pfaddaten], minMax], ältere: [Ops, Koordinaten, minMax])
function pathLines(a, next, ctm, OPS, add) {
  if (!a) return;
  const subs = []; let cur = null, paint;
  const move = (x, y) => { cur = { pts: [[x, y]], curved: false }; subs.push(cur); };
  const line = (x, y) => cur ? cur.pts.push([x, y]) : move(x, y);
  const curve = (x, y) => { line(x, y); cur.curved = true; };
  const rect = (x, y, w, h) => { move(x, y); line(x + w, y); line(x + w, y + h); line(x, y + h); line(x, y); };
  if (typeof a[0] === 'number') {
    paint = a[0];
    const d = Array.isArray(a[1]) ? a[1][0] : a[1]; if (!d) return;
    for (let n = 0; n < d.length;) {
      switch (d[n++]) {                                 // DrawOPS: 0 moveTo, 1 lineTo, 2 curveTo, 3 quadraticCurveTo, 4 closePath
        case 0: move(d[n++], d[n++]); break;
        case 1: line(d[n++], d[n++]); break;
        case 2: n += 6; curve(d[n - 2], d[n - 1]); break;
        case 3: n += 4; curve(d[n - 2], d[n - 1]); break;
        case 4: if (cur) line(...cur.pts[0]); break;
        default: return;
      }
    }
  } else if (Array.isArray(a[0])) {
    paint = next;
    const c = a[1] || []; let n = 0;
    for (const op of a[0]) {
      if (op === OPS.moveTo) move(c[n++], c[n++]);
      else if (op === OPS.lineTo) line(c[n++], c[n++]);
      else if (op === OPS.curveTo) { n += 6; curve(c[n - 2], c[n - 1]); }
      else if (op === OPS.curveTo2 || op === OPS.curveTo3) { n += 4; curve(c[n - 2], c[n - 1]); }
      else if (op === OPS.rectangle) rect(c[n++], c[n++], c[n++], c[n++]);
      else if (op === OPS.closePath) { if (cur) line(...cur.pts[0]); }
    }
  } else return;
  if (paint == null || paint === OPS.endPath) return;   // nur Beschneidungspfad – nicht sichtbar
  const stroked = [OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint);
  const T = ([x, y]) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
  for (const sp of subs) {
    if (sp.curved) continue;
    const P = sp.pts.map(T);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    P.forEach(([x, y]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
    if (y1 - y0 <= 3) { add(x0, x1, (y0 + y1) / 2); continue; }  // einzelne Linie oder schmaler Balken
    if (!stroked) continue;                                      // gefüllte Fläche: Kanten sind keine Linien
    for (let n = 1; n < P.length; n++) if (Math.abs(P[n][1] - P[n - 1][1]) < 0.6) add(P[n - 1][0], P[n][0], (P[n][1] + P[n - 1][1]) / 2);
  }
}

function resizeObj(o, orig, b, x, y) {
  const nw = Math.max(6, x - b.x), nh = Math.max(4, y - b.y);
  if (o.type === 'text') {
    const f = nw / b.w; o.size = Math.max(4, Math.min(200, orig.size * f)); measure(o);
  } else if (o.type === 'image') {
    const ar = orig.h / orig.w; o.w = nw; o.h = nw * ar;
  } else if (o.type === 'ink') {
    const f = Math.max(0.05, nw / b.w);
    o.points = orig.points.map(([px, py]) => [b.x + (px - b.x) * f, b.y + (py - b.y) * f]);
    o.width = Math.max(0.3, orig.width * f);
  } else { o.w = nw; o.h = nh; }
}
// Eck-Punkt: Abstand zur Mitte = Größe, Winkel zur Mitte = Drehung (rastet bei 0/90/180/270° ein)
function transformObj(g, x, y, e) {
  const o = g.obj, orig = g.orig, { cx, cy } = g;
  const d = Math.hypot(x - cx, y - cy), a = Math.atan2(y - cy, x - cx);
  let f = Math.max(0.08, Math.min(12, d / g.d0));
  let dDeg = (a - g.a0) * 180 / Math.PI;
  const base = o.type === 'ink' ? 0 : (orig.rot || 0);
  let total = base + dDeg;
  const near = Math.round(total / 90) * 90, snap = Math.abs(total - near) < 5;
  if (snap) { total = near; dDeg = near - base; }
  if (snap && !g.snapped) haptic();
  g.snapped = snap;
  if (o.type === 'image') {
    o.w = Math.max(6, orig.w * f); o.h = o.w * orig.h / orig.w; f = o.w / orig.w;
    o.x = cx - o.w / 2; o.y = cy - o.h / 2; o.rot = normDeg(total);
  } else if (o.type === 'text') {
    o.size = Math.max(4, Math.min(200, orig.size * f)); f = o.size / orig.size;
    measure(o); o.x = cx - o.w / 2; o.y = cy - o.h / 2; o.rot = normDeg(total);
  } else if (o.type === 'ink') {
    o.points = rotatePts(orig.points, cx, cy, dDeg, f);
    o.width = Math.max(0.3, orig.width * f);
    g.inkDeg = dDeg;
  }
  if (g.moved || Math.abs(f - 1) > 0.01 || Math.abs(dDeg) > 0.5) { g.moved = true; showRotTip(e, o.type === 'ink' ? normDeg(dDeg) : (o.rot || 0), f, snap); }
}
// ---------- Radierer ----------
// Präzision (Standard): trennt Striche genau unter der Spitze auf, Unterschriften werden pixelgenau radiert.
// Objekt: löscht ganze Striche bzw. Unterschriften. Krümel + Mikropuls nur, wenn wirklich Tinte weggeht.
const eraserR = () => (ERASER_SIZES[settings.get('eraserSize')] || ERASER_SIZES.m) / scale();
const isSig = o => o.type === 'image' && o.kindTag === 'sig';
function toLocal(o, x, y) {
  if (o.rot) {
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2, a = -o.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const dx = x - cx, dy = y - cy; x = cx + dx * c - dy * s; y = cy + dx * s + dy * c;
  }
  return [x - o.x, y - o.y];
}
/** Radierer von a nach b (PDF-Einheiten) führen – in kleinen Schritten, damit schnelle Bewegungen keine Lücken lassen */
function eraseSeg(i, a, b, sx, sy) {
  const r = eraserR(), d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.min(40, Math.max(1, Math.ceil(d / (r * 0.45))));
  let col = null;
  for (let k = 1; k <= n; k++) { const c = eraseAt(i, a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, r); if (c) col = c; }
  if (!col) return;
  const t = performance.now(), dt = Math.max(8, t - G.t);
  const vx = (sx - G.cx) / dt * 1000, vy = (sy - G.cy) / dt * 1000;
  G.t = t; G.cx = sx; G.cy = sy;
  crumbs(sx, sy, col, 1 + Math.min(3, Math.round(d * scale() / 7)), vx, vy);
  erasePulse();
}
function eraseAt(i, x, y, r) {
  const svg = E.pages[i].svg;
  const gOf = o => svg.querySelector(`.obj[data-id="${o.id}"]`);
  let col = null;
  if (!G.precise) {
    const gone = E.objects.filter(o => o.page === i && (o.type === 'ink' ? inkHit(o, x, y, r + o.width / 2)
      : isSig(o) && (([lx, ly]) => lx > -r && ly > -r && lx < o.w + r && ly < o.h + r)(toLocal(o, x, y))));
    if (!gone.length) return null;
    E.objects = E.objects.filter(o => !gone.includes(o));
    for (const o of gone) {
      const g = gOf(o); if (!g) continue;
      g.removeAttribute('data-id');
      if (g.animate && !noMotion()) g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out' }).onfinish = () => g.remove();
      else g.remove();
    }
    G.removed += gone.length;
    return gone[0].color || '#3a3d44';
  }
  for (let k = 0; k < E.objects.length; k++) {
    const o = E.objects[k];
    if (o.page !== i) continue;
    if (o.type === 'ink') {
      const pieces = cutStroke(o.points, x, y, r + o.width / 2, 0.15 / scale());
      if (!pieces) continue;
      const repl = pieces.map(points => ({ ...o, id: uid(), points }));
      E.objects.splice(k, 1, ...repl);
      const old = gOf(o);
      for (const n of repl) { const g = drawObj(n, svg); if (old) svg.insertBefore(g, old); }
      old?.remove();
      k += repl.length - 1;
      G.removed++; col = o.color;
    } else if (isSig(o)) {
      const [lx, ly] = toLocal(o, x, y);
      let st = G.imgs.get(o.id);
      if (!st) { if (lx < -r || ly < -r || lx > o.w + r || ly > o.h + r) continue; G.imgs.set(o.id, st = imgEraser(o)); }
      const c = st.hit(lx, ly, r); if (!c) continue;
      st.cut(lx, ly, r);
      // Live-Ansicht: SVG-Maske; beim Loslassen wird die Unterschrift neu berechnet (destination-out)
      const g = gOf(o), im = g?.querySelector('image');
      if (im) {
        let m = g.querySelector('mask');
        if (!m) {
          const mid = 'er-' + o.id;
          m = el('mask', { id: mid, maskUnits: 'userSpaceOnUse', x: o.x - 2, y: o.y - 2, width: o.w + 4, height: o.h + 4 }, g);
          el('rect', { x: o.x - 2, y: o.y - 2, width: o.w + 4, height: o.h + 4, fill: '#fff' }, m);
          im.setAttribute('mask', `url(#${mid})`);
        }
        el('circle', { cx: o.x + lx, cy: o.y + ly, r, fill: '#000' }, m);
      }
      G.removed++; col = c;
    }
  }
  if (col) { svg.appendChild(G.dot); E.dirtyThumb = true; }
  return col;
}
async function finishErase(g) {
  for (const [id, st] of g.imgs) {
    if (!st.dirty) continue;
    const src = await st.bake(), o = byId(id);
    if (!o || src === undefined) continue;
    if (src === null) E.objects = E.objects.filter(x => x !== o); else o.src = src;
  }
  if (!g.removed) E.undo.pop(); else E.dirtyThumb = true;
  changed([g.page]);
}
// Stift/Maus über der Seite (ohne Berühren): Radierer-Kreis als Vorschau
let hov = null;
function hideHover() { hov?.remove(); hov = null; }
function hoverEraser(e) {
  if (e.pointerType === 'touch' || kind() !== 'eraser' || !E.pages?.length) return hideHover();
  const svg = e.target.closest?.('svg.layer'), i = svg ? +(svg.parentNode?.dataset.i ?? -1) : -1;
  if (i < 0) return hideHover();
  const [x, y] = svgPt(e, i);
  if (!hov || !hov.isConnected || hov.ownerSVGElement !== svg) { hideHover(); hov = el('circle', { class: 'eraser-dot hover' }, svg); }
  hov.setAttribute('cx', x); hov.setAttribute('cy', y); hov.setAttribute('r', eraserR());
}

function finishDrag(g) {
  const i = g.page;
  const x0 = Math.min(g.sx, g.ex ?? g.sx), y0 = Math.min(g.sy, g.ey ?? g.sy);
  const w = Math.abs((g.ex ?? g.sx) - g.sx), h = Math.abs((g.ey ?? g.sy) - g.sy);
  const tiny = w * scale() < 6 && h * scale() < 6;
  if (E.tool === 'whiteout') {
    if (tiny) return hint('Ziehe ein Feld auf');
    snapshot();
    const col = sampleColors(i, { x: x0, y: y0, w, h }).bg;
    const o = { id: uid(), type: 'whiteout', page: i, x: x0, y: y0, w, h, color: col === '#000000' ? '#ffffff' : col };
    E.objects.push(o); E.dirtyThumb = true; select(o.id); changed([i]); return;
  }
  // Markieren / Unterstreichen / Durchstreichen
  const items = textItems(i);
  const rects = [];
  if (tiny) {
    const it = items.find(t => g.sx >= t.x && g.sx <= t.x + t.w && g.sy >= t.top && g.sy <= t.top + t.h);
    if (it) rects.push({ x: it.x, y: it.top, w: it.w, h: it.h });
  } else {
    items.forEach(t => {
      const cy = t.top + t.h / 2;
      if (cy < y0 - 1 || cy > y0 + h + 1) return;
      const a = Math.max(t.x, x0), b = Math.min(t.x + t.w, x0 + w);
      if (b - a > 1) rects.push({ x: a, y: t.top, w: b - a, h: t.h });
    });
    if (!rects.length) rects.push({ x: x0, y: y0, w, h: Math.max(h, 8) });
  }
  if (!rects.length) return hint('Kein Text gefunden – ziehe über den Text');
  snapshot();
  const color = settings.get(E.tool === 'highlight' ? 'hlColor' : 'lineColor');
  rects.forEach(r => E.objects.push({ id: uid(), type: E.tool, page: i, ...r, color }));
  E.dirtyThumb = true; haptic(); changed([i]);
}

// ======================= Text auswählen im Ansehen-Modus =======================
// Lange drücken (≈ 380 ms) auf ein Wort → Auswahl, Ziehen erweitert sie (auch an den Griffen).
// Danach schwebt eine Aktionsleiste darüber (Feder-Animation): Markieren, Unterstreichen,
// Schwärzen, Vorlesen, Kopieren. Markieren/Unterstreichen wischen sich wie ein Filzstift ein.
const TS_PRESS = 380;
function pageWords(i) {
  E.words ||= {};
  if (E.words[i]) return E.words[i];
  const items = textItems(i); if (!items.length) return [];
  const out = [];
  items.forEach(t => {
    mctx.font = `${t.italic ? 'italic ' : ''}${t.bold ? '700' : '400'} 100px ${FONT_CSS[t.font] || FONT_CSS.sans}`;
    const f = t.w / (mctx.measureText(t.str).width || 1);
    const re = /\S+/g; let m;
    while ((m = re.exec(t.str))) {
      const x = t.x + mctx.measureText(t.str.slice(0, m.index)).width * f;
      out.push({ s: m[0], x, w: Math.max(1, mctx.measureText(m[0]).width * f), top: t.top, h: t.h, k: out.length });
    }
  });
  return (E.words[i] = out);
}
const sameLine = (a, b) => Math.abs((a.top + a.h / 2) - (b.top + b.h / 2)) < Math.min(a.h, b.h) * 0.5;
function wordAt(i, x, y, loose) {
  let best = null, bd = 1e9;
  for (const w of pageWords(i)) {
    const dx = x < w.x ? w.x - x : x > w.x + w.w ? x - w.x - w.w : 0;
    const dy = y < w.top ? w.top - y : y > w.top + w.h ? y - w.top - w.h : 0;
    const d = dx + dy * 3; if (d < bd) { bd = d; best = w; }
  }
  return best && (loose || bd < 14 / scale()) ? best : null;
}
function tselWords() {
  const t = E.tsel; if (!t) return [];
  const W = pageWords(t.page), lo = Math.min(t.a, t.b), hi = Math.max(t.a, t.b);
  return W.slice(lo, hi + 1);
}
// Wörter zu Zeilen-Rechtecken zusammenfassen
function tselRects() {
  const rects = [];
  for (const w of tselWords()) {
    const r = rects[rects.length - 1];
    if (r && sameLine(r, w) && w.x >= r.x - 1 && w.x - (r.x + r.w) < w.h * 1.5) {
      const top = Math.min(r.top, w.top), bot = Math.max(r.top + r.h, w.top + w.h);
      r.w = w.x + w.w - r.x; r.top = top; r.h = bot - top;
    } else rects.push({ x: w.x, top: w.top, w: w.w, h: w.h });
  }
  return rects.map(r => ({ x: r.x, y: r.top, w: r.w, h: r.h }));
}
function tselText() {
  let s = '', prev = null;
  for (const w of tselWords()) { s += prev ? (sameLine(prev, w) ? ' ' : '\n') : ''; s += w.s; prev = w; }
  return s.replace(/-\n(?=\p{Ll})/gu, '');                      // Silbentrennung am Zeilenende auflösen
}
function drawTsel(svg, i) {
  const t = E.tsel; if (!t || t.page !== i) return;
  const W = pageWords(i); if (!W.length) return;
  const g = el('g', { class: 'tsel' }, svg);
  tselRects().forEach(r => el('rect', { x: r.x - 0.6, y: r.y - 0.6, width: r.w + 1.2, height: r.h + 1.2, rx: 1.2 }, g));
  const lo = W[Math.min(t.a, t.b)], hi = W[Math.max(t.a, t.b)], s = scale(), hr = 4.5 / s;
  [['lo', lo.x - 0.6, lo.top - 0.6, lo.top + lo.h + 0.6, true], ['hi', hi.x + hi.w + 0.6, hi.top - 0.6, hi.top + hi.h + 0.6, false]].forEach(([k, x, y0, y1, up]) => {
    const hg = el('g', { class: 'tsel-h', 'data-tsh': k }, g);
    el('line', { x1: x, x2: x, y1: y0, y2: y1 }, hg);
    el('circle', { cx: x, cy: up ? y0 - hr * 0.9 : y1 + hr * 0.9, r: hr }, hg);
    el('circle', { class: 'tsel-hit', cx: x, cy: up ? y0 - hr : y1 + hr, r: 16 / s, 'data-tsh': k }, hg);
  });
}
function clearTsel(silent) {
  if (!E.tsel) return;
  const i = E.tsel.page; E.tsel = null; hideTselBar();
  if (!silent) renderLayer(i);
}
function tselStart(i, x, y) {
  const go = () => {
    if (!G || G.type !== 'press' || G.page !== i) return;
    const w = wordAt(i, x, y);
    if (!w) { if (!pageWords(i).length && E.needOcr[i]) hint('Diese Seite hat keinen Text – erst „Text erkennen (OCR)“'); G = null; return; }
    if (E.tsel && E.tsel.page !== i) clearTsel();
    E.tsel = { page: i, a: w.k, b: w.k };
    G.type = 'tsel'; G.anchor = w.k; hideTselBar(); haptic(); renderLayer(i);
    if (lastPT === 'touch') { G.moved = true; touchLoupe({ pointerType: 'touch', clientX: G.cx, clientY: G.cy }); }
  };
  loadText(i).then(() => { G && G.type === 'press' && (G.timer = setTimeout(go, Math.max(0, TS_PRESS - (performance.now() - G.t0)))); });
}
function tselMove(x, y) {
  const w = wordAt(G.page, x, y, true); if (!w) return;
  const b = w.k; if (b === E.tsel.b) return;
  E.tsel.a = G.anchor; E.tsel.b = b; renderLayer(G.page);
}

// ---- schwebende Aktionsleiste mit Feder ----
let tbar = null, speaking = false;
function showTselBar() {
  const t = E.tsel; if (!t) return;
  const rects = tselRects(); if (!rects.length) return;
  if (!tbar) {
    tbar = document.createElement('div'); tbar.className = 'tselbar'; tbar.setAttribute('role', 'toolbar');
    $('editor').appendChild(tbar);
    tbar.addEventListener('pointerdown', e => e.stopPropagation());
    tbar.addEventListener('click', e => { const b = e.target.closest('[data-ta]'); if (b) { haptic(); tselAction(b.dataset.ta); } });
  }
  const acts = [['hl', 'Markieren', 'highlight'], ['ul', 'Unterstreichen', 'underline'], ['rd', 'Schwärzen', 'redact'], ['tts', speaking ? 'Stopp' : 'Vorlesen', 'speaker'], ['cp', 'Kopieren', 'copy']];
  tbar.innerHTML = acts.map(([a, l, ic]) => `<button data-ta="${a}">${icon(ic)}<span>${l}</span></button>`).join('');
  placeTselBar(true);
}
function placeTselBar(pop) {
  const t = E.tsel; if (!t || !tbar) return;
  const rects = tselRects(); if (!rects.length) return hideTselBar();
  const x0 = Math.min(...rects.map(r => r.x)), x1 = Math.max(...rects.map(r => r.x + r.w));
  const y0 = Math.min(...rects.map(r => r.y)), y1 = Math.max(...rects.map(r => r.y + r.h));
  const ctm = E.pages[t.page].svg.getScreenCTM(), er = $('editor').getBoundingClientRect();
  const a = new DOMPoint((x0 + x1) / 2, y0).matrixTransform(ctm), b = new DOMPoint((x0 + x1) / 2, y1).matrixTransform(ctm);
  const sr = $('ed-scroll').getBoundingClientRect();
  const below = a.y - 20 - 56 < sr.top + 8;
  const top = below ? Math.min(b.y + 22, sr.bottom - 64) : a.y - 20;
  const mw = tbar.offsetWidth || 320;
  tbar.style.left = Math.min(er.width - mw / 2 - 8, Math.max(mw / 2 + 8, a.x - er.left)) + 'px';
  tbar.style.top = (top - er.top) + 'px';
  const base = below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)';
  tbar.style.transformOrigin = below ? '50% 0' : '50% 100%';
  tbar.style.transform = base;
  tbar.classList.toggle('below', below);
  tselHooks.place?.({ cx: a.x - er.left, top: a.y - er.top, bottom: b.y - er.top, below, w: er.width }, tselText());
  if (pop) {
    tbar.classList.add('show');
    tbar.getAnimations?.().forEach(x => x.cancel());
    if (reduceMotion() || !tbar.animate) tbar.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
    else tbar.animate(springKeys(0.55, base), { duration: 500, easing: 'linear' });
  }
}
function hideTselBar() { tbar?.classList.remove('show'); tselHooks.hide?.(); }
// Schnittstelle für Zusatzfunktionen am Auswahltext (js/unitfx.js: Währungs- & Einheiten-Umrechner)
export const tselHooks = { place: null, hide: null };
// Schnittstelle für den Vorleser (js/speaker.js): Seitentext (auch OCR) + Seitenelemente
export const viewerApi = () => ({
  open: () => E.open && !!E.pdf,
  count: () => E.pages.length,
  current: currentPage,
  info: i => E.infos[i],
  pageEl: i => E.pages[i]?.el,
  scrollEl: () => $('ed-scroll'),
  host: () => $('editor'),
  goto: i => jumpTo(i),
  // Suche: Textstücke ohne automatische Texterkennung (gescannte Seiten nur, wenn schon gelesen)
  async searchItems(i) { await loadText(i); return E.needOcr[i] ? (Array.isArray(E.ocr[i]) ? E.ocr[i] : []) : textItems(i); },
  flyTo: (i, r) => flyToRect(i, r),
  doc: () => E.doc,
  pdf: () => E.pdf,
  bytes: () => E.bytes,
  exportBytes: () => exportBytes(),          // mit eingebrannten Anmerkungen (Treffer-Seiten-Extraktor)
  // Seite mit „Zurück zur Lesestelle“-Pille ansteuern (Seiten-Wählrad, js/pagewheel.js)
  leapTo: i => leap(i, () => jumpTo(i)),
  // Neue PDF-Bytes übernehmen (z. B. Tresor-Vermerk in den Metadaten) – Seiten und Änderungen bleiben erhalten
  async replaceBytes(out, label) {
    E.bytes = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    await commitBytes(label);
    E.doc.size = E.bytes.byteLength; await saveNow();
    await loadDocument(); setMode(E.mode, true);
  },
  mode: () => E.mode,
  save: () => saveNow(),
  // Wort unter einem Bildschirmpunkt (Fachbegriff-Erklärer, js/viewerkit.js)
  async wordAtClient(cx, cy) {
    const i = [...live].find(j => { const r = E.pages[j].el.getBoundingClientRect(); return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom; }) ?? -1;   // nur eingehängte (= sichtbare) Seiten
    if (i < 0) return null;
    await loadText(i);
    const r = E.pages[i].el.getBoundingClientRect(), inf = E.infos[i];
    const w = wordAt(i, (cx - r.left) / r.width * inf.w, (cy - r.top) / r.height * inf.h);
    return w ? { s: w.s, i } : null;
  },
  async items(i, onOcr) {
    await loadText(i);
    if (E.needOcr[i]) {
      ensureOcr(i); onOcr?.(true);
      while (E.open && E.ocr[i] === 'pending') await new Promise(r => setTimeout(r, 350));
      onOcr?.(false);
      return Array.isArray(E.ocr[i]) ? E.ocr[i] : [];
    }
    return textItems(i);
  },
});

async function tselAction(a) {
  const t = E.tsel; if (!t) return;
  const i = t.page, rects = tselRects();
  if (a === 'tts') return speak(tselText());
  if (a === 'cp') { try { await navigator.clipboard.writeText(tselText()); toast('Kopiert'); } catch { toast('Kopieren nicht möglich', true); } clearTsel(); return; }
  if (a === 'hl' || a === 'ul') {
    snapshot();
    const type = a === 'hl' ? 'highlight' : 'underline', color = settings.get(a === 'hl' ? 'hlColor' : 'lineColor');
    const objs = rects.map(r => ({ id: uid(), type, page: i, ...r, color }));
    E.objects.push(...objs); E.dirtyThumb = true;
    clearTsel(true); changed([i]);
    feltSweep(i, objs);
    return;
  }
  if (a === 'rd') {
    clearTsel();
    const ok = await confirmDlg('Endgültig schwärzen?', `Der markierte Text wird aus der PDF entfernt – nicht nur abgedeckt. Seite ${i + 1} wird dafür als Bild neu aufgebaut; Text lässt sich auf dieser Seite danach nicht mehr markieren. Das lässt sich nicht rückgängig machen.`, 'Schwärzen');
    if (!ok) return;
    busy(true, 'Wird geschwärzt …');
    try {
      const { applyRedactions } = await import('./redact.js');
      const { w, h } = E.infos[i], pad = 0.8;
      const boxes = rects.map(r => ({ page: i, x: (r.x - pad) / w, y: (r.y - pad) / h, w: (r.w + 2 * pad) / w, h: (r.h + 2 * pad) / h }));
      const out = await applyRedactions(new Uint8Array(E.bytes), boxes);
      E.bytes = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
      await commitBytes('Text geschwärzt');
      E.doc.size = E.bytes.byteLength; await saveNow();
      const top = $('ed-scroll').scrollTop;
      await loadDocument(); setMode(E.mode, true); $('ed-scroll').scrollTop = top;
      await updateThumb(); E.dirtyThumb = false;
      toast('Geschwärzt – Inhalt entfernt'); haptic();
    } catch (err) { console.error(err); toast('Schwärzen fehlgeschlagen', true); }
    finally { busy(false); }
  }
}
function stopTts() { try { window.speechSynthesis?.cancel(); speaking = false; } catch {} window.dispatchEvent(new Event('nib-tts-stop')); }
function speak(text) {
  const ss = window.speechSynthesis;
  if (!ss) return toast('Vorlesen wird hier nicht unterstützt', true);
  if (speaking) { ss.cancel(); speaking = false; showTselBar(); return; }
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'de-DE';
  const v = ss.getVoices().find(x => /^de(-|_|$)/i.test(x.lang)); if (v) u.voice = v;
  u.onend = u.onerror = () => { speaking = false; if (E.tsel) showTselBar(); };
  window.dispatchEvent(new Event('nib-tts-stop'));     // Vorleser (js/speaker.js) beenden
  ss.cancel(); ss.speak(u); speaking = true; showTselBar();
}

// ---- Filzstift: Markierung wischt sich Zeile für Zeile von links nach rechts ein ----
function feltSweep(i, objs) {
  const svg = E.pages[i]?.svg; if (!svg || reduceMotion() || !objs.length) return;
  const s = scale();
  const segs = objs.map(o => {
    const g = svg.querySelector(`.obj[data-id="${o.id}"]`); if (!g) return null;
    const id = 'fs-' + o.id, pad = o.h * 0.55;
    const cp = el('clipPath', { id }, svg);
    const r = el('rect', { x: o.x - pad, y: o.y - o.h * 0.12, width: 0, height: o.h * 1.24, rx: pad, ry: o.h * 0.62 }, cp);
    g.setAttribute('clip-path', `url(#${id})`);
    // Strichlänge in Bildschirm-Pixeln → Dauer (schnell wie ein echter Zug: ~1.3 px/ms)
    return { o, g, cp, r, pad, dur: Math.max(110, Math.min(420, o.w * s / 1.3)) };
  }).filter(Boolean);
  if (!segs.length) return;
  const tip = el('ellipse', { class: 'felt-tip', rx: 0, ry: 0, fill: objs[0].color }, svg);
  const GAP = 45;                                           // Stift absetzen zwischen den Zeilen
  const total = segs.reduce((q, x) => q + x.dur + GAP, 0);
  const ease = p => p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
  const t0 = performance.now();
  const done = () => { segs.forEach(x => { x.g.removeAttribute('clip-path'); x.cp.remove(); }); tip.remove(); };
  const frame = now => {
    if (!svg.isConnected || !tip.isConnected) return done();
    let el0 = now - t0;
    if (el0 >= total) return done();
    for (const x of segs) {
      const full = x.o.w + 2 * x.pad;
      if (el0 >= x.dur + GAP) { x.r.setAttribute('width', full); el0 -= x.dur + GAP; continue; }
      const p = Math.min(1, el0 / x.dur), e = ease(p), wNow = full * e;
      x.r.setAttribute('width', wNow);
      const o = x.o, under = o.type === 'underline';
      const cx = o.x - x.pad + wNow - x.pad * 0.5, cy = under ? o.y + o.h - 0.5 : o.y + o.h / 2 + Math.sin(p * 9) * o.h * 0.03;
      tip.setAttribute('cx', cx); tip.setAttribute('cy', cy);
      tip.setAttribute('rx', under ? 1.6 : o.h * 0.22); tip.setAttribute('ry', under ? 1.6 : o.h * 0.5);
      tip.setAttribute('fill', o.color);
      tip.setAttribute('opacity', p < 1 ? 0.55 : 0);
      break;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// ======================= Auswahl =======================
function select(id) {
  const prev = E.sel && byId(E.sel);
  E.sel = id;
  if (prev && prev.page !== byId(id)?.page) renderLayer(prev.page);
  const o = byId(id); if (o) { renderLayer(o.page); if (baseOff(o)) sigLines(o.page); }
  placeSelMenu();
}
function hideSelMenu() { $('selmenu').classList.remove('show'); }
function placeSelMenu() {
  const m = $('selmenu');
  const o = E.open && E.sel && byId(E.sel); if (!o || !E.pages[o.page]?.svg?.isConnected) return hideSelMenu();
  const b = rbbox(o), svg = E.pages[o.page].svg, ctm = svg.getScreenCTM();
  if (!ctm) return hideSelMenu();
  const p = new DOMPoint(b.x + b.w / 2, b.y).matrixTransform(ctm);
  const er = $('editor').getBoundingClientRect();
  const acts = [];
  if (o.type === 'text') acts.push(['edit', 'Bearbeiten', 'rename']);
  if (o.type === 'slot') acts.push(['label', 'Empfänger', 'rename']);
  if (o.type === 'text' && !o.cover && !o.bg) acts.push(['din', 'DIN-Lang', 'mail']);
  if (o.type === 'voice') acts.push(['play', 'Abspielen', 'play']);
  if (o.type !== 'ink' && o.type !== 'voice') acts.push(['dup', 'Duplizieren', 'copy']);
  if (canRotate(o)) acts.push(['rot', o.rot ? 'Gerade' : 'Drehen', 'rotate']);
  if (['highlight', 'underline', 'strike', 'ink', 'whiteout'].includes(o.type)) acts.push(['color', 'Farbe', 'sliders']);
  acts.push(['del', 'Löschen', 'trash']);
  m.innerHTML = acts.map(([a, l, ic]) => `<button data-a="${a}" class="${a === 'del' ? 'danger' : ''}" aria-label="${l}">${icon(ic)}<span>${l}</span></button>`).join('');
  m.querySelectorAll('[data-a]').forEach(btn => btn.onclick = () => selAction(btn.dataset.a));
  const top = Math.max(er.top + 160, p.y - 12);
  // Symbol über kleiner Beschriftung (wie iOS); zu breit fürs Display? → enger
  m.classList.remove('compact');
  if (m.scrollWidth > er.width - 16) m.classList.add('compact');
  const mw = m.offsetWidth || 300;
  m.style.left = Math.min(er.width - mw / 2 - 8, Math.max(mw / 2 + 8, p.x - er.left)) + 'px';
  m.style.top = (top - er.top) + 'px';
  m.classList.add('show');
}
function selAction(a) {
  const o = byId(E.sel); if (!o) return;
  if (a === 'del') { snapshot(); E.objects = E.objects.filter(x => x !== o); E.sel = null; hideSelMenu(); E.dirtyThumb = true; changed([o.page]); haptic(); }
  if (a === 'dup') { snapshot(); const c = JSON.parse(JSON.stringify(o)); c.id = uid(); delete c.srcKey; delete c.cover; if (c.pts) c.pts = c.pts.map(([x, y]) => [x + 12, y + 12]); else { c.x += 12; c.y += 12; } E.objects.push(c); select(c.id); changed([o.page]); }
  if (a === 'play') { hideSelMenu(); playPin(o); return; }
  if (a === 'edit') openTextEditor(o, false);
  if (a === 'label') promptDlg('Empfänger-Label', o.label || '', 'Speichern', 'z. B. Kunde oder Mieter').then(t => { if (t == null) return; snapshot(); o.label = t.slice(0, 30); changed([o.page]); placeSelMenu(); });
  if (a === 'din') { dinAlign(o); placeSelMenu(); }
  if (a === 'rot') {
    snapshot(); haptic();
    if (o.type === 'ink') { const b = bbox(o); o.points = rotatePts(o.points, b.x + b.w / 2, b.y + b.h / 2, 90); }
    else o.rot = o.rot ? 0 : 90;      // gedreht → wieder gerade, sonst 90°
    changed([o.page]); placeSelMenu();
  }
  if (a === 'color') colorSheet(o);
}

// ======================= Platzieren =======================
function visibleCenter(i) {
  const p = E.pages[i], sr = $('ed-scroll').getBoundingClientRect(), r = p.el.getBoundingClientRect();
  const cx = (Math.max(r.left, sr.left) + Math.min(r.right, sr.right)) / 2;
  const cy = (Math.max(r.top, sr.top) + Math.min(r.bottom, sr.bottom)) / 2;
  const m = p.svg.getScreenCTM().inverse();
  const q = new DOMPoint(cx, cy).matrixTransform(m);
  return [q.x, q.y];
}
function addCentered(base, fx) {
  const i = currentPage(); const [cx, cy] = visibleCenter(i);
  const info = E.infos[i];
  let w = base.w, h = base.h;
  const maxW = info.w * 0.6; if (w > maxW) { h *= maxW / w; w = maxW; }
  snapshot();
  const o = { id: uid(), page: i, type: 'image', ...base, w, h, x: cx - w / 2, y: cy - h / 2 };
  if (fx === 'stamp') o.stamp = true;
  E.objects.push(o); E.dirtyThumb = true;
  if (E.tool !== 'select') { E.tool = 'select'; renderToolbar(); }
  if (fx === 'stamp' && !noMotion()) { dropStamp(o); return; }
  select(o.id); changed([i]); haptic();
  hint('Verschieben – am Eck-Punkt skalieren & drehen');
}

// Live-Replay: Der Stiftzug wird einmalig in der echten Schreibgeschwindigkeit nachgezeichnet
// (requestAnimationFrame), danach wird die Unterschrift statisch eingefügt. Antippen überspringt.
function replaySignature(a, W) {
  return new Promise(resolve => {
    try {
      if (!a.rec?.length || noMotion()) return resolve();
      const i = currentPage(); const [cx, cy] = visibleCenter(i), info = E.infos[i];
      let w = W, h = W * a.h / a.w;
      const maxW = info.w * 0.6; if (w > maxW) { h *= maxW / w; w = maxW; }
      const p0 = toScreen(i, [cx - w / 2, cy - h / 2]), p1 = toScreen(i, [cx + w / 2, cy + h / 2]);
      const sw = p1.x - p0.x, sh = p1.y - p0.y;
      if (!(sw > 4 && sh > 4)) return resolve();
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(sw * dpr); cv.height = Math.ceil(sh * dpr);
      cv.style.cssText = `position:fixed;left:${p0.x}px;top:${p0.y}px;width:${sw}px;height:${sh}px;z-index:90;pointer-events:auto;touch-action:none`;
      document.body.appendChild(cv);
      const g = cv.getContext('2d'); g.scale(dpr * sw / a.w, dpr * sh / a.h); g.lineCap = g.lineJoin = 'round';
      const total = Math.max(...a.rec.map(s => s.pts[s.pts.length - 1][3]));
      const k = total > 6000 ? 6000 / total : 1;                    // sehr lange Unterschriften etwas straffen
      const done = new Array(a.rec.length).fill(0);
      let t0 = 0, fin = false;
      const finish = () => { if (fin) return; fin = true; cv.remove(); freeCanvas(cv); haptic(); resolve(); };
      cv.addEventListener('pointerdown', e => { e.preventDefault(); finish(); });
      const seg = (s, i2) => {
        const p = s.pts, b = p[i2], q = p[i2 - 1];
        g.strokeStyle = g.fillStyle = s.c; g.lineWidth = b[2]; g.beginPath();
        if (i2 > 1) { const z = p[i2 - 2]; g.moveTo((z[0] + q[0]) / 2, (z[1] + q[1]) / 2); g.quadraticCurveTo(q[0], q[1], (q[0] + b[0]) / 2, (q[1] + b[1]) / 2); }
        else { g.moveTo(q[0], q[1]); g.lineTo((q[0] + b[0]) / 2, (q[1] + b[1]) / 2); }
        g.stroke();
      };
      const frame = ts => {
        if (fin) return;
        if (!t0) t0 = ts;
        const t = (ts - t0) / k;
        a.rec.forEach((s, si) => {
          const p = s.pts;
          if (!done[si] && p.length && p[0][3] <= t) { g.beginPath(); g.arc(p[0][0], p[0][1], Math.max(0.8, p[0][2] / 2), 0, 7); g.fill(); done[si] = 1; }
          while (done[si] && done[si] < p.length && p[done[si]][3] <= t) seg(s, done[si]++);
        });
        if (t >= total + 60) { setTimeout(finish, 120); return; }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    } catch (e) { console.warn(e); resolve(); }
  });
}

// Empfänger-Platzhalter mittig auf die sichtbare Seite setzen
function addSlot({ slot, label, w, h }) {
  const i = currentPage(); const [cx, cy] = visibleCenter(i), info = E.infos[i];
  const f = Math.min(1, info.w * 0.6 / w); w *= f; h *= f;
  snapshot();
  const o = { id: uid(), page: i, type: 'slot', slot, label, w, h, x: cx - w / 2, y: cy - h / 2 };
  E.objects.push(o); E.dirtyThumb = true;
  if (E.tool !== 'select') { E.tool = 'select'; renderToolbar(); }
  select(o.id); changed([i]); haptic();
  hint('Verschieben – am Eck-Punkt skalieren · wird beim Teilen zum ausfüllbaren Feld');
}

// Stempel „fällt“ mit Federphysik auf die Seite, Tinten-Ring beim Aufsetzen, dann Auswahl
function dropStamp(o) {
  const i = o.page, p = E.pages[i], s = scale();
  changed([i]);
  const g = () => p.svg.querySelector(`[data-id="${o.id}"]`);
  stampDrop(p.el, { x: o.x * s, y: o.y * s, w: o.w * s, h: o.h * s }, o.src, {
    hide: () => { const n = g(); if (n) n.style.opacity = 0; },
    show: () => { const n = g(); if (n) n.style.opacity = ''; },
    onImpact: () => haptic(),
    color: '#ff6a5b',
  }).then(() => {
    if (!E.open || !byId(o.id)) return;
    select(o.id); changed([i]);
    hint('Verschieben – am Eck-Punkt skalieren & drehen');
  });
}

function placeAt(i, x, y) {
  const t = E.tool;
  if (t === 'profile') return placeProfile(i, x, y);
  if (t === 'voice') return placeVoice(i, x, y);
  if (t === 'check' || t === 'cross') {
    snapshot();
    const s = makeSymbol(t, settings.get('textColor'));
    const sz = 14;
    const o = { id: uid(), type: 'image', page: i, src: s.src, x: x - sz / 2, y: y - sz / 2, w: sz, h: sz };
    E.objects.push(o); E.dirtyThumb = true; select(o.id); changed([i]); haptic(); return;
  }
  const size = settings.get('textSize');
  const o = measure({
    id: uid(), type: 'text', page: i, x, y: y - size * 0.6, size, bold: false,
    color: t === 'note' ? '#222222' : settings.get('textColor'),
    text: t === 'date' ? today() : t === 'note' ? 'Notiz' : '',
    bg: t === 'note' ? '#fff3b0' : null,
  });
  snapshot();
  E.objects.push(o); E.dirtyThumb = true; select(o.id); changed([i]);
  if (t === 'date') return;
  openTextEditor(o, true);
}


// ======================= Mein Profil (Formular-Auto-Fill) =======================
// Stammdaten aus js/profile.js (nur lokal). Erkannt werden die echten Formularfelder (AcroForm) der PDF –
// Tipp auf ein Feld setzt den Wert passend in Größe und Lage ein. Ohne Feld landet der Text an der Tippstelle.
function profFields() {
  if (E.formFields) return Promise.resolve(E.formFields);
  const pdf = E.pdf, doc = E.doc;
  if (!pdf) return Promise.resolve([]);
  if (!E.formFieldsP) E.formFieldsP = import('./forms.js').then(m => m.readFields(pdf))
    .then(l => { const f = l.filter(x => !x.readOnly && x.type === 'text'); if (E.pdf === pdf && E.doc === doc) E.formFields = f; return f; })
    .catch(e => { console.warn(e); return []; });
  return E.formFieldsP;
}
const pfBox = (f, info) => ({ x: f.rect.x * info.w, y: f.rect.y * info.h, w: f.rect.w * info.w, h: f.rect.h * info.h });
function profileFlow() {
  import('./profile.js').then(P => P.profileMenu({
    active: E.profKey,
    onPick: k => {
      E.profKey = k; E.tool = 'profile'; E.sel = null; hideSelMenu();
      renderToolbar(); for (const i of live) renderLayer(i);
      hint(`„${P.chipLabel(k)}“ – tippe auf das Feld`); haptic();
      profFields();                                                   // Felder schon im Hintergrund lesen
    },
    onAuto: profAuto,
  })).catch(e => { console.error(e); toast('Profil konnte nicht geladen werden', true); });
}
// Text für ein Feld (oder frei an einer Stelle) als Textobjekt anlegen bzw. das vorige Profil-Objekt im Feld ersetzen
function profPut(i, f, text, at) {
  const info = E.infos[i]; if (!info || !text) return null;
  const base = settings.get('textSize');
  const box = f ? pfBox(f, info) : null;
  let o = f ? E.objects.find(q => q.type === 'text' && q.page === i && q.pfField === f.name) : null;
  const fresh = !o;
  if (fresh) o = { id: uid(), type: 'text', page: i, x: 0, y: 0, size: base, bold: false, color: settings.get('textColor'), text, ...(f ? { pfField: f.name } : {}) };
  o.text = text; o.size = box ? Math.min(base, Math.max(6, box.h * 0.68)) : base;
  measure(o);
  if (box) { while (o.w > box.w - 4 && o.size > 6) { o.size = Math.max(6, o.size - 0.5); measure(o); } o.x = box.x + 2; o.y = box.y + (box.h - o.h) / 2; }
  else { o.x = at.x; o.y = at.y - o.size * 0.6; }
  if (fresh) E.objects.push(o);
  return o;
}
async function placeProfile(i, x, y) {
  const P = await import('./profile.js');
  const info = E.infos[i]; if (!info) return;
  const fields = await profFields();
  const f = fields.filter(q => { if (q.page !== i) return false; const b = pfBox(q, info); return x >= b.x - 3 && x <= b.x + b.w + 3 && y >= b.y - 3 && y <= b.y + b.h + 3; })
    .sort((a, b) => a.rect.w * a.rect.h - b.rect.w * b.rect.h)[0] || null;
  const put = k => {
    const val = P.profileValue(k);
    if (!val) return toast(`Im Profil fehlt: ${P.chipLabel(k)}`, true);
    snapshot();
    const o = profPut(i, f, val, { x, y });
    E.dirtyThumb = true; changed([i]); haptic();
    hint(`${P.chipLabel(k)} eingesetzt${f ? '' : ' – Feld nicht erkannt, frei platziert'}`);
    return o;
  };
  const key = E.profKey || (f && P.guessKey(`${f.label} ${f.name.split('.').pop()}`));
  if (key) return put(key);
  P.profileMenu({ hint: f ? 'Welcher Wert passt in dieses Feld?' : 'Welcher Wert soll an diese Stelle?', onPick: k => put(k) });
}
async function profAuto() {
  const P = await import('./profile.js');
  const doc = E.doc, fields = await profFields();
  if (!E.open || E.doc !== doc) return;
  if (!fields.length) return toast('Keine ausfüllbaren Formularfelder erkannt – wähle einen Wert und tippe auf die Stelle', true);
  const todo = [];
  for (const f of fields) {
    if (f.value || E.objects.some(q => q.pfField === f.name)) continue;
    const k = P.guessKey(`${f.label} ${f.name.split('.').pop()}`), v = k && P.profileValue(k);
    if (v) todo.push([f, v]);
  }
  if (!todo.length) return toast('Kein Feld passend zu deinem Profil gefunden – tippe Felder einzeln an', true);
  snapshot();
  const pages = new Set();
  for (const [f, v] of todo) { if (profPut(f.page, f, v)) pages.add(f.page); }
  E.dirtyThumb = true; changed([...pages]); haptic();
  toast(`${todo.length} ${todo.length === 1 ? 'Feld' : 'Felder'} ausgefüllt – prüfen und bei Bedarf verschieben`);
}

// ======================= Sprachnotiz-Pins =======================
async function placeVoice(i, x, y) {
  if (!canRecord()) return toast('Aufnahme wird auf diesem Gerät nicht unterstützt', true);
  const doc = E.doc;
  const r = await recordSheet(); if (!r || !E.open || E.doc !== doc) return;
  const o = { id: uid(), type: 'voice', page: i, x: x - PIN / 2, y: y - PIN / 2, w: PIN, h: PIN, dur: +r.dur.toFixed(1), peaks: r.peaks, mime: r.mime };
  try { await putVoice(doc.id, o.id, r); } catch (e) { console.error(e); return toast('Sprachnotiz konnte nicht gespeichert werden', true); }
  snapshot(); E.objects.push(o); changed([i]); haptic();
  const g = E.pages[i]?.svg.querySelector(`[data-id="${o.id}"]`);
  if (g && !noMotion()) g.classList.add('vpin-pop');
  hint('Sprachnotiz-Pin gesetzt – antippen zum Abspielen');
}
function playPin(o) {
  hideSelMenu();
  openPlayer(o, $('editor'), {
    docId: E.doc.id,
    onFlip: () => { scheduleSave(); },
    onDelete: () => { snapshot(); E.objects = E.objects.filter(x => x !== o); if (E.sel === o.id) { E.sel = null; hideSelMenu(); } changed([o.page]); haptic(); toast('Sprachnotiz gelöscht'); },
  });
}

async function replaceText(i, key) {
  const it = editItems(i).find(t => t.key === key); if (!it) return;
  const ex = E.objects.find(o => o.srcKey === key);
  if (ex) { select(ex.id); return openTextEditor(ex, false); }
  const cols = sampleColors(i, { x: it.x, y: it.top, w: it.w, h: it.h });
  const size = Math.round(it.size * 10) / 10;
  snapshot();
  const o = measure({
    id: uid(), type: 'text', page: i, srcKey: key, x: it.x, y: it.base - size * TEXT_ASC, size, bold: it.bold,
    font: it.font || 'sans', italic: !!it.italic, color: cols.fg, text: it.str.replace(/\s+$/, ''),
    cover: { x: it.x - 0.8, y: it.top - 0.6, w: it.w + 1.6, h: it.h + 1.2, color: cols.bg },
  });
  E.objects.push(o); E.dirtyThumb = true; select(o.id); changed([i]);
  openTextEditor(o, true, true);
}

// ======================= Text-Editor (Sheet) =======================
const TEXT_COLORS = ['#111318', '#4a4f5a', '#1d3fae', '#c62828', '#1f9d57', '#e65100', '#ffffff'];
function openTextEditor(o, isNew, isReplace) {
  hideSelMenu();
  if (!isNew) snapshot();
  const before = JSON.stringify(o);
  sheet({
    title: isReplace ? 'Text ändern' : o.bg ? 'Notiz' : 'Text',
    html: `
      <textarea class="field" data-t placeholder="Text eingeben …">${esc(o.text)}</textarea>
      ${beamButton()}
      <div class="txt-tools" style="margin-top:12px">
        <div class="stepper"><button data-s="-1">${icon('minus')}</button><span data-sz>${fmtSz(o.size)}</span><button data-s="1">${icon('plus')}</button></div>
        <button class="toggle ${o.bold ? 'on' : ''}" data-b>${icon('bold')}</button>
        <button class="toggle ${o.italic ? 'on' : ''}" data-it style="font:italic 600 19px Georgia,serif">I</button>
        <div class="seg txt-fonts">${[['sans', 'Arial'], ['serif', 'Times'], ['mono', 'Courier']].map(([k, n]) => `<button class="${(o.font || 'sans') === k ? 'on' : ''}" data-f="${k}" style="font-family:${FONT_CSS[k].replace(/"/g, '&quot;')}">${n}</button>`).join('')}</div>
        <div class="colors" style="flex:1 0 100%;justify-content:flex-end;flex-wrap:nowrap;gap:7px">${TEXT_COLORS.slice(0, 5).map(c => `<button class="color ${c === o.color ? 'on' : ''}" data-c="${c}" style="background:${c};width:28px;height:28px;flex:none"></button>`).join('')}</div>
      </div>
      ${o.cover || o.bg ? '' : `<div class="btn-row" style="margin-top:12px"><button class="btn" data-din style="flex:1">${icon('mail')} DIN-Lang-Fenster</button><button class="toggle ${settings.get('dinGuide') !== false ? 'on' : ''}" data-dg style="width:auto;padding:0 14px;font:600 13px var(--font, inherit)">Hilfslinie</button></div>`}
      <div class="btn-row"><button class="btn danger" data-del style="flex:0 0 auto;width:56px">${icon('trash')}</button><button class="btn primary" data-ok>${icon('check')} Fertig</button></div>`,
    onMount(el, api) {
      const ta = el.querySelector('[data-t]');
      el.querySelector('[data-din]')?.addEventListener('click', () => dinAlign(o, false));
      el.querySelector('[data-dg]')?.addEventListener('click', e => { const on = settings.get('dinGuide') === false; settings.set('dinGuide', on); e.currentTarget.classList.toggle('on', on); haptic(); if (on) showDinFrame(o.page, 6000); else E.pages[o.page]?.guides?.win.classList.remove('on'); });
      const upd = () => { measure(o); renderLayer(o.page); ta.style.fontFamily = FONT_CSS[o.font] || ''; ta.style.fontStyle = o.italic ? 'italic' : ''; ta.style.fontWeight = o.bold ? '700' : ''; };
      setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 380);
      ta.oninput = () => { o.text = ta.value; upd(); };
      el.querySelectorAll('[data-s]').forEach(b => b.onclick = () => {
        o.size = Math.max(4, Math.min(120, Math.round((o.size + (+b.dataset.s) * (o.size < 14 ? 0.5 : 1)) * 2) / 2));
        el.querySelector('[data-sz]').textContent = fmtSz(o.size); upd();
      });
      el.querySelector('[data-b]').onclick = e => { o.bold = !o.bold; e.currentTarget.classList.toggle('on', o.bold); upd(); };
      el.querySelector('[data-it]').onclick = e => { o.italic = !o.italic; e.currentTarget.classList.toggle('on', o.italic); upd(); };
      el.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { el.querySelectorAll('[data-f]').forEach(x => x.classList.remove('on')); b.classList.add('on'); o.font = b.dataset.f; upd(); });
      ta.style.fontFamily = FONT_CSS[o.font] || ''; ta.style.fontStyle = o.italic ? 'italic' : ''; ta.style.fontWeight = o.bold ? '700' : '';
      el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { el.querySelectorAll('[data-c]').forEach(x => x.classList.remove('on')); b.classList.add('on'); o.color = b.dataset.c; upd(); });
      el.querySelector('[data-beam]')?.addEventListener('click', () => { haptic(); openBeamer({ target: ta }); });
      el.querySelector('[data-del]').onclick = () => { o._del = true; api.close(); };
      el.querySelector('[data-ok]').onclick = () => api.close();
    },
    onClose() {
      closeBeamer();
      const empty = !String(o.text).trim() && !o.cover;
      if (o._del || empty) {
        E.objects = E.objects.filter(x => x !== o); E.sel = null; hideSelMenu();
        if (isNew) E.undo.pop();
      } else if (!isNew && JSON.stringify(o) === before) {
        E.undo.pop();
      } else if (!o.cover && !o.bg) {
        settings.set('textSize', o.size); settings.set('textColor', o.color);
      }
      changed([o.page]);
      if (E.objects.includes(o)) placeSelMenu();
      document.activeElement?.blur?.();
    },
  });
}
const fmtSz = s => String(s).replace('.', ',') + ' pt';

// ======================= Optionen / Farben =======================
const PEN_COLORS = ['#111318', '#1d3fae', '#c62828', '#1f9d57', '#e65100', '#6a3fd1'];
const HL_COLORS = ['#ffd60a', '#7ee081', '#6ec6ff', '#ff8fb1', '#ffab5e'];
function optionsSheet() {
  const t = E.tool;
  if (t === 'eraser') return eraserSheet();
  const cfg = {
    pen: { title: 'Stift', key: 'penColor', cols: PEN_COLORS, w: 'penWidth', min: 0.5, max: 8, step: 0.5, shapes: true },
    marker: { title: 'Marker', key: 'markerColor', cols: HL_COLORS, w: 'markerWidth', min: 4, max: 30, step: 1, shapes: true },
    highlight: { title: 'Markieren', key: 'hlColor', cols: HL_COLORS },
    underline: { title: 'Unterstreichen', key: 'lineColor', cols: PEN_COLORS },
    strike: { title: 'Durchstreichen', key: 'lineColor', cols: PEN_COLORS },
    text: { title: 'Text', key: 'textColor', cols: TEXT_COLORS.slice(0, 5), size: true },
    note: { title: 'Text', key: 'textColor', cols: TEXT_COLORS.slice(0, 5), size: true },
    whiteout: { title: 'Abdecken', info: 'Die Farbe des Abdeckfelds wird automatisch vom Hintergrund übernommen (z. B. weiß oder grau). Danach kannst du mit „Text“ neuen Inhalt darüber schreiben.' },
  }[t];
  if (!cfg) return;
  sheet({
    title: cfg.title,
    html: cfg.info ? `<p style="color:var(--text2);line-height:1.5;margin:0 2px 6px">${cfg.info}</p>` : `
      <div class="lbl" style="margin-top:0">Farbe</div>
      <div class="colors">${cfg.cols.map(c => `<button class="color ${c === settings.get(cfg.key) ? 'on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}</div>
      ${cfg.w ? `<div class="lbl">Stärke <span data-wv>${settings.get(cfg.w)}</span></div><input type="range" class="range" min="${cfg.min}" max="${cfg.max}" step="${cfg.step}" value="${settings.get(cfg.w)}" data-w>` : ''}
      ${cfg.shapes ? `<div class="row" style="padding:14px 2px 2px;border:0"><span class="row-main"><span class="row-title">Smart Shapes</span><span class="row-sub" style="display:block">Form zeichnen und am Ende kurz halten → Linie, Pfeil, Rechteck, Dreieck oder Kreis rasten sauber ein</span></span>
        <div class="seg" data-shapes><button data-v="1" class="${settings.get('smartShapes') !== false ? 'on' : ''}">An</button><button data-v="0" class="${settings.get('smartShapes') === false ? 'on' : ''}">Aus</button></div></div>` : ''}
      ${cfg.shapes ? `<div class="row" style="padding:14px 2px 2px;border:0"><span class="row-main"><span class="row-title">Handschrift-Glätter</span><span class="row-sub" style="display:block">Wackelige Fingerlinien werden in Echtzeit weich und gestochen scharf</span></span>
        <div class="seg" data-smooth><button data-v="1" class="${settings.get('inkSmooth') !== false ? 'on' : ''}">An</button><button data-v="0" class="${settings.get('inkSmooth') === false ? 'on' : ''}">Aus</button></div></div>` : ''}
      ${cfg.size ? `<div class="lbl">Schriftgröße <span data-wv>${settings.get('textSize')}</span> pt</div><input type="range" class="range" min="6" max="36" step="0.5" value="${settings.get('textSize')}" data-sz>` : ''}`,
    onMount(el) {
      el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { el.querySelectorAll('[data-c]').forEach(x => x.classList.remove('on')); b.classList.add('on'); settings.set(cfg.key, b.dataset.c); });
      const w = el.querySelector('[data-w]'); if (w) w.oninput = () => { settings.set(cfg.w, +w.value); el.querySelector('[data-wv]').textContent = w.value; };
      el.querySelectorAll('[data-shapes] button').forEach(b => b.onclick = () => { el.querySelectorAll('[data-shapes] button').forEach(x => x.classList.toggle('on', x === b)); settings.set('smartShapes', b.dataset.v === '1'); haptic(); });
      el.querySelectorAll('[data-smooth] button').forEach(b => b.onclick = () => { el.querySelectorAll('[data-smooth] button').forEach(x => x.classList.toggle('on', x === b)); settings.set('inkSmooth', b.dataset.v === '1'); haptic(); });
      const sz = el.querySelector('[data-sz]'); if (sz) sz.oninput = () => { settings.set('textSize', +sz.value); el.querySelector('[data-wv]').textContent = sz.value; };
    },
  });
}
function eraserSheet() {
  const INFO = {
    precise: 'Radiert nur die Stellen weg, die du berührst – Striche, Marker und Unterschriften werden sauber getrennt.',
    object: 'Löscht ganze Striche, Marker-Linien und Unterschriften mit einer Berührung.',
  };
  const mode = () => settings.get('eraserMode') === 'object' ? 'object' : 'precise';
  const size = () => ERASER_SIZES[settings.get('eraserSize')] ? settings.get('eraserSize') : 'm';
  sheet({
    title: 'Radierer',
    html: `<div class="lbl" style="margin-top:0">Art</div>
      <div class="seg er-mode" data-mode><button data-v="precise">Präzisions-Radierer</button><button data-v="object">Objekt-Radierer</button></div>
      <p class="er-info" data-info></p>
      <div class="lbl">Größe</div>
      <div class="er-sizes" data-size>${Object.keys(ERASER_SIZES).map(k => `<button data-v="${k}"><i style="width:${ERASER_SIZES[k] * 2}px;height:${ERASER_SIZES[k] * 2}px"></i><span>${ERASER_NAMES[k]}</span></button>`).join('')}</div>`,
    onMount(el) {
      const sync = () => {
        el.querySelectorAll('[data-mode] button').forEach(b => b.classList.toggle('on', b.dataset.v === mode()));
        el.querySelectorAll('[data-size] button').forEach(b => b.classList.toggle('on', b.dataset.v === size()));
        el.querySelector('[data-info]').textContent = INFO[mode()];
      };
      el.querySelectorAll('[data-mode] button').forEach(b => b.onclick = () => { settings.set('eraserMode', b.dataset.v); haptic(); sync(); });
      el.querySelectorAll('[data-size] button').forEach(b => b.onclick = () => { settings.set('eraserSize', b.dataset.v); haptic(); sync(); });
      sync();
    },
  });
}
function colorSheet(o) {
  const cols = o.type === 'highlight' ? HL_COLORS : o.type === 'whiteout' ? ['#ffffff', '#f2f2f2', '#e6e6e6', '#000000'] : PEN_COLORS;
  snapshot();
  sheet({
    title: 'Farbe',
    html: `<div class="colors">${cols.map(c => `<button class="color ${c === o.color ? 'on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}</div>`,
    onMount(el) { el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { el.querySelectorAll('[data-c]').forEach(x => x.classList.remove('on')); b.classList.add('on'); o.color = b.dataset.c; renderLayer(o.page); }); },
    onClose: () => changed([o.page]),
  });
}

// ======================= Aktionen (Bild, Unterschrift, Stempel) =======================
async function runAction(id) {
  if (id === 'mscale') return scaleSheet();
  if (id === 'mlist') return measureList();
  if (id === 'image') {
    const [f] = await pickFiles('file-img'); if (!f) return;
    busy(true, 'Bild wird eingefügt …');
    try { const im = await normalizeImage(f, 1800); addCentered({ src: im.url, w: im.w * 0.3, h: im.h * 0.3 }); }
    catch { toast('Bild konnte nicht geladen werden', true); } finally { busy(false); }
  }
  if (id === 'slots') recipientSlotsSheet(addSlot);
  if (id === 'signature') signatureSheet(async a => {
    const W = 140;
    await replaySignature(a, W);
    addCentered({ src: a.src, w: W, h: W * a.h / a.w, kindTag: 'sig' });
  });
  if (id === 'stamp') stampSheet(a => { const st = freshStamp(a); const W = a.qr ? 100 : a.image ? 130 : st.w * 0.55; addCentered({ src: st.src, w: W, h: W * st.h / st.w, opacity: a.image || a.qr ? 1 : 0.95 }, 'stamp'); });
}

// ======================= Messen & Maßstab =======================
// Maßstab je Dokument (E.doc.mscale = { all, pages: { i: sc } }); jedes Messobjekt merkt sich seinen
// Maßstab (o.sc), damit Anzeige und Einbrennen ohne Dokument-Kontext rechnen können.
let loupe = null;
const M_KIND = { mline: 'line', mpath: 'path', marea: 'area' };
const M_LABEL = { line: 'Strecke', path: 'Polygonzug', area: 'Fläche', cal: 'Kalibrieren' };
function scaleFor(i) { const m = E.doc?.mscale; return m?.pages?.[i] || m?.all || DEFAULT_SCALE; }
const mSnapOn = () => settings.get('mSnap') ?? true;
const neighbor = (o, k) => o.kind === 'area' ? o.pts[(k + o.pts.length - 1) % o.pts.length] : o.pts[k ? k - 1 : 1];
const toScreen = (i, p) => new DOMPoint(p[0], p[1]).matrixTransform(E.pages[i].svg.getScreenCTM());

function drawMeasure(o, g, draft = false) {
  const gm = geom(o.kind === 'cal' ? { ...o, kind: 'line' } : o); if (!gm.lines.length && !gm.dots.length) return;
  const C = MEASURE_COLOR;
  if (gm.fill) el('path', { d: fillPath(gm), fill: C, 'fill-opacity': 0.18, stroke: 'none' }, g);
  if (!draft) el('path', { d: linesPath(gm), fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(gm.lw, 14 / scale()) }, g);
  el('path', { d: linesPath(gm), fill: 'none', stroke: C, 'stroke-width': gm.lw, 'stroke-linecap': 'round', 'stroke-dasharray': draft ? `${gm.lw * 4} ${gm.lw * 3}` : null }, g);
  if (gm.dots.length) el('path', { d: dotsPath(gm, gm.lw * 1.6), fill: '#fff', stroke: C, 'stroke-width': gm.lw * 0.8 }, g);
  for (const l of gm.labels) {
    if (o.kind === 'cal' && !l.main) continue;
    const text = o.kind === 'cal' ? 'Referenz' : l.text, lb = { ...l, text };
    el('path', { d: labelBox(lb).d, fill: '#fff', 'fill-opacity': 0.94, stroke: C, 'stroke-width': gm.lw * 0.7, 'data-mlabel': 1 }, g);
    const t = el('text', { x: l.x, y: l.y, 'font-size': l.size, 'font-weight': 700, 'font-family': 'Helvetica, Arial, sans-serif', fill: '#b42a20', 'text-anchor': 'middle', 'dominant-baseline': 'central', transform: l.ang ? `rotate(${l.ang.toFixed(2)} ${l.x.toFixed(2)} ${l.y.toFixed(2)})` : null, 'data-mlabel': 1, style: 'pointer-events:auto' }, g);
    t.textContent = text;
  }
}
// Entwurf (laufende Messung) – nur die eigene Gruppe neu zeichnen (60 FPS beim Ziehen)
function drawDraft() {
  const md = E.md; mBar();
  if (!md?.g) return;
  md.g.textContent = '';
  const pts = md.cur ? [...md.pts, md.cur] : md.pts.slice();
  const info = E.infos[md.page];
  const kind = md.kind === 'cal' ? 'line' : md.kind;
  if (pts.length >= 2) drawMeasure({ kind: kind === 'area' && pts.length < 3 ? 'path' : kind, pts, fs: labelSize(info.w, info.h), sc: scaleFor(md.page), ...(md.kind === 'cal' ? { kind: 'cal' } : {}) }, md.g, true);
  const r = 5 / scale();
  md.pts.forEach((p, k) => el('circle', { class: 'm-pt' + (k === 0 && md.kind === 'area' && md.pts.length >= 3 ? ' first' : ''), cx: p[0], cy: p[1], r: k === 0 && md.kind === 'area' && md.pts.length >= 3 ? r * 1.7 : r }, md.g));
  if (md.cur) el('circle', { class: 'm-pt cur', cx: md.cur[0], cy: md.cur[1], r }, md.g);
}

function mLoupe(e, i, p, from, snapped = false) {
  loupe ??= createLoupe();
  const pg = E.pages[i]; if (!pg) return;
  const s = toScreen(i, p), f = from ? toScreen(i, from) : null;
  loupe.show(s.x, s.y, pg.canvas, pg.canvas.getBoundingClientRect(), { from: f ? [f.x, f.y] : null, snapped });
}
function mAnchor(g) {
  if (E.md.pts.length) return E.md.pts[E.md.pts.length - 1];
  return g?.dragLine ? [g.sx, g.sy] : null;
}
function mDown(e, i, x, y, begin) {
  const lab = e.target.closest?.('[data-mlabel]');
  if (lab && !E.md?.pts?.length) {                  // Antippen eines Maß-Labels wählt die Messung aus
    const id = lab.closest('.obj')?.dataset.id;
    if (id) return begin({ type: 'tap', fn: () => { select(id); placeSelMenu(); } });
  }
  if (E.sel) { E.sel = null; hideSelMenu(); renderLayer(i); }
  const cal = E.md?.kind === 'cal';
  if (!E.md || E.md.page !== i) {
    if (E.md && E.md.page != null && E.md.page !== i) { const old = E.md.page; E.md.pts = []; E.md.g = null; renderLayer(old); }
    E.md = { kind: cal ? 'cal' : M_KIND[E.tool], page: i, pts: [], cur: null };
    renderLayer(i);
  }
  e.preventDefault();
  begin({ type: 'mdraw', cx: e.clientX, cy: e.clientY });
  const g0 = G;
  E.md.cur = snapAngle(mAnchor(g0), [x, y], mSnapOn()).p; drawDraft();
  g0.timer = setTimeout(() => { if (G === g0) mLoupe(e, i, E.md.cur, mAnchor(g0)); }, 150);
}
function mMove(e, x, y) {
  const g = G;
  if (!g.dragLine && !E.md.pts.length && (E.md.kind === 'line' || E.md.kind === 'cal') && Math.hypot(e.clientX - g.cx, e.clientY - g.cy) > 10) g.dragLine = true;
  const a = mAnchor(g), sn = snapAngle(a, [x, y], mSnapOn());
  if (sn.snapped !== false && sn.snapped !== g.lastSnap) haptic();
  g.lastSnap = sn.snapped;
  E.md.cur = sn.p; drawDraft();
  clearTimeout(g.timer);
  mLoupe(e, g.page, sn.p, a, sn.snapped);
}
const nearPx = (i, a, b) => { const p = toScreen(i, a), q = toScreen(i, b); return Math.hypot(p.x - q.x, p.y - q.y) < 22; };
function mUp(g) {
  clearTimeout(g.timer); loupe?.hide();
  const md = E.md; if (!md) return;
  const p = md.cur || [g.sx, g.sy]; md.cur = null;
  if (md.kind === 'line' || md.kind === 'cal') {
    if (!md.pts.length && g.dragLine) return mFinish([[g.sx, g.sy], p]);
    if (!md.pts.length) { md.pts.push(p); haptic(); return drawDraft(); }
    return mFinish([md.pts[0], p]);
  }
  if (md.kind === 'area' && md.pts.length >= 3 && nearPx(md.page, p, md.pts[0])) return mFinish(md.pts);
  if (md.kind === 'path' && md.pts.length >= 2 && nearPx(md.page, p, md.pts[md.pts.length - 1])) return mFinish(md.pts);
  md.pts.push(p); haptic(); drawDraft();
}
function mFinish(pts) {
  const md = E.md, i = md.page;
  if (mLen(pts) * scale() < 6) { haptic(); toast('Zu kurz – bitte etwas länger ziehen'); md.pts = []; return drawDraft(); }
  E.md = null; mBar();
  if (md.kind === 'cal') { renderLayer(i); return calPrompt(pts, i); }
  const info = E.infos[i];
  snapshot();
  const o = { id: uid(), type: 'measure', kind: md.kind, page: i, pts: pts.map(p => [+p[0].toFixed(2), +p[1].toFixed(2)]), fs: +labelSize(info.w, info.h).toFixed(2), sc: { ...scaleFor(i) } };
  E.objects.push(o); E.dirtyThumb = true; changed([i]); haptic();
}
function mCancel() { const i = E.md?.page; E.md = null; mBar(); loupe?.hide(); if (i != null && E.pages[i]) renderLayer(i); }

// Schwebende Leiste während einer Messung: Wert, letzter Punkt zurück, Abbrechen, Fertig
function mBar() {
  const bar = $('m-bar'); if (!bar) return;
  const md = E.md, on = !!md && (md.pts.length > 0 || md.kind === 'cal');
  bar.classList.toggle('show', on);
  if (!on) return;
  const sc = md.page != null ? scaleFor(md.page) : DEFAULT_SCALE, pts = md.cur ? [...md.pts, md.cur] : md.pts;
  let txt = md.kind === 'cal' ? (pts.length ? 'Endpunkt der Referenz setzen' : 'Linie entlang einer bekannten Strecke ziehen') : '';
  if (md.kind === 'line' && pts.length) txt = pts.length > 1 ? fmtLen(mLen(pts), sc) : 'Zweiten Punkt setzen';
  if (md.kind === 'path') txt = `${md.pts.length} ${md.pts.length === 1 ? 'Punkt' : 'Punkte'} · ${fmtLen(mLen(pts), sc)}`;
  if (md.kind === 'area') txt = pts.length >= 3 ? `${fmtArea(polyArea(pts), sc)} · ${md.pts.length} Punkte` : `${md.pts.length} ${md.pts.length === 1 ? 'Punkt' : 'Punkte'} · mind. 3`;
  bar.querySelector('[data-mt]').textContent = `${M_LABEL[md.kind]} · ${txt}`;
  bar.querySelector('[data-mback]').disabled = !md.pts.length;
  const ok = bar.querySelector('[data-mok]');
  ok.hidden = !(md.kind === 'path' || md.kind === 'area');
  ok.disabled = md.kind === 'path' ? md.pts.length < 2 : md.pts.length < 3;
}

function setScale(sc, scope, page) {
  snapshot();
  const m = E.doc.mscale ??= { pages: {} };
  m.pages ??= {};
  if (scope === 'page') m.pages[page] = sc; else { m.all = sc; m.pages = {}; }
  for (const o of E.objects) if (o.type === 'measure' && (scope !== 'page' || o.page === page)) o.sc = { ...sc };
  saveNow(); changed(); renderToolbar(); haptic();
}
function scaleSheet() {
  const i = currentPage(), cur = scaleFor(i), info = E.infos[i], n = E.pages.length;
  const st = { ratio: cur.ratio, unit: cur.unit, scope: E.doc.mscale?.pages?.[i] ? 'page' : 'all', snap: mSnapOn() };
  const mm = v => (v * 25.4 / 72).toLocaleString('de-DE', { maximumFractionDigits: 0 });
  sheet({
    title: 'Maßstab',
    html: `<div class="ms-now"><span class="row-ic c-orange">${icon('ruler')}</span><div><b>Aktuell ${scaleName(cur)}${cur.cal ? ' (kalibriert)' : ''}</b><span>Seite ${i + 1}: ${mm(info.w)} × ${mm(info.h)} mm</span></div></div>
      <div class="lbl">Plan-Maßstab</div>
      <div class="ms-grid">${PRESETS.map(r => `<button data-r="${r}">1:${r}</button>`).join('')}${cur.cal ? `<button data-r="" class="cal">${scaleName(cur)}</button>` : ''}</div>
      <div class="lbl">Einheit</div>
      <div class="seg ms-seg" data-unit>${Object.keys(UNITS).map(u => `<button data-v="${u}">${u}</button>`).join('')}</div>
      ${n > 1 ? `<div class="lbl">Gilt für</div><div class="seg ms-seg" data-scope><button data-v="all">Alle Seiten</button><button data-v="page">Nur Seite ${i + 1}</button></div>` : ''}
      <div class="lk-row" style="margin-top:12px"><span>Winkel einrasten<small>0° · 45° · 90° beim Ziehen</small></span><div class="seg" data-snap><button data-v="1">An</button><button data-v="0">Aus</button></div></div>
      <p class="ms-note">1:N wird exakt aus der echten Seitengröße berechnet (72 pt = 25,4 mm). Für Pläne ohne bekannten Maßstab: Kalibrieren und eine bekannte Strecke nachziehen.</p>
      <div class="btn-row"><button class="btn" data-cal>${icon('ruler')} Kalibrieren</button><button class="btn primary" data-ok>${icon('check')} Übernehmen</button></div>`,
    onMount(el2, api) {
      const paint = () => {
        el2.querySelectorAll('[data-r]').forEach(b => b.classList.toggle('on', b.dataset.r ? +b.dataset.r === st.ratio : !st.ratio));
        el2.querySelectorAll('[data-unit] button').forEach(b => b.classList.toggle('on', b.dataset.v === st.unit));
        el2.querySelectorAll('[data-scope] button').forEach(b => b.classList.toggle('on', b.dataset.v === st.scope));
        el2.querySelectorAll('[data-snap] button').forEach(b => b.classList.toggle('on', (b.dataset.v === '1') === st.snap));
      };
      el2.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { st.ratio = b.dataset.r ? +b.dataset.r : null; if (st.ratio >= 100 && st.unit === 'mm') st.unit = 'm'; haptic(); paint(); });
      el2.querySelectorAll('[data-unit] button').forEach(b => b.onclick = () => { st.unit = b.dataset.v; haptic(); paint(); });
      el2.querySelectorAll('[data-scope] button').forEach(b => b.onclick = () => { st.scope = b.dataset.v; haptic(); paint(); });
      el2.querySelectorAll('[data-snap] button').forEach(b => b.onclick = () => { st.snap = b.dataset.v === '1'; settings.set('mSnap', st.snap); haptic(); paint(); });
      el2.querySelector('[data-ok]').onclick = () => {
        api.close();
        const sc = st.ratio ? ratioScale(st.ratio, st.unit) : { ...cur, unit: st.unit };
        setScale(sc, st.scope, i); toast(`Maßstab ${scaleName(sc)} · ${st.unit}`);
      };
      el2.querySelector('[data-cal]').onclick = () => {
        api.close();
        if (E.mode !== 'measure') setMode('measure');
        if (E.md) mCancel();
        E.calScope = st.scope; E.calUnit = st.unit;
        if (kind() !== 'measure') { E.tool = 'mline'; renderToolbar(); }
        E.md = { kind: 'cal', page: null, pts: [], cur: null }; mBar();
        hint('Ziehe eine Linie entlang einer bekannten Strecke');
      };
      paint();
    },
  });
}
function calPrompt(pts, i) {
  const len = mLen(pts);
  let unit = E.calUnit || 'cm', scope = E.calScope || 'all';
  sheet({
    title: 'Referenzstrecke',
    html: `<p class="ms-note" style="margin-top:0">Wie lang ist die gezogene Strecke in Wirklichkeit?</p>
      <div class="ms-cal"><input class="field" data-v inputmode="decimal" placeholder="z. B. 5,40" autocomplete="off"><div class="seg ms-seg" data-unit>${Object.keys(UNITS).map(u => `<button data-v="${u}">${u}</button>`).join('')}</div></div>
      ${E.pages.length > 1 ? `<div class="seg ms-seg" data-scope style="margin-top:10px"><button data-v="all">Alle Seiten</button><button data-v="page">Nur Seite ${i + 1}</button></div>` : ''}
      <div class="btn-row"><button class="btn" data-c>Abbrechen</button><button class="btn primary" data-ok>${icon('check')} Kalibrieren</button></div>`,
    onMount(el2, api) {
      const inp = el2.querySelector('[data-v]');
      const paint = () => {
        el2.querySelectorAll('[data-unit] button').forEach(b => b.classList.toggle('on', b.dataset.v === unit));
        el2.querySelectorAll('[data-scope] button').forEach(b => b.classList.toggle('on', b.dataset.v === scope));
      };
      el2.querySelectorAll('[data-unit] button').forEach(b => b.onclick = () => { unit = b.dataset.v; haptic(); paint(); });
      el2.querySelectorAll('[data-scope] button').forEach(b => b.onclick = () => { scope = b.dataset.v; haptic(); paint(); });
      const ok = () => {
        const v = parseFloat(String(inp.value).replace(/\s/g, '').replace(',', '.'));
        if (!(v > 0)) { inp.focus(); return toast('Bitte eine Länge eingeben', true); }
        api.close();
        const sc = calScale(len, v, unit);
        setScale(sc, scope, i);
        toast(`Kalibriert · ${scaleName(sc)}`);
      };
      inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
      el2.querySelector('[data-ok]').onclick = ok;
      el2.querySelector('[data-c]').onclick = () => api.close();
      setTimeout(() => inp.focus(), 350);
      paint();
    },
  });
}
function measureList() {
  const ms = () => E.objects.filter(o => o.type === 'measure');
  sheet({
    title: 'Messungen',
    html: `<div class="menu ms-list" data-list></div>
      <div class="btn-row"><button class="btn danger" data-clear>${icon('trash')} Alle löschen</button><button class="btn primary" data-bake>${icon('check')} Maße ins PDF einbrennen</button></div>`,
    onMount(el2, api) {
      const render = () => {
        const l = ms();
        el2.querySelector('[data-list]').innerHTML = l.length ? l.map(o => `<div class="row" data-id="${o.id}"><span class="row-ic c-orange">${icon({ line: 'ruler', path: 'polyline', area: 'area' }[o.kind])}</span>
          <button class="row-main" data-go><span class="row-title">${valueOf(o)}</span><span class="row-sub">${M_LABEL[o.kind]} · Seite ${o.page + 1} · ${scaleName(o.sc)}${o.kind === 'area' ? ' · U ' + fmtLen(mLen(o.pts, true), o.sc) : ''}</span></button>
          <button class="ms-del" data-del aria-label="Löschen">${icon('trash')}</button></div>`).join('')
          : `<div class="empty" style="border:0;padding:24px">${icon('ruler')}<b>Noch keine Messungen</b>Wähle Strecke, Polygonzug oder Fläche und tippe in den Plan.</div>`;
        el2.querySelector('[data-clear]').disabled = el2.querySelector('[data-bake]').disabled = !l.length;
        el2.querySelectorAll('[data-id]').forEach(r => {
          const o = byId(r.dataset.id);
          r.querySelector('[data-go]').onclick = () => { api.close(); leap(o.page, () => jumpTo(o.page)); setTimeout(() => { select(o.id); placeSelMenu(); }, 480); };
          r.querySelector('[data-del]').onclick = () => { snapshot(); E.objects = E.objects.filter(x => x !== o); if (E.sel === o.id) { E.sel = null; hideSelMenu(); } E.dirtyThumb = true; changed([o.page]); haptic(); render(); };
        });
      };
      el2.querySelector('[data-clear]').onclick = async () => {
        if (!(await confirmDlg('Alle Messungen löschen?', 'Alle Maßlinien und Flächen werden entfernt. Rückgängig ist möglich.', 'Alle löschen'))) return;
        snapshot(); const pg = [...new Set(ms().map(o => o.page))];
        E.objects = E.objects.filter(o => o.type !== 'measure'); E.sel = null; hideSelMenu(); E.dirtyThumb = true; changed(pg); render(); toast('Messungen gelöscht');
      };
      el2.querySelector('[data-bake]').onclick = () => { api.close(); bakeMeasures(); };
      render();
    },
  });
}
// Nur die Messungen fest ins PDF schreiben (Vektoren) – mit Undo (ganzes PDF wird gemerkt)
async function bakeMeasures() {
  const ms = E.objects.filter(o => o.type === 'measure');
  if (!ms.length) return toast('Keine Messungen');
  busy(true, 'Maße werden eingebrannt …');
  try {
    await saveNow();
    const pos = here();
    const out = await flatten(E.bytes, ms, E.infos);
    const before = { bytes: E.bytes, objects: JSON.stringify(E.objects) };
    E.bytes = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    E.objects = E.objects.filter(o => o.type !== 'measure'); E.sel = null; hideSelMenu();
    await commitBytes('Maße eingebrannt');
    E.doc.size = E.bytes.byteLength; await saveNow();
    const u = E.undo;
    await loadDocument(); setMode(E.mode, true);
    E.undo = u; E.undo.push(before); E.redo = []; updUndoBtns();
    restorePos(pos); await updateThumb(); E.dirtyThumb = false; haptic();
    toast(`${ms.length} ${ms.length === 1 ? 'Maß' : 'Maße'} eingebrannt · rückgängig mit ↶`);
  } catch (e) { console.error(e); toast('Einbrennen fehlgeschlagen', true); }
  finally { busy(false); }
}

// ======================= Mehr-Menü / Export =======================
async function exportBytes() {
  await saveNow();
  const objs = E.objects.filter(o => o.type !== 'voice');       // Sprachnotizen sind kein PDF-Inhalt
  if (!objs.length) return new Uint8Array(E.bytes);
  return flatten(E.bytes, objs, E.infos);
}
const pdfName = () => /\.pdf$/i.test(E.doc.name) ? E.doc.name : E.doc.name + '.pdf';

export async function shareBytes(bytes, name, type = 'application/pdf') {
  const file = new File([bytes], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  downloadBytes(bytes, name, type);
}
export function downloadBytes(bytes, name, type = 'application/pdf') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function bake(msg = 'Änderungen werden eingebrannt …') {
  const keep = o => o.type === 'voice' || o.type === 'slot';       // bleiben als Objekte (Pins / ausfüllbare Felder)
  const pins = E.objects.filter(keep), objs = E.objects.filter(o => !keep(o));
  if (!objs.length) return;
  busy(true, msg);
  try {
    const out = await flatten(E.bytes, objs, E.infos);
    E.bytes = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    E.objects = pins; E.undo = []; E.redo = []; E.sel = null; hideSelMenu();
    await commitBytes('Fertiggestellt');
    E.doc.size = E.bytes.byteLength; await saveNow();
    await loadDocument(); setMode(E.mode, true); await updateThumb(); E.dirtyThumb = false;
  } finally { busy(false); }
}

// ======================= Zeitreise (Versionsverlauf) =======================
function timeTravel() {
  E.sel = null; hideSelMenu(); clearTsel(true);
  import('./timetravel.js').then(m => m.openTimeTravel({
    doc: () => E.doc,
    current: currentPage,
    pageEl: i => E.pages[i]?.el,
    host: () => $('editor'),
    scrollEl: () => $('ed-scroll'),
    lowMem,
    // Aktuellen Stand sichern → er ist immer die neueste Version („Jetzt“)
    checkpoint: async () => { await saveNow(); E.hArmed = true; await verCheckpoint(); },
    restore: restoreVersion,
  })).catch(e => { console.error(e); toast('Funktion konnte nicht geladen werden', true); });
}
async function restoreVersion(v, bytes) {
  if (!E.open || !E.doc || v.doc !== E.doc.id) return;
  busy(true, 'Version wird wiederhergestellt …');
  try {
    await saveNow(); E.hArmed = true; await verCheckpoint();       // aktueller Stand bleibt im Verlauf
    const pos = here(), id = E.doc.id;
    E.bytes = bytes; E.objects = JSON.parse(v.objs || '[]');
    E.undo = []; E.redo = []; E.sel = null; hideSelMenu();
    await db.put('files', { id, data: E.bytes });
    E.doc.size = E.bytes.byteLength; await saveNow();
    await loadDocument(); setMode(E.mode, true); updUndoBtns();
    if (E.doc.pages !== E.infos.length) { E.doc.pages = E.infos.length; await saveNow(); }
    restorePos(pos);
    const objs = JSON.stringify(E.objects);
    await Ver.save(id, E.bytes, objs, 'Wiederhergestellt: ' + (v.label || 'Version'));
    E.hb = { bytes: E.bytes, objs }; E.hArmed = false;
    await updateThumb(); E.dirtyThumb = false;
    haptic(); toast('Version wiederhergestellt – der vorherige Stand bleibt im Verlauf');
  } catch (e) { console.error(e); toast('Wiederherstellen hat nicht geklappt', true); }
  finally { busy(false); }
}

// „•••“ oben rechts: schnelles Bogen-Menü nach unten links – das PDF bleibt sichtbar.
// „Alle Optionen …“ öffnet das vollständige Menü (moreSheet), damit keine Funktion verloren geht.
const QUICK_ARC = [
  { value: 'sign', label: 'Unterschreiben', icon: 'sign', tone: 'coral' },
  { value: 'date', label: 'Datum-Stempel', icon: 'calendar', tone: 'ink' },
  { value: 'vaultnote', label: 'Tresor-Vermerk', icon: 'lock', tone: 'coral' },
  { value: 'flipthrough', label: 'Daumenkino', icon: 'play', tone: 'ink' },
  { value: 'share', label: 'Teilen / Sichern', icon: 'share', tone: 'coral' },
];
async function quickArc(btn) {
  if (!btn) return moreSheet();
  const r = btn.getBoundingClientRect();
  const v = await arcMenu({ origin: { x: r.left + r.width / 2, y: r.top + r.height / 2 }, items: QUICK_ARC, dir: 'down-left', trigger: btn, chip: { value: 'all', label: 'Alle Optionen …' } });
  if (!v || !E.open) return;
  const fail = e => { console.error(e); toast('Funktion konnte nicht geladen werden', true); };
  if (v === 'all') return moreSheet();
  if (v === 'sign') { if (E.mode !== 'sign') setMode('sign'); return setTool('signature'); }
  if (v === 'date') { if (E.mode !== 'sign') setMode('sign'); if (E.tool !== 'date') setTool('date'); else showToolHint(); return; }
  if (v === 'vaultnote') return import('./vaultnote.js').then(m => m.openVaultSheet(viewerApi())).catch(fail);
  if (v === 'flipthrough') return import('./flipthrough.js').then(m => m.openFlipthrough(viewerApi())).catch(fail);
  if (v === 'share') return shareSheet().catch(e => { console.error(e); toast('Das hat nicht geklappt', true); });
}

function moreSheet() {
  sheet({
    title: E.doc.name,
    html: `
      <div class="menu-grid" style="margin-bottom:16px;grid-template-columns:repeat(5,1fr)">
        <button data-a="find"><span class="qt-ic c-red">${icon('search')}</span>Suchen</button>
        <button data-a="share"><span class="qt-ic c-blue">${icon('share')}</span>Teilen</button>
        <button data-a="download"><span class="qt-ic c-green">${icon('download')}</span>Sichern</button>
        <button data-a="pages"><span class="qt-ic c-violet">${icon('pages')}</span>Seiten</button>
        <button data-a="toc"><span class="qt-ic c-orange">${icon('toc')}</span>Inhalt</button>
      </div>
      <div class="menu" style="margin-bottom:12px">
        <button class="row" data-a="timetravel"><span class="row-ic c-orange">${icon('history')}</span><span class="row-main"><span class="row-title">Zeitreise / Verlauf</span><span class="row-sub">Filmstreifen mit allen Zwischenständen · ziehen zum Überblenden</span></span>${icon('chevronRight')}</button>
        <div class="row"><span class="row-ic c-teal">${icon('info')}</span><span class="row-main"><span class="row-title">Element-Details & Filter</span><span class="row-sub">Antippen zeigt Schrift, Bild-DPI, Link-Ziel · Ebenen ein-/ausblenden</span></span>
          <div class="seg" data-insp><button data-v="1" class="${insp?.on ? 'on' : ''}">An</button><button data-v="0" class="${insp?.on ? '' : 'on'}">Aus</button></div></div>
        <button class="row" data-a="measure"><span class="row-ic c-orange">${icon('ruler')}</span><span class="row-main"><span class="row-title">Messen & Maßstab</span><span class="row-sub">Strecken, Umfang & Flächen · Maßstab ${scaleName(scaleFor(currentPage()))}</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="smartoc"><span class="row-ic c-orange">${icon('wand')}</span><span class="row-main"><span class="row-title">Inhaltsverzeichnis erkennen</span><span class="row-sub">Überschriften finden · als PDF-Lesezeichen speichern</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="view"><span class="row-ic c-orange">${icon('pages')}</span><span class="row-main"><span class="row-title">Seitenansicht</span><span class="row-sub">${{ single: 'Einzelseite', flip: 'Buch-Umblättern (3D)' }[settings.get('viewMode')] || 'Endlos-Scrollen'} · umschalten</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="tts"><span class="row-ic c-orange">${icon('speaker')}</span><span class="row-main"><span class="row-title">Vorlesen</span><span class="row-sub">Seite laut lesen · Satz leuchtet mit · Tempo 0,8× / 1× / 1,25×</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="reader"><span class="row-ic c-teal">${icon('book')}</span><span class="row-main"><span class="row-title">Lesemodus</span><span class="row-sub">Fließtext fürs Handy · Schriftgröße & Farben</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="lens"><span class="row-ic c-orange">${icon('translate')}</span><span class="row-main"><span class="row-title">Magische Lupe (OCR & Übersetzen)</span><span class="row-sub">${lens ? 'Eingeschaltet · antippen zum Ausschalten' : 'Glas über die Seite ziehen – Text lesen & übersetzen'}</span></span><span class="row-end">${lens ? icon('check') : ''}</span></button>
        <button class="row" data-a="spotlight"><span class="row-ic c-orange">${icon('spotlight')}</span><span class="row-main"><span class="row-title">Kernaussagen-Spotlight</span><span class="row-sub">Wichtige Sätze leuchten, Füllsätze verschwimmen · offline</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="lightbox"><span class="row-ic c-amber">${icon('lightbox')}</span><span class="row-main"><span class="row-title">Leuchttisch</span><span class="row-sub">Seiten frei auslegen, vergleichen & neu sammeln</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="explode"><span class="row-ic c-violet">${icon('layers')}</span><span class="row-main"><span class="row-title">3D-Ebenen-Explosion</span><span class="row-sub">Seite in Hintergrund, Bilder, Text, Vektoren & Stempel zerlegen</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="booklet"><span class="row-ic c-orange">${icon('book')}</span><span class="row-main"><span class="row-title">Broschüren-Druck (Booklet)</span><span class="row-sub">Als gefaltetes Heft drucken · Seiten in Druck-Reihenfolge auf A4 quer</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="deskew"><span class="row-ic c-teal">${icon('rotate')}</span><span class="row-main"><span class="row-title">Begradigen (Deskew)</span><span class="row-sub">Schief gescannte Seiten automatisch gerade drehen</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="fold3d"><span class="row-ic c-orange">${icon('foldSheet')}</span><span class="row-main"><span class="row-title">3D-Falt-Simulator</span><span class="row-sub">Flyer & Klappkarten in 3D falten · S. 1 außen, S. 2 innen</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="arwall"><span class="row-ic c-teal">${icon('arWall')}</span><span class="row-main"><span class="row-title">An der Wand testen (AR-Vorschau)</span><span class="row-sub">Seite live im Kamerabild an die Wand hängen · A4–A1, Rahmen, Foto</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="vaultnote"><span class="row-ic c-orange">${icon('lock')}</span><span class="row-main"><span class="row-title">Tresor-Vermerk</span><span class="row-sub">Geheime Notiz mit PIN verschlüsselt im PDF verstecken</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="flipthrough"><span class="row-ic c-violet">${icon('play')}</span><span class="row-main"><span class="row-title">Daumenkino</span><span class="row-sub">Seiten schnell abspielen · Unterschiede zwischen Plänen erkennen</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="present"><span class="row-ic c-violet">${icon('present')}</span><span class="row-main"><span class="row-title">Präsentieren</span><span class="row-sub">Vollbild mit Laserpointer</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="protocol"><span class="row-ic c-orange">${icon('toc')}</span><span class="row-main"><span class="row-title">Zusammenfassungs-Seite erstellen</span><span class="row-sub">Markierungen, Notizen, Lesezeichen & Stempel als Protokoll</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="info"><span class="row-ic c-blue">${icon('gauge')}</span><span class="row-main"><span class="row-title">Dokument-Info & Qualitäts-Check</span><span class="row-sub">Format, Schriften, Bildauflösung, Formularfelder</span></span>${icon('chevronRight')}</button>
        <button class="row" data-a="fix"><span class="row-ic c-red">${icon('lock')}</span><span class="row-main"><span class="row-title">Als schreibgeschütztes PDF fixieren</span><span class="row-sub">Flatten: Felder, Stempel, Unterschriften fest einbrennen</span></span>${icon('chevronRight')}</button>
      </div>
      <div class="menu">
        <button class="row" data-a="bake"><span class="row-ic c-orange">${icon('check')}</span><span class="row-main"><span class="row-title">Fertigstellen</span><span class="row-sub">Änderungen fest ins PDF übernehmen</span></span></button>
        <button class="row" data-a="copy"><span class="row-ic c-teal">${icon('copy')}</span><span class="row-main"><span class="row-title">Als Kopie speichern</span></span></button>
        <button class="row" data-a="rename"><span class="row-ic c-gray">${icon('rename')}</span><span class="row-main"><span class="row-title">Umbenennen</span></span></button>
        <button class="row" data-a="delete"><span class="row-ic c-red">${icon('trash')}</span><span class="row-main"><span class="row-title" style="color:var(--danger)">Löschen</span></span></button>
      </div>`,
    onMount(el, api) {
      el.querySelectorAll('[data-insp] button').forEach(b => b.onclick = () => {
        el.querySelectorAll('[data-insp] button').forEach(x => x.classList.toggle('on', x === b));
        haptic(); const on = b.dataset.v === '1';
        if (on) { E.sel = null; hideSelMenu(); clearTsel(); }
        setTimeout(() => { api.close(); insp.setOn(on); }, 160);
      });
      el.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
        const a = b.dataset.a; api.close();
        if (a === 'toc') return tocSheet();
        if (a === 'timetravel') return timeTravel();
        if (a === 'smartoc') return smartOutline();
        if (a === 'find') return import('./docsearch.js').then(m => m.openDocSearch(viewerApi())).catch(e => { console.error(e); toast('Funktion konnte nicht geladen werden', true); });
        if (a === 'measure') { if (E.mode !== 'measure') setMode('measure'); else scaleSheet(); return; }
        if (a === 'view') return viewSheet();
        if (a === 'vaultnote') return import('./vaultnote.js').then(m => m.openVaultSheet(viewerApi())).catch(e => { console.error(e); toast('Funktion konnte nicht geladen werden', true); });
        if (a === 'flipthrough') return import('./flipthrough.js').then(m => m.openFlipthrough(viewerApi())).catch(e => { console.error(e); toast('Funktion konnte nicht geladen werden', true); });
        if (a === 'present') return present();
        if (a === 'explode') return explode();
        if (a === 'fold3d') return fold3d();
        if (a === 'booklet') return bookletHere();
        if (a === 'deskew') return deskewHere();
        if (a === 'arwall') return arWallHere();
        if (a === 'lens') return toggleLens();
        if (a === 'spotlight') return spotlight();
        if (a === 'lightbox') return lightboxHere();
        if (a === 'reader') return reader();
        if (a === 'tts') return import('./speaker.js').then(m => m.openSpeaker(viewerApi())).catch(e => { console.error(e); toast('Funktion konnte nicht geladen werden', true); });
        if (a === 'info') return docInfo();
        if (a === 'protocol') return protocolHere();
        if (a === 'fix') return fixSheet();
        try {
          if (a === 'share') return shareSheet();
          if (a === 'download') {
            busy(true, 'PDF wird erstellt …');
            const bytes = await exportBytes(); busy(false);
            downloadBytes(bytes, pdfName());
            saveCard({ kind: 'export', name: pdfName(), getBytes: async () => bytes });
          }
          if (a === 'bake') {
            if (!E.objects.length) return toast('Keine offenen Änderungen');
            if (await confirmDlg('Fertigstellen?', 'Alle Änderungen werden fest in das PDF geschrieben und sind danach nicht mehr einzeln verschiebbar.', 'Fertigstellen', false)) { await bake(); toast('Änderungen übernommen'); }
          }
          if (a === 'pages') {
            if (E.objects.length && !(await confirmDlg('Änderungen übernehmen?', 'Zum Verwalten der Seiten werden deine Änderungen zuerst fest ins PDF geschrieben.', 'Weiter', false))) return;
            await bake(); pageManager();
          }
          if (a === 'copy') {
            busy(true, 'Kopie wird erstellt …');
            const bytes = await exportBytes();
            const id = uid(); const name = E.doc.name.replace(/\.pdf$/i, '') + ' (Kopie).pdf';
            const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            await db.put('files', { id, data });
            await db.put('docs', { ...E.doc, id, name, objects: [], created: Date.now(), updated: Date.now(), size: data.byteLength });
            busy(false); toast('Kopie gespeichert');
          }
          if (a === 'rename') {
            const { renameSheet } = await import('./titles.js');
            const n = await renameSheet(E.doc.name.replace(/\.pdf$/i, ''), async () => ({ pdf: E.pdf }));
            if (n) { E.doc.name = n + '.pdf'; await saveNow(); tabSync(); tabs.render(); toast('Umbenannt'); }
          }
          if (a === 'delete') {
            if (await confirmDlg('PDF löschen?', `„${E.doc.name}“ kommt in den Papierkorb und kann 30 Tage lang wiederhergestellt werden.`, 'In den Papierkorb')) {
              await saveNow();
              const { moveToTrash } = await import('./trash.js');
              await moveToTrash(E.doc.id);
              const gone = E.doc.id, next = T.list.find(t => t.id !== gone);
              E.doc = null; E.dirtyThumb = false;           // nichts mehr zurückschreiben
              T.list = T.list.filter(t => t.id !== gone);
              if (next) await switchDoc(next.id); else closeEditor();
              toast('In den Papierkorb verschoben');
            }
          }
        } catch (err) { console.error(err); busy(false); toast('Das hat nicht geklappt', true); }
      });
    },
  });
}

// ======================= Teilen-Dialog (Kippkarte) =======================
async function shareSheet() {
  const { shareDialog, coverImage, coverRatio } = await import('./tiltcard.js');
  const pdf = E.pdf, n = E.pages.length;
  let bp = null; const bytes = () => (bp ??= exportBytes());
  shareDialog({
    name: pdfName(), sub: `${n} ${n === 1 ? 'Seite' : 'Seiten'}${E.objects.length ? ' · mit deinen Änderungen' : ''}`,
    ratio: await coverRatio(pdf), thumb: E.doc.thumb || '',
    // Mit Änderungen: Vorschau aus dem eingebrannten PDF, sonst direkt aus dem offenen
    cover: async () => {
      if (!E.objects.length) return coverImage(pdf, 220);
      const tmp = await loadPdf((await bytes()).slice());
      try { return await coverImage(tmp, 220); } finally { setTimeout(() => closePdf(tmp), 300); }
    },
    getBytes: bytes, share: shareBytes, download: downloadBytes,
    booklet: () => bookletHere(),
  });
}

// ======================= Seitenansicht (Einzelseite / Buch 3D) =======================
function viewSheet() {
  const cur = settings.get('viewMode') || 'scroll';
  const opts = [['scroll', 'Endlos-Scrollen', 'Alle Seiten untereinander – zum Bearbeiten', 'c-blue', 'pages'],
    ['single', 'Einzelseite', 'Seite für Seite wischen', 'c-teal', 'file'],
    ['flip', 'Buch-Umblättern (3D)', 'Seiten biegen sich beim Wischen wie in einem Buch', 'c-orange', 'book']];
  sheet({
    title: 'Seitenansicht',
    html: `<div class="menu">${opts.map(([k, t, sub, c, ic]) => `<button class="row ${k === cur ? 'sel' : ''}" data-v="${k}"><span class="row-ic ${c}">${icon(ic)}</span><span class="row-main"><span class="row-title">${t}</span><span class="row-sub">${sub}</span></span><span class="radio"></span></button>`).join('')}</div>
      <p style="color:var(--text3);font-size:12.5px;margin:12px 2px 0">Die Wahl gilt auch beim nächsten Öffnen einer PDF zum Ansehen.</p>`,
    onMount(el, api) {
      el.querySelectorAll('[data-v]').forEach(b => b.onclick = () => {
        haptic(); const v = b.dataset.v; settings.set('viewMode', v); api.close();
        if (v !== 'scroll') setTimeout(() => pageView(v), 200);
      });
    },
  });
}
async function pageView(mode, auto = false) {
  let pdf = E.pdf, temp = null;
  try {
    if (E.objects.length) { busy(true, 'Ansicht wird vorbereitet …'); temp = pdf = await loadPdf(await exportBytes()); busy(false); }
    const { flipView } = await import('./flipview.js');
    guardSet(E.doc.id, 'view');
    E.hidden = true;
    releasePages(false);        // Seiten liegen verdeckt unter der Vollbild-Ansicht → Speicher dafür freigeben
    const r = await flipView({ pdf, start: currentPage(), title: E.doc.name.replace(/\.pdf$/i, ''), mode, lowMem: lowMem(), onReady: () => setTimeout(guardClear, 4000) });
    E.hidden = false; guardClear();
    settings.set('viewMode', r.mode);
    if (!E.open) return;
    if (auto && r.mode !== 'scroll') return closeEditor();
    rerenderVisible();          // „Zurück“ aus der Ansicht → zur Dateiliste
    if (r.page !== currentPage()) { const p = E.pages[r.page]; if (p) $('ed-scroll').scrollTop = Math.max(0, p.el.offsetTop - 12); updPageChip(); rerenderVisible(); }
  } catch (e) { console.error(e); busy(false); toast('Ansicht konnte nicht geöffnet werden', true); }
  finally { E.hidden = false; if (E.open) rerenderVisible(); if (temp) setTimeout(() => closePdf(temp), 600); }
}

// ======================= Zusammenfassungs-Seite (Protokoll) =======================
async function protocolHere() {
  const c0 = toolCtxFn?.(); if (!c0 || !E.doc) return;
  try {
    await saveNow();
    const id = E.doc.id;
    const ctx = { ...c0,
      // Ersetzen im offenen Dokument: gespeicherte PDF neu laden (Seitenindizes verschieben sich)
      storeResult: async (d, bytes, suffix, asCopy) => {
        const rid = await c0.storeResult(d, bytes, suffix, asCopy);
        if (!asCopy && E.doc?.id === id) {
          await loadDoc(id); await loadDocument(); setMode(E.mode, true); await updateThumb(); E.dirtyThumb = false;
        }
        return rid;
      } };
    const { protocolSheet } = await import('./protocol.js');
    await protocolSheet({ ...E.doc, objects: E.objects }, ctx);
  } catch (e) { console.error(e); busy(false); toast('Funktion konnte nicht geladen werden', true); }
}

// ======================= Leuchttisch =======================
// src: aus „Seiten verwalten“ (aktuelle Reihenfolge/Drehung, ohne Speichern) – sonst das aktuelle PDF
async function lightboxHere(src, beforeOpen) {
  const c0 = toolCtxFn?.(); if (!c0 || !E.doc) return;
  // Neues PDF öffnen: vorher z. B. „Seiten verwalten“ schließen
  const ctx = { ...c0, openDoc: id => { beforeOpen?.(); setTimeout(() => c0.openDoc(id), beforeOpen ? 320 : 0); } };
  try {
    let source = src;
    if (!source) { await saveNow(); busy(true, 'Leuchttisch wird vorbereitet …'); source = { name: E.doc.name, bytes: await ctx.docBytes(E.doc) }; busy(false); }
    const { lightbox } = await import('./lightbox.js');
    E.hidden = true;
    await lightbox({ sources: [source], ctx });
  } catch (e) { console.error(e); busy(false); toast('Leuchttisch konnte nicht geöffnet werden', true); }
  finally { E.hidden = false; if (E.open) rerenderVisible(); }
}

// ======================= 3D-Ebenen-Explosion =======================
async function explode() {
  const i = currentPage(), info = E.infos[i]; if (!info || !E.pdf) return;
  E.sel = null; hideSelMenu(); clearTsel();
  const objs = E.objects.filter(o => o.page === i);
  try {
    const { explodeView } = await import('./explode.js');
    E.hidden = true;                                   // Editor zeichnet solange nichts nach
    await explodeView({
      pdf: E.pdf, pageNo: i + 1, info, name: E.doc.name.replace(/\.pdf$/i, ''), objectCount: objs.length,
      objectsSvg: () => {
        if (!objs.length) return null;
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('class', 'layer'); svg.setAttribute('viewBox', `0 0 ${info.w} ${info.h}`);
        objs.forEach(o => drawObj(o, svg));
        return svg;
      },
    });
  } catch (e) { console.error(e); toast('3D-Ansicht konnte nicht geöffnet werden', true); }
  finally { E.hidden = false; if (E.open) rerenderVisible(); }
}

// ======================= Magische Lupe (OCR & Übersetzen) =======================
let lens = null;
async function toggleLens(on = !lens) {
  if (!on) { lens?.close(); return; }
  if (lens || !E.pdf) return;
  E.sel = null; hideSelMenu(); clearTsel();
  try {
    const { magicLens } = await import('./magiclens.js');
    if (!E.open || lens) return;
    const me = lens = magicLens({
      host: $('editor'), scroller: $('ed-scroll'),
      pages: () => E.pages, infos: () => E.infos,
      loadText: i => loadText(i),
      pdfPage: i => E.pdf.getPage(i + 1),
      onClose: () => { if (lens === me) lens = null; },
    });
    haptic();
  } catch (e) { console.error(e); toast('Lupe konnte nicht geöffnet werden', true); }
}

// ======================= 3D-Falt-Simulator =======================
async function arWallHere() {
  if (!E.pdf || !E.doc) return;
  E.sel = null; hideSelMenu(); clearTsel();
  const pg = currentPage();
  let pdf = E.pdf, temp = null;
  try {
    if (E.objects.length) { busy(true, 'Vorschau wird vorbereitet …'); temp = pdf = await loadPdf(await exportBytes()); busy(false); }
    const { arWall } = await import('./arwall.js');
    await arWall({ pdf, page: pg, name: E.doc.name });
  } catch (e) { console.error(e); busy(false); toast('AR-Vorschau konnte nicht geöffnet werden', true); }
  finally { if (temp) setTimeout(() => closePdf(temp), 600); }
}

// Broschüren-Druck: mit eingebrannten Änderungen, Ergebnis teilen/drucken oder als neues PDF speichern
async function bookletHere() {
  const c0 = toolCtxFn?.(); if (!c0 || !E.doc) return;
  try {
    await saveNow();
    const { bookletTool } = await import('./booklet.js');
    await bookletTool(E.doc, c0, { bytes: exportBytes(), share: shareBytes });
  } catch (e) { console.error(e); busy(false); toast('Funktion konnte nicht geladen werden', true); }
}
// Begradigen: Original-Bytes (Anmerkungen bleiben als bewegliche Objekte erhalten)
async function deskewHere(page = currentPage()) {
  const c0 = toolCtxFn?.(); if (!c0 || !E.doc) return;
  try {
    await saveNow();
    const { deskewTool } = await import('./deskew.js');
    const doc = E.doc;
    await deskewTool(doc, c0, {
      page, bytes: E.bytes,
      async onApply(out, { copy }) {
        if (copy) {
          const id = await c0.saveNewDoc(out, doc.name.replace(/\.pdf$/i, '') + ' (Begradigt).pdf', doc.folder ? { folder: doc.folder, idCat: doc.idCat } : {});
          await c0.renderRecents?.();
          return c0.openDoc(id);
        }
        if (E.doc !== doc) return;
        const at = here();
        await viewerApi().replaceBytes(out, 'Begradigt');
        E.dirtyThumb = true; restorePos(at);
      },
    });
  } catch (e) { console.error(e); busy(false); toast('Funktion konnte nicht geladen werden', true); }
}
async function fold3d() {
  if (!E.pdf || !E.doc) return;
  E.sel = null; hideSelMenu(); clearTsel();
  let pdf = E.pdf, temp = null;
  try {
    if (E.objects.length) { busy(true, 'Falt-Vorschau wird vorbereitet …'); temp = pdf = await loadPdf(await exportBytes()); busy(false); }
    const { foldView } = await import('./fold3d.js');
    E.hidden = true;
    releasePages(false);        // verdeckt – wird beim Zurückkehren neu gezeichnet
    await foldView({ pdf, name: E.doc.name.replace(/\.pdf$/i, '') });
  } catch (e) { console.error(e); busy(false); toast('Falt-Simulator konnte nicht geöffnet werden', true); }
  finally { E.hidden = false; if (E.open) rerenderVisible(); if (temp) setTimeout(() => closePdf(temp), 600); }
}

// ======================= Kernaussagen-Spotlight =======================
// Öffnet über dem Editor (oder dem Lesemodus) – „Übernehmen“ schreibt echte Highlight-Anmerkungen
// ins PDF (pdf-lib), mit Undo-Schritt über das ganze PDF wie beim Einbrennen der Maße.
// Gibt das neu geladene pdf.js-Dokument zurück, falls markiert wurde (für den Lesemodus).
async function spotlight(i = currentPage(), fromReader = false) {
  if (!E.pdf || !E.doc) return null;
  E.sel = null; hideSelMenu(); clearTsel();
  let fresh = null;
  try {
    const { spotlightView } = await import('./spotlight.js');
    if (!fromReader) E.hidden = true;
    await spotlightView({
      pdf: E.pdf, pageNo: i + 1, name: E.doc.name.replace(/\.pdf$/i, ''),
      apply: async (pi, groups) => {
        const info = E.infos[pi]; if (!info) return false;
        busy(true, 'Markierungen werden ins PDF geschrieben …');
        try {
          await saveNow();
          const pos = here();
          const before = { bytes: E.bytes, objects: JSON.stringify(E.objects) };
          const out = await addHighlights(E.bytes, pi, groups, info);
          E.bytes = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
          await commitBytes('Markierungen ins PDF geschrieben');
          E.doc.size = E.bytes.byteLength; await saveNow();
          const u = E.undo;
          await loadDocument(); setMode(E.mode, true);
          E.undo = u; E.undo.push(before); E.redo = []; updUndoBtns();
          if (fromReader) restorePos(pos);
          else { const p = E.pages[pi]; if (p) $('ed-scroll').scrollTop = Math.max(0, p.el.offsetTop - 12); updPageChip(); }
          updateThumb().then(() => { E.dirtyThumb = false; }).catch(() => {});
          fresh = E.pdf;
          return true;
        } finally { busy(false); }
      },
    });
  } catch (e) { console.error(e); toast('Spotlight konnte nicht geöffnet werden', true); }
  finally { if (!fromReader) { E.hidden = false; if (E.open) rerenderVisible(); } }
  return fresh;
}

// ======================= Präsentieren =======================
async function present() {
  let pdf = E.pdf, temp = null;
  try {
    if (E.objects.length) {       // eigene Ebenen mit anzeigen (ohne das Dokument zu ändern)
      busy(true, 'Präsentation wird vorbereitet …');
      temp = pdf = await loadPdf(await exportBytes());
      busy(false);
    }
    const { presentMode } = await import('./present.js');
    const last = await presentMode({ pdf, start: currentPage(), title: E.doc.name.replace(/\.pdf$/i, '') });
    if (E.open && last !== currentPage()) { const p = E.pages[last]; if (p) $('ed-scroll').scrollTop = Math.max(0, p.el.offsetTop - 12); updPageChip(); rerenderVisible(); }
  } catch (e) { console.error(e); busy(false); toast('Präsentation konnte nicht gestartet werden', true); }
  finally { if (temp) setTimeout(() => closePdf(temp), 400); }
}

// ======================= Dokument-Info & Qualitäts-Check =======================
async function docInfo() {
  busy(true, 'Dokument wird geprüft …');
  try {
    const { analyze, preflightSheet } = await import('./preflight.js');
    const R = await analyze(E.pdf, E.bytes, (i, n) => busy(true, n > 3 ? `Seite ${i} von ${n} wird geprüft …` : 'Dokument wird geprüft …'));
    const { tiltCard, coverImage, coverRatio } = await import('./tiltcard.js');
    const pdf = E.pdf, ratio = await coverRatio(pdf);
    busy(false);
    let tc = null;
    preflightSheet(R, E.doc.name, {
      mount: host => { tc = tiltCard(host, { src: E.doc.thumb || '', ratio }); coverImage(pdf, 150).then(u => tc?.setSrc(u)).catch(() => {}); },
      unmount: () => { tc?.destroy(); tc = null; },
    });
  } catch (e) { console.error(e); busy(false); toast('Prüfung fehlgeschlagen', true); }
}

// ======================= Lesemodus =======================
async function reader() {
  try {
    const { readerMode } = await import('./reader.js');
    const last = await readerMode({ pdf: E.pdf, start: currentPage(), title: E.doc.name.replace(/\.pdf$/i, ''), spotlight: i => spotlight(i, true) });
    if (E.open && last !== currentPage()) { const p = E.pages[last]; if (p) $('ed-scroll').scrollTop = Math.max(0, p.el.offsetTop - 12); updPageChip(); rerenderVisible(); }
  } catch (e) { console.error(e); toast('Lesemodus konnte nicht geöffnet werden', true); }
}

// ======================= Fixieren (Flatten) =======================
async function fixSheet() {
  const st = { raster: false, dpi: 200 };
  const { fixatePdf, countEditable } = await import('./fixate.js');
  sheet({
    title: 'PDF fixieren',
    html: `<p class="fx-intro">Alles wird fest in die Seiten eingebrannt – danach gibt es <b>keine bearbeitbaren Formularfelder</b> und <b>keine verschiebbaren Ebenen</b> mehr. Ideal für Verträge und Formulare zum Versenden. Dein Dokument in Nibvion bleibt unverändert.</p>
      <div class="fx-list" data-list>
        <div class="fx-it"><span class="row-ic c-blue">${icon('form')}</span><span>Formularfelder</span><b data-c="fields">…</b></div>
        <div class="fx-it"><span class="row-ic c-green">${icon('sign')}</span><span>Stempel, Unterschriften, Texte, Zeichnungen</span><b>${E.objects.length}</b></div>
        <div class="fx-it"><span class="row-ic c-amber">${icon('comment')}</span><span>Kommentare & Markierungen im PDF</span><b data-c="annots">…</b></div>
      </div>
      <div class="menu fx-opt">
        <div class="row"><span class="row-ic c-red">${icon('shieldLock')}</span><span class="row-main"><span class="row-title">Seiten zusätzlich rastern</span><span class="row-sub">Maximaler Schutz: Seiten werden zu Bildern – Text & Unterschriften lassen sich auch in Profi-Editoren nicht mehr zerlegen</span></span>
          <div class="seg" data-raster><button data-v="1">An</button><button data-v="0" class="on">Aus</button></div></div>
        <div class="row" data-dpirow hidden><span class="row-main"><span class="row-title">Auflösung</span><span class="row-sub" data-dpisub></span></span>
          <div class="seg" data-dpi><button data-v="150">150</button><button data-v="200" class="on">200</button><button data-v="300">300 dpi</button></div></div>
      </div>
      <p class="fx-note" data-note hidden>${icon('info')} Gerasterte Seiten sind nicht mehr durchsuchbar und Text kann nicht kopiert werden. Die Datei wird größer.</p>
      <div class="btn-row"><button class="btn" data-go="copy">${icon('copy')} Als Kopie</button><button class="btn" data-go="download">${icon('download')} Sichern</button></div>
      <div class="btn-row" style="margin-top:8px"><button class="btn primary" data-go="share">${icon('share')} Fixieren & teilen</button></div>`,
    onMount(el, api) {
      const $q = s => el.querySelector(s);
      countEditable(E.pdf).then(c => { if (api.closed) return; $q('[data-c=fields]').textContent = c.fields; $q('[data-c=annots]').textContent = c.annots; }).catch(() => {});
      const dpiSub = () => { $q('[data-dpisub]').textContent = { 150: 'Kleinere Datei', 200: 'Empfohlen – scharf & handlich', 300: 'Druckqualität, große Datei' }[st.dpi]; };
      el.querySelectorAll('[data-raster] button').forEach(btn => btn.onclick = () => {
        st.raster = btn.dataset.v === '1'; haptic();
        el.querySelectorAll('[data-raster] button').forEach(x => x.classList.toggle('on', x === btn));
        $q('[data-dpirow]').hidden = !st.raster; $q('[data-note]').hidden = !st.raster; dpiSub();
      });
      el.querySelectorAll('[data-dpi] button').forEach(b => b.onclick = () => { st.dpi = +b.dataset.v; el.querySelectorAll('[data-dpi] button').forEach(x => x.classList.toggle('on', x === b)); dpiSub(); haptic(); });
      el.querySelectorAll('[data-go]').forEach(b => b.onclick = async () => {
        const how = b.dataset.go; api.close();
        const base = E.doc.name.replace(/\.pdf$/i, ''), name = `${base} (fixiert).pdf`;
        busy(true, 'PDF wird fixiert …');
        try {
          const src = await exportBytes();
          const r = await fixatePdf(src, { raster: st.raster, dpi: st.dpi, title: base, onProgress: t => busy(true, t) });
          busy(false);
          if (how === 'share') await shareBytes(r.bytes, name);
          else if (how === 'download') { downloadBytes(r.bytes, name); saveCard({ kind: 'export', name, getBytes: async () => r.bytes }); }
          else {
            busy(true, 'Kopie wird gespeichert …');
            const { saveNewDoc } = await import('./app.js');
            await saveNewDoc(r.bytes, name);
            busy(false); toast(st.raster ? 'Gerasterte Kopie gespeichert' : 'Fixierte Kopie gespeichert');
          }
          if (!r.formOk) toast('Einige Formularfelder wurden als Bild eingebrannt');
        } catch (e) { console.error(e); busy(false); toast('Fixieren fehlgeschlagen', true); }
      });
    },
  });
}

// ======================= Seiten verwalten =======================
let pgKey = 0;
async function pageManager() {
  let order = E.infos.map((_, i) => ({ i, rot: 0 })), flow = null, root = null, dead = false;
  // Vorschaubilder erst bei Bedarf (nur für Seiten im sichtbaren Fenster), nacheinander gerendert.
  // Kleiner LRU-Speicher: bei 1.000+ Seiten liegen nie alle Bilder gleichzeitig im Speicher.
  const pdf = E.pdf, TH = new Map(), TMAX = 140, queue = [], queued = new Set();
  let pumping = false;
  const shown = i => !!root?.querySelector(`[data-ti="${i}"]`);
  const thumbUrl = i => {
    const u = TH.get(i);
    if (u) { TH.delete(i); TH.set(i, u); return u; }
    if (!queued.has(i)) { queued.add(i); queue.push(i); queueMicrotask(pump); }
    return '';
  };
  const pump = async () => {
    if (pumping) return; pumping = true;
    try {
      while (queue.length && !dead) {
        const i = queue.shift(); queued.delete(i);
        if (TH.has(i) || !shown(i)) continue;                 // inzwischen weggescrollt → überspringen
        let url;
        try { url = await renderThumb(pdf, i + 1, 180); } catch (e) { console.warn(e); continue; }
        if (dead || pdf !== E.pdf) break;
        TH.set(i, url);
        if (TH.size > TMAX) for (const k of TH.keys()) { if (TH.size <= TMAX * 0.8) break; if (!shown(k)) TH.delete(k); }
        root.querySelectorAll(`.pg[data-ti="${i}"] .pg-img`).forEach(im => { im.style.backgroundImage = `url(${url})`; });
        flow?.thumb(i, url);
      }
    } finally { pumping = false; }
  };
  let blank = null;            // Vorlage für neue Seiten am Ende ({ tpl, n, … }) oder null
  sheet({
    title: 'Seiten verwalten',
    html: `<div class="pm-bar"><p class="pm-tip" data-tip></p><div class="seg pm-view" data-view><button data-v="grid">${icon('grid')}Raster</button><button data-v="flow">${icon('coverflow')}Cover-Flow</button><button data-v="lt" aria-label="Leuchttisch">${icon('lightbox')}<span class="pm-lt">Leuchttisch</span></button></div></div>
      <div class="pm-tools"><button class="chip" data-findblank>${icon('pageBlank')} Leere Seiten finden</button><button class="chip" data-duplex>${icon('duplex')} Duplex sortieren</button><button class="chip" data-extract>${icon('split')} Seitenbereiche extrahieren</button><button class="chip" data-deskew>${icon('rotate')} Auto-Begradigen</button></div>
      <div class="page-grid no-swipe" data-grid></div>
      <div class="pm-flow" data-flow hidden></div>
      <div class="btn-row"><button class="btn" data-blank>${icon('plus')} Leere Seite</button><button class="btn primary" data-ok>${icon('check')} Übernehmen</button></div>`,
    onClose: () => { dead = true; flow?.destroy(); queue.length = 0; TH.clear(); },
    onMount(el, api) {
      root = el;
      const grid = el.querySelector('[data-grid]'), flowEl = el.querySelector('[data-flow]');
      let analysis = null;
      el.querySelector('[data-findblank]').onclick = async () => {
        haptic();
        if (!analysis) {
          busy(true, 'Seiten werden geprüft …');
          try { analysis = await analyzeAll(E.pdf, (i, n) => busy(true, `Seite ${i} von ${n} wird geprüft …`)); }
          catch (e) { console.error(e); busy(false); return toast('Seiten konnten nicht geprüft werden', true); }
          busy(false);
        }
        blankReview(order.map(p => analysis[p.i]), {
          onApply(del) {
            order = order.filter((_, k) => !del.has(k)); render();
            toast(`${del.size} ${del.size === 1 ? 'Seite' : 'Seiten'} entfernt – zum Speichern „Übernehmen“`);
          },
        });
      };
      el.querySelector('[data-deskew]').onclick = () => {
        haptic();
        const dirty = blank || order.length !== E.infos.length || order.some((p, k) => p.i !== k || p.rot);
        if (dirty) return toast('Erst „Übernehmen“ tippen – dann begradigen', true);
        api.close(); setTimeout(() => deskewHere(currentPage()), 260);
      };
      el.querySelector('[data-extract]').onclick = async () => {
        haptic();
        try { const bytes = await exportBytes(); (await import('./extract.js')).extractSheet(E.doc, {}, { bytes }); }
        catch (e) { console.error(e); toast('Funktion konnte nicht geladen werden', true); }
      };
      el.querySelector('[data-duplex]').onclick = () => {
        haptic();
        if (order.length < 2) return toast('Mindestens zwei Seiten nötig', true);
        const ex = rev => duplexOrder(Math.min(order.length, 6), rev).map(p => p.i + 1).join(', ');
        sheet({
          title: 'Duplex sortieren',
          html: `<p style="color:var(--text2);margin:0 2px 12px;font-size:14px;line-height:1.4">Die erste Hälfte sind die Vorderseiten, die zweite Hälfte die Rückseiten. Danach liegen sie abwechselnd: Vorderseite, Rückseite, …${order.length % 2 ? `<br><b style="color:var(--accent)">Achtung: ungerade Seitenzahl (${order.length}).</b>` : ''}</p>
            <div class="menu">
              <button class="row" data-rev="1"><span class="row-ic c-orange">${icon('pages')}</span><span class="row-main"><span class="row-title">Rückseiten rückwärts</span><span class="row-sub">Stapel umgedreht gescannt · ${ex(true)}</span></span>${icon('chevronRight')}</button>
              <button class="row" data-rev="0"><span class="row-ic c-blue">${icon('pages')}</span><span class="row-main"><span class="row-title">Rückseiten in normaler Reihenfolge</span><span class="row-sub">${ex(false)}</span></span>${icon('chevronRight')}</button>
            </div>`,
          onMount(e2, a2) {
            e2.querySelectorAll('[data-rev]').forEach(b => b.onclick = () => {
              a2.close();
              order = duplexOrder(order.length, b.dataset.rev === '1').map(p => order[p.i]); render();
              toast('Neu sortiert – zum Speichern „Übernehmen“');
            });
          },
        });
      };
      // ---------- Raster mit Fenster: nur die sichtbaren Zeilen (± Puffer) sind echte Karten ----------
      // Davor/danach hält ein Innenabstand die Scrollhöhe – bei kurzen PDFs ist das Fenster einfach alles.
      const sheetEl = el.closest('.sheet') || el, GBUF = 4;
      let cols = 3, rowH = 0, win = [0, 0];
      const gridWin = () => {
        const n = order.length + (blank ? 1 : 0), rows = Math.ceil(n / cols);
        if (!rowH || grid.hidden) return [0, Math.min(n, 30)];
        const top = sheetEl.scrollTop - grid.offsetTop, vis = Math.ceil((sheetEl.clientHeight || 800) / rowH);
        const r0 = Math.max(0, Math.floor(top / rowH) - GBUF), r1 = Math.min(rows, r0 + vis + GBUF * 2 + 1);
        return [r0 * cols, Math.min(n, r1 * cols)];
      };
      const measureGrid = () => {
        const c = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length; if (c) cols = c;
        const a = grid.querySelector('.pg'); if (!a) return;
        const gap = parseFloat(getComputedStyle(grid).rowGap) || 14;
        rowH = a.offsetHeight + gap;
      };
      let gRaf = 0;
      const onSheetScroll = () => {
        if (gRaf || grid.hidden) return;
        gRaf = requestAnimationFrame(() => {
          gRaf = 0; if (dead || grid.hidden || grid.querySelector('.pg.lift')) return;
          const w = gridWin();
          // erst neu aufbauen, wenn das Fenster spürbar wandert (Puffer zur Hälfte verbraucht)
          const n = order.length + (blank ? 1 : 0), d = Math.max(Math.abs(w[0] - win[0]), Math.abs(w[1] - win[1]));
          if (d >= cols * GBUF / 2 || (w[0] === 0) !== (win[0] === 0) || (w[1] >= n) !== (win[1] >= n)) render();
        });
      };
      sheetEl.addEventListener('scroll', onSheetScroll, { passive: true });
      const render = () => {
        for (const p of order) p.key ??= ++pgKey;                // stabile Schlüssel für alle Seiten (Cover-Flow, FLIP)
        if (!rowH && order.length) { win = [0, Math.min(order.length, 30)]; }
        else win = gridWin();
        const [a, b] = win, n = order.length + (blank ? 1 : 0), rows = Math.ceil(n / cols);
        grid.style.paddingTop = rowH ? Math.floor(a / cols) * rowH + 'px' : '';
        grid.style.paddingBottom = rowH ? Math.max(0, rows - Math.ceil(b / cols)) * rowH + 'px' : '';
        grid.innerHTML = order.slice(a, Math.min(b, order.length)).map((p, j) => { const k = a + j, u = thumbUrl(p.i); return `
          <div class="pg" data-flip="${p.key}" data-k="${k}" data-ti="${p.i}"><div class="pg-img" style="${u ? `background-image:url(${u});` : ''}transform:rotate(${p.rot}deg)"></div>
          <div class="pg-n">${k + 1}</div>
          <div class="pg-acts"><button data-l="${k}" ${k ? '' : 'disabled style="opacity:.3"'}>${icon('chevronLeft')}</button><button data-r="${k}">${icon('rotate')}</button><button data-d="${k}">${icon('trash')}</button></div></div>`; }).join('')
          + (blank && b >= n ? `<div class="pg pg-new"><div class="pg-img"><canvas data-newpv></canvas><button class="pg-x" data-unblank aria-label="Entfernen">${icon('x')}</button></div><div class="pg-n">Neu${blank.n > 1 ? ' × ' + blank.n : ''}</div></div>` : '');
        grid.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { const k = +b.dataset.l; if (!k) return; [order[k - 1], order[k]] = [order[k], order[k - 1]]; render(); });
        grid.querySelectorAll('[data-r]').forEach(b => b.onclick = () => {
          const p = order[+b.dataset.r], im = b.closest('.pg').querySelector('.pg-img');
          p.rot = (p.rot + 90) % 360; haptic();
          // sanft weiterdrehen (Winkel läuft weiter, 270° → 360° statt zurück auf 0°)
          im.dataset.v = (+(im.dataset.v ?? (p.rot + 270) % 360)) + 90; im.style.transform = `rotate(${im.dataset.v}deg)`;
        });
        grid.querySelectorAll('[data-d]').forEach(b => b.onclick = () => removeAt(+b.dataset.d, b.closest('.pg')));
        grid.querySelectorAll('.pg[data-k]').forEach(pg => flickToDelete(pg));
        const pv = grid.querySelector('[data-newpv]');
        if (pv) import('./paper.js').then(m => m.drawPreview(pv, blank, 90));
        const ub = grid.querySelector('[data-unblank]');
        if (ub) ub.onclick = () => { haptic(); blank = null; render(); };
        if (!rowH && !grid.hidden && grid.querySelector('.pg')) { measureGrid(); if (rowH && order.length > 30) render(); }
      };
      // Seite entfernen: wegschnippen/verpuffen, übrige Seiten rücken mit Feder nach
      const removeAt = async (k, pg, v) => {
        if (order.length <= 1) { pg && pg.querySelector('.pg-img').animate?.([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(0)' }], { duration: 300 }); return toast('Mindestens eine Seite muss bleiben', true); }
        haptic();
        if (pg) { pg.style.pointerEvents = 'none'; await poof(pg.querySelector('.pg-img'), v); pg.style.visibility = 'hidden'; }
        const before = flipCapture([...grid.querySelectorAll('[data-flip]')]);
        order.splice(k, 1); render();
        flipPlay(grid, before);
      };
      // Anheben (kurz halten) → nach oben wegschnippen. Schnelles Wischen scrollt weiterhin.
      const flickToDelete = pg => {
        const im = pg.querySelector('.pg-img');
        let st = null;
        const reset = () => { if (!st) return; clearTimeout(st.hold); pg.classList.remove('lift'); st = null; };
        pg.addEventListener('touchstart', e => {
          if (e.touches.length > 1 || e.target.closest('.pg-acts')) return;
          const t = e.touches[0];
          st = { x: t.clientX, y: t.clientY, armed: false, dy: 0, dx: 0, lt: performance.now(), ly: t.clientY, v: 0 };
          st.hold = setTimeout(() => { if (!st) return; st.armed = true; pg.classList.add('lift'); im.style.transform = `rotate(${order[+pg.dataset.k]?.rot || 0}deg) scale(1.06)`; haptic(); }, 220);
        }, { passive: true });
        pg.addEventListener('touchmove', e => {
          if (!st) return;
          const t = e.touches[0], dx = t.clientX - st.x, dy = t.clientY - st.y;
          if (!st.armed) { if (Math.hypot(dx, dy) > 8) reset(); return; }
          e.preventDefault();
          const now = performance.now(); st.v = (t.clientY - st.ly) / Math.max(1, now - st.lt); st.ly = t.clientY; st.lt = now;
          st.dy = Math.min(dy, dy * 0.2); st.dx = dx * 0.35;
          const k = Math.min(1, Math.max(0, -st.dy / 140));
          im.style.transition = 'none';
          im.style.transform = `translate3d(${st.dx}px,${st.dy}px,0) rotate(${((order[+pg.dataset.k]?.rot || 0) + st.dx * 0.08).toFixed(2)}deg) scale(${1.06 - k * 0.12})`;
          im.style.opacity = 1 - k * 0.45;
        }, { passive: false });
        const end = () => {
          if (!st) return;
          const g = st; reset();
          if (!g.armed) return;
          if (g.dy < -70 || (g.v < -0.55 && g.dy < -20)) { removeAt(+pg.dataset.k, pg, { vy: g.v, dx: g.dx }); return; }
          im.style.transition = ''; im.style.opacity = '';
          im.style.transform = `rotate(${order[+pg.dataset.k]?.rot || 0}deg)`; delete im.dataset.v;
        };
        pg.addEventListener('touchend', end); pg.addEventListener('touchcancel', end);
      };
      // ---------- Ansicht: Raster oder Cover-Flow (Wahl wird gemerkt) ----------
      const flowOps = {
        list: () => order,
        thumb: p => thumbUrl(p.i),
        hi: p => renderThumb(E.pdf, p.i + 1, Math.round(Math.min(900, Math.max(560, 300 * (devicePixelRatio || 1))))),   // scharf auch auf 3×-Displays
        size: p => ({ w: E.infos[p.i].w, h: E.infos[p.i].h }),
        onMove(k, dir) {
          const j = k + dir; if (j < 0 || j >= order.length) return;
          [order[k], order[j]] = [order[j], order[k]]; render(); flow.refresh(j);
          toast(`Seite jetzt an Position ${j + 1}`);
        },
        onRotate(k) { const p = order[k]; if (!p) return; p.rot = (p.rot + 90) % 360; render(); flow.refresh(k, true); },
        onCopy(k) {
          const p = order[k]; if (!p) return;
          order.splice(k + 1, 0, { i: p.i, rot: p.rot }); render(); flow.refresh(k + 1);
          toast('Seite kopiert – zum Speichern „Übernehmen“');
        },
        async onDelete(k) {
          if (order.length <= 1) { toast('Mindestens eine Seite muss bleiben', true); return false; }
          await new Promise(r => setTimeout(r, 200));
          order.splice(k, 1); render(); flow.refresh(Math.min(k, order.length - 1));
          return true;
        },
      };
      const setView = v => {
        settings.set('pmView', v);
        el.querySelectorAll('[data-view] button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
        const isFlow = v === 'flow';
        grid.hidden = isFlow; flowEl.hidden = !isFlow;
        el.querySelector('[data-tip]').textContent = isFlow
          ? 'Wischen zum Blättern · hochschnippen = löschen'
          : 'Seite halten und hochschnippen = löschen';
        if (isFlow) { if (!flow) flow = createPageFlow(flowEl, flowOps); else flow.refresh(flow.cur, true); }
        else render();                                         // Raster-Fenster passend zur Scroll-Position
      };
      el.querySelectorAll('[data-view] button').forEach(b => b.onclick = () => {
        haptic();
        if (b.dataset.v === 'lt') {
          // „Seiten verwalten“ gleitet nach unten weg, der Leuchttisch erscheint dahinter
          const src = { name: E.doc.name, bytes: E.bytes, pdf: E.pdf, pages: order.map(p => ({ i: p.i, rot: p.rot || 0 })) };
          api.close();
          return lightboxHere(src);
        }
        setView(b.dataset.v);
      });
      render();
      setView(settings.get('pmView') === 'grid' ? 'grid' : 'flow');
      el.querySelector('[data-blank]').onclick = async () => {
        const { paperSheet, SIZES } = await import('./paper.js');
        const last = E.infos[order[order.length - 1]?.i ?? 0] || E.infos[0];
        const lw = last.rot % 180 ? last.h : last.w, lh = last.rot % 180 ? last.w : last.h;
        const o = await paperSheet({ title: 'Leere Seiten einfügen', okLabel: 'Einfügen', sizes: ['doc', 'a4', 'a5'], docSize: { w: lw, h: lh } });
        if (!o) return;
        blank = o; render();
      };
      el.querySelector('[data-ok]').onclick = async () => {
        api.close(); busy(true, 'Seiten werden angepasst …');
        try {
          let out = await pagesOp(E.bytes, { order });
          if (blank) { const { insertPaper } = await import('./paper.js'); out = await insertPaper(out, blank); }
          E.bytes = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
          await commitBytes('Seiten geändert');
          E.doc.size = E.bytes.byteLength; E.doc.pages = order.length + (blank ? blank.n : 0); await saveNow();
          await loadDocument(); setMode(E.mode, true); await updateThumb();
          toast('Seiten aktualisiert');
        } catch (err) { console.error(err); toast('Seiten konnten nicht geändert werden', true); }
        finally { busy(false); }
      };
    },
  });
}

// ======================= Verkabelung =======================
let insp = null;
let bm = null, tabs = null, pill = null, rt = null;
export function initEditor() {
  $('page-chip').insertAdjacentHTML('afterbegin', ringHtml());
  hydrateIcons($('editor'));
  bm = initBookmark({
    root: $('editor'), count: () => E.pages.length, here, mark: () => E.doc?.bookmark || null,
    setMark: saveMark, jump: m => leap(m.page, () => jumpMark(m)), onChange: updRing,
  });
  pill = createBackPill({ root: $('editor'), icon, haptic, back: m => { bm.hideResume(); jumpMark(m); } });
  rt = initReadBar({ root: $('editor'), onTap: () => tocSheet() });
  tabs = initTabs({
    root: $('editor'), list: () => T.list, current: () => E.doc?.id,
    open: id => switchDoc(id), close: closeTab, add: () => docPicker ? docPicker() : toast('Nicht verfügbar'),
    count: $('tab-count'),
  });
  new ResizeObserver(() => { if (E.open) placeOverlays(); }).observe($('ed-scroll'));
  const mb = document.createElement('div'); mb.id = 'm-bar'; mb.className = 'm-bar';
  mb.innerHTML = `<span class="m-t" data-mt></span><button data-mback aria-label="Letzten Punkt entfernen">${icon('undo')}</button><button data-mx aria-label="Abbrechen">${icon('x')}</button><button class="ok" data-mok aria-label="Fertig">${icon('check')}</button>`;
  $('editor').appendChild(mb);
  mb.querySelector('[data-mback]').onclick = () => { if (E.md?.pts.length) { E.md.pts.pop(); haptic(); drawDraft(); } };
  mb.querySelector('[data-mx]').onclick = () => { haptic(); mCancel(); };
  mb.querySelector('[data-mok]').onclick = () => { if (E.md && E.md.pts.length >= (E.md.kind === 'area' ? 3 : 2)) mFinish(E.md.pts); };
  insp = createInspector({
    el: $('editor'), pdf: () => E.pdf, page: i => E.pages[i], count: () => E.pages.length, scale,
    loadText: async i => { await loadText(i); return textItems(i); },
    objects: () => E.objects, bbox: rbbox,
    rerender: i => { const p = E.pages[i]; if (p) { p.force = true; renderPage(i); } },   // renderPage prüft selbst, ob die Seite sichtbar ist
    renderLayer, jump: i => leap(i, () => jumpTo(i)),
    svgToScreen: (i, x, y) => new DOMPoint(x, y).matrixTransform(E.pages[i].svg.getScreenCTM()),
  });
  const sc = $('ed-scroll');
  let scrubFrom = null;     // Lesestelle vor dem Ziehen/Tippen in der Seiten-Übersicht
  initScrubber($('editor'), {
    pdf: () => E.pdf, count: () => E.pages.length, current: currentPage,
    jump: i => { scrubFrom ??= here(); const p = E.pages[i]; if (p) sc.scrollTop = Math.max(0, p.el.offsetTop - 12); $('page-label').textContent = `${i + 1} / ${E.pages.length}`; },
    done: i => { rerenderVisible(); updPageChip(); if (scrubFrom) pill.jumped(scrubFrom, i); scrubFrom = null; },
  });
  depth = scrollDepth(sc);   // Papier-Tiefenschatten beim schnellen Wischen
  sc.addEventListener('scroll', () => { if (G?.inv) G.inv = null; updPageChip(); sweepFar(); if (E.sel) placeSelMenu(); if (E.tsel && tbar?.classList.contains('show')) placeTselBar(); insp?.reposition(); }, { passive: true });
  sc.addEventListener('contextmenu', e => { if (E.mode === 'view') e.preventDefault(); });
  // Pinch-Zoom
  let pinch = null;
  sc.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      cancelGesture();
      const [a, b] = e.touches; const r = sc.getBoundingClientRect();
      pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: E.zoom, cx: (a.clientX + b.clientX) / 2 - r.left, cy: (a.clientY + b.clientY) / 2 - r.top };
    }
  }, { passive: true });
  sc.addEventListener('touchmove', e => {
    if (G && G.type === 'tsel') { e.preventDefault(); return; }   // Auswahl ziehen statt scrollen
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      const [a, b] = e.touches;
      setZoom(pinch.z * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch.d, pinch.cx, pinch.cy);
    }
  }, { passive: false });
  sc.addEventListener('touchend', e => { if (e.touches.length < 2) pinch = null; });
  // Doppeltipp-Zoom im Ansehen-Modus
  let lastTap = 0;
  sc.addEventListener('click', e => {
    if (E.mode !== 'view') return;
    const now = Date.now();
    if (now - lastTap < 300) { const r = sc.getBoundingClientRect(); setZoom(E.zoom > 1.2 ? 1 : 2, e.clientX - r.left, e.clientY - r.top); lastTap = 0; }
    else lastTap = now;
  });

  document.addEventListener('click', e => {
    const a = e.target.closest('[data-action]')?.dataset.action; if (!a || !E.open) return;
    if (a === 'ed-back') closeEditor();
    if (a === 'ed-mode') modeSheet();
    if (a === 'ed-more') quickArc(e.target.closest('[data-action]'));
    if (a === 'ed-tabs') { haptic(); tabs.toggle(); }
    if (a === 'ed-toc') { haptic(); tocSheet(); }
    if (a === 'ed-scrub') { haptic(); if (!toggleScrubber() && E.pages.length < 2) toast('Das PDF hat nur eine Seite'); }
    if (a === 'ed-options') optionsSheet();
    if (a === 'undo') undo();
    if (a === 'redo') redo();
    if (a === 'zoom-in') setZoom(Math.round((E.zoom + 0.25) * 4) / 4);
    if (a === 'zoom-out') setZoom(Math.round((E.zoom - 0.25) * 4) / 4);
  });
  window.addEventListener('resize', () => {
    if (!E.open) return;
    const maxW = Math.max(...E.infos.map(i => i.w));
    E.base = Math.max(0.2, (sc.clientWidth - 24) / maxW); layoutPages(); for (const i of live) renderLayer(i); rerenderVisible();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && E.open) saveNow().then(verCheckpoint).catch(e => console.warn(e)); });
}
