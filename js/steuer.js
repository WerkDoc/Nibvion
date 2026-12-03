// ================= Steuerberater- & DATEV-Paket (ZIP) =================
// Alle PDFs eines (entsperrten) Ordners samt Unterordnern lokal auslesen: Datum, Aussteller,
// Belegnummer, Netto / MwSt. / Brutto. Danach sauber nummerieren (001_2026-03-14_Aussteller.pdf),
// Deckblatt-PDF (000_Inhaltsverzeichnis_Summen.pdf) mit pdf-lib erzeugen, CSV-Summenliste
// (UTF-8 mit BOM, Semikolon – für deutsches Excel / DATEV) dazulegen und alles per JSZip packen.
// Alles bleibt auf dem Gerät.
import { db } from './db.js';
import { icon } from './icons.js';
import { sheet, toast, busy, haptic, esc, fmtSize } from './ui.js';
import { loadPdf, closePdf } from './pdfcore.js';
import { isDeleted } from './trash.js';
import { visibleDocs, isLockedFolder, isOpenFolder, unlockFolder } from './lock.js';
import { folders, subtree, folderPath } from './files.js';
import { shareBytes, downloadBytes } from './editor.js';

const L = () => window.PDFLib;

// ---------- Zahlen & Datum ----------
const eur = n => n == null || isNaN(n) ? '' : n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const eurSign = n => n == null || isNaN(n) ? '–' : eur(n) + ' €';
const round2 = n => Math.round(n * 100) / 100;
/** „1.234,56“, „1234,56“, „12.50“, „-3,20 €“ → Zahl */
export function parseAmount(s) {
  s = String(s ?? '').replace(/[€\s]|EUR/gi, '').trim();
  if (!s) return null;
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/\.\d{3}$/.test(s) && !/\.\d{1,2}$/.test(s)) s = s.replace(/\./g, '');
  else s = s.replace(/,/g, '');
  const n = parseFloat(s);
  return isNaN(n) ? null : round2(n);
}
const pad = n => String(n).padStart(2, '0');
const iso = d => d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : '';
const deDate = d => d ? `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}` : '';
const MONTHS = { jan: 1, januar: 1, feb: 2, februar: 2, mar: 3, maerz: 3, marz: 3, mrz: 3, apr: 4, april: 4, mai: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, okt: 10, oct: 10, oktober: 10, october: 10, nov: 11, november: 11, dez: 12, dec: 12, dezember: 12, december: 12 };
const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const fold = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');

function mkDate(y, m, d) {
  if (y < 100) y += 2000;
  const now = new Date();
  if (y < 2000 || y > now.getFullYear() + 1 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const x = new Date(y, m - 1, d);
  return x.getMonth() === m - 1 ? x : null;
}

/** Alle Datumsangaben mit Position im Text */
function findDates(text) {
  const out = [];
  const add = (dt, i) => dt && out.push({ dt, i });
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/g)) add(mkDate(+m[3], +m[2], +m[1]), m.index);
  for (const m of text.matchAll(/(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)/g)) add(mkDate(+m[1], +m[2], +m[3]), m.index);
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})\.?\s+([A-Za-zÄÖÜäöü]{3,10})\.?\s+(20\d{2})/g)) {
    const mo = MONTHS[fold(m[2])] || MONTHS[fold(m[2]).slice(0, 3)];
    if (mo) add(mkDate(+m[3], mo, +m[1]), m.index);
  }
  return out;
}

function pickDate(text) {
  const all = findDates(text);
  if (!all.length) return null;
  const low = text.toLowerCase();
  const score = ({ i }) => {
    const before = low.slice(Math.max(0, i - 48), i);
    if (/(rechnungs|beleg|ausstellungs|bon|kauf)datum|datum der rechnung|invoice date/.test(before)) return 5;
    if (/f[äa]llig|zahlbar|liefer|leistungs|bis zum|g[üu]ltig|geburts/.test(before)) return 1;
    if (/datum|date|vom/.test(before)) return 4;
    return 2;
  };
  // höchste Punktzahl, bei Gleichstand das erste Vorkommen
  return all.map(x => ({ ...x, s: score(x) })).sort((a, b) => b.s - a.s || a.i - b.i)[0].dt;
}

// Beträge in einer Zeile (deutsch „1.234,56“ oder „12.50 €“), Prozentwerte ausgenommen
function amountsIn(line) {
  const out = [];
  for (const m of line.matchAll(/(?<![\d.,])(-?\d{1,3}(?:[.\s]\d{3})+|-?\d+),(\d{2})(?!\d)(\s*%)?/g)) {
    if (m[3]) continue;
    out.push(parseAmount(m[1].replace(/\s/g, '') + ',' + m[2]));
  }
  for (const m of line.matchAll(/(?<![\d.,])(\d+)\.(\d{2})(?!\d)\s*(?:€|EUR)/gi)) out.push(parseAmount(m[1] + '.' + m[2]));
  for (const m of line.matchAll(/(?:€|EUR)\s*(\d+)\.(\d{2})(?!\d)/gi)) out.push(parseAmount(m[1] + '.' + m[2]));
  return out.filter(n => n != null && Math.abs(n) < 1e7);
}

const GROSS = /(gesamtbetrag|rechnungsbetrag|endbetrag|zu zahlen|zahlbetrag|gesamtsumme|summe brutto|bruttobetrag|brutto|gesamt|total|summe|betrag|bar\b|ec-?karte|kartenzahlung)/i;
const NET = /(netto|nettobetrag|zwischensumme|summe netto|net amount|subtotal)/i;
const VAT = /(mwst|mw\.-?st|ust\b|ust\.|umsatzsteuer|mehrwertsteuer|vat\b)/i;
const VAT_NOT = /(ust[.-]?\s*id|ustid|steuer-?nr|steuernummer|st\.?-?nr|vat\s*(id|no|reg))/i;

function pickAmounts(lines) {
  const at = i => amountsIn(lines[i] || '');
  const near = i => { const a = at(i); return a.length ? a : at(i + 1); };   // Betrag oft in der nächsten Zeile
  const gross = [], net = [], vat = [];
  let vatSum = null;
  // Steuertabelle auf Kassenbons: „Steuer % Netto Steuer Brutto“ → Zeilen „A 7% 2,97 0,21 3,18“
  const th = lines.findIndex(l => /netto/i.test(l) && /brutto/i.test(l) && amountsIn(l).length < 2);
  if (th >= 0) {
    let tn = 0, tv = 0, hit = 0;
    for (let i = th + 1; i < Math.min(lines.length, th + 6); i++) {
      const a = amountsIn(lines[i]); if (a.length < 3) { if (hit) break; continue; }
      const [n0, v0, g0] = a.slice(-3);
      if (Math.abs(n0 + v0 - g0) > 0.05) continue;
      if (/summe|gesamt|total/i.test(lines[i])) { tn = n0; tv = v0; hit = 1; break; }
      tn += n0; tv += v0; hit++;
    }
    if (hit) { net.push(round2(tn)); vatSum = round2(tv); }
  }
  lines.forEach((l, i) => {
    if (i === th) return;
    if (VAT.test(l) && !VAT_NOT.test(l)) {
      const a = near(i); if (a.length) {
        const v = a[a.length - 1];
        if (/gesamt|summe|total/i.test(l)) vatSum = v; else vat.push(v);
      }
    } else if (NET.test(l)) { const a = near(i); if (a.length) net.push(Math.max(...a)); }
    else if (GROSS.test(l)) { const a = near(i); if (a.length) gross.push(Math.max(...a)); }
  });
  let g = gross.length ? Math.max(...gross) : null;
  if (g == null) { const all = lines.flatMap(amountsIn).filter(n => n > 0); if (all.length) g = Math.max(...all); }
  let n = net.filter(x => g == null || x <= g + 0.01);
  n = n.length ? Math.max(...n) : null;
  let v = vatSum ?? ([...new Set(vat)].reduce((a, b) => a + b, 0) || null);
  if (v != null && g != null && v >= g) v = null;
  if (g != null && v != null && n == null) n = round2(g - v);
  if (g != null && n != null && v == null && n < g) v = round2(g - n);
  if (g == null && n != null && v != null) g = round2(n + v);
  if (g != null && n != null && v != null && Math.abs(n + v - g) > 0.05) { /* unstimmig → Netto aus Brutto − MwSt. */ n = round2(g - v); }
  return { gross: g, net: n, vat: v };
}

const LEGAL = /\b(GmbH(?:\s*&\s*Co\.?\s*KG)?|AG|UG|KG|OHG|e\.\s?K\.|GbR|mbH|Ltd\.?|Inc\.?|SE|B\.V\.|S\.?A\.?R\.?L\.?|S\.?à\s?r\.?l\.?|e\.\s?V\.)(?![\w])/;
const SKIP = /^(rechnung|quittung|beleg|kassenbon|lieferschein|gutschrift|seite|page|datum|kunde|kunden|an\b|herrn?\b|frau\b|firma\b|tel|fax|e-?mail|www\.|http|ust|steuer|iban|bic|bank|invoice|bestell|auftrag|nr\b|summe|betrag|\d)/i;
function pickIssuer(lines, fallback) {
  const top = lines.slice(0, 40).map(l => l.trim()).filter(Boolean);
  const clean = s => s.split(/\s[·•|–—]\s|\s{3,}| - /)[0].replace(/[,;:]+$/, '').trim();
  const legal = top.find(l => LEGAL.test(l) && l.length < 90);
  if (legal) {
    // Teil mit der Rechtsform herausschneiden (Absenderzeile „Firma GmbH · Str. 1 · 12345 Ort“)
    const part = legal.split(/\s[·•|–—]\s|,\s|\s{3,}/).find(p => LEGAL.test(p)) || legal;
    return clean(part).slice(0, 60);
  }
  const web = lines.join(' ').match(/www\.([a-z0-9-]{3,})\.[a-z]{2,}/i);
  const first = top.find(l => !SKIP.test(l) && /[A-Za-zÄÖÜäöü]{3}/.test(l) && l.length >= 3 && l.length < 60 && !/@/.test(l));
  if (first) return clean(first).slice(0, 60);
  if (web) return web[1].replace(/^\w/, c => c.toUpperCase());
  return fallback;
}

function pickNumber(text) {
  const m = text.match(/(?:rechnungs?|beleg|bon|quittungs?|invoice|order|bestell|re)[\s.-]*(?:nr|nummer|no|number|#)\.?\s*[:#]?\s*([A-Z0-9][A-Z0-9\-/_.]{1,30})/i);
  if (m && /\d/.test(m[1])) return m[1].replace(/[.\-/]+$/, '');
  return '';
}

/** Text eines PDFs zeilenweise (höchstens 6 Seiten) */
async function pdfLines(bytes) {
  const pdf = await loadPdf(bytes.slice ? bytes.slice(0) : bytes);
  const lines = [];
  try {
    const n = Math.min(pdf.numPages, 6);
    for (let p = 1; p <= n; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      let cur = '';
      for (const it of tc.items) {
        if (it.str) cur += it.str;
        if (it.hasEOL) { lines.push(cur.replace(/\s+/g, ' ').trim()); cur = ''; } else cur += ' ';
      }
      if (cur.trim()) lines.push(cur.replace(/\s+/g, ' ').trim());
    }
    return { lines: lines.filter(Boolean), pages: pdf.numPages };
  } finally { closePdf(pdf); }
}

const baseName = d => d.name.replace(/\.pdf$/i, '');
/** Einen Beleg auslesen */
export async function analyzeDoc(d, bytes) {
  let { lines, pages } = await pdfLines(bytes);
  // Gescannte Belege: gespeicherter Text (Suchindex, ggf. aus der Texterkennung)
  if (lines.join('').length < 25 && Array.isArray(d.textIdx?.pages)) lines = d.textIdx.pages.join('\n').split(/\n+/).map(s => s.trim()).filter(Boolean);
  const text = lines.join('\n');
  const noText = text.length < 25;
  const { gross, net, vat } = pickAmounts(lines);
  return {
    id: d.id, doc: d, pages,
    date: pickDate(text) || pickDate(baseName(d)) || null,
    issuer: pickIssuer(lines, baseName(d).replace(/[_]+/g, ' ').slice(0, 60)),
    number: pickNumber(text),
    gross, net, vat, noText,
  };
}

// ---------- Dateinamen ----------
const slug = s => fold(String(s || '')).replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  .replace(/(^|-)([a-z])/g, (_, a, b) => a + b.toUpperCase()) || 'Beleg';
const fileFor = (it, i, w) => `${String(i + 1).padStart(w, '0')}_${it.date ? iso(it.date) : 'ohne-Datum'}_${slug(it.issuer)}.pdf`;

// ---------- CSV (UTF-8 mit BOM, Semikolon, CRLF) ----------
const csvCell = v => { const s = String(v ?? ''); return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function buildCsv(items, totals) {
  const head = ['Nr', 'Dateiname', 'Belegdatum', 'Aussteller', 'Belegnummer', 'Netto (EUR)', 'MwSt (EUR)', 'Brutto (EUR)', 'Seiten', 'Originaldatei'];
  const rows = items.map((it, i) => [i + 1, it.file, deDate(it.date), it.issuer, it.number, eur(it.net).replace(/\./g, ''), eur(it.vat).replace(/\./g, ''), eur(it.gross).replace(/\./g, ''), it.pages, it.doc.name]);
  rows.push(['', 'Summe', '', '', '', eur(totals.net).replace(/\./g, ''), eur(totals.vat).replace(/\./g, ''), eur(totals.gross).replace(/\./g, ''), totals.pages, '']);
  return '﻿' + [head, ...rows].map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

const sum = (items, k) => round2(items.reduce((a, it) => a + (it[k] || 0), 0));
export function totalsOf(items) {
  const ds = items.map(it => it.date).filter(Boolean).sort((a, b) => a - b);
  return { net: sum(items, 'net'), vat: sum(items, 'vat'), gross: sum(items, 'gross'), pages: items.reduce((a, it) => a + (it.pages || 0), 0), from: ds[0] || null, to: ds[ds.length - 1] || null, open: items.filter(it => it.gross == null || !it.date).length };
}

// ---------- Deckblatt (pdf-lib) ----------
const C = {
  ink: [0.07, 0.08, 0.09], anth: [0.11, 0.12, 0.14], text2: [0.38, 0.40, 0.45], line: [0.88, 0.89, 0.91],
  zebra: [0.965, 0.968, 0.975], coral: [1, 0.416, 0.357], soft: [1, 0.94, 0.925], white: [1, 1, 1], warn: [0.85, 0.45, 0.05],
};
export async function buildCover({ title, items, totals, created = new Date() }) {
  const { PDFDocument, StandardFonts, rgb } = L();
  const col = a => rgb(a[0], a[1], a[2]);
  const doc = await PDFDocument.create();
  doc.setTitle('Inhaltsverzeichnis & Summen – ' + title);
  doc.setAuthor('Nibvion'); doc.setCreator('Nibvion'); doc.setProducer('Nibvion');
  const F = await doc.embedFont(StandardFonts.Helvetica), B = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28, H = 841.89, M = 40;
  const safe = (f, s) => { let o = ''; for (const ch of String(s ?? '')) { try { f.encodeText(ch); o += ch; } catch { o += ch === '…' ? '...' : '?'; } } return o; };
  const fit = (f, s, size, w) => {
    s = safe(f, s);
    if (f.widthOfTextAtSize(s, size) <= w) return s;
    while (s && f.widthOfTextAtSize(s + '...', size) > w) s = s.slice(0, -1);
    return s + '...';
  };
  const pages = [];
  let page, y;
  const txt = (s, x, yy, { f = F, size = 9, c = C.ink, w = 999, right = false } = {}) => {
    const t = fit(f, s, size, w);
    page.drawText(t, { x: right ? x - f.widthOfTextAtSize(t, size) : x, y: yy, size, font: f, color: col(c) });
  };
  const rect = (x, yy, w, h, c, o = 1) => page.drawRectangle({ x, y: yy, width: w, height: h, color: col(c), opacity: o });
  // Abgerundetes Rechteck (SVG-Pfad, y nach unten ab Ursprung oben links)
  const rrect = (x, top, w, h, r, c, border) => page.drawSvgPath(`M${r},0 H${w - r} Q${w},0 ${w},${r} V${h - r} Q${w},${h} ${w - r},${h} H${r} Q0,${h} 0,${h - r} V${r} Q0,0 ${r},0 Z`, { x, y: top, color: c ? col(c) : undefined, borderColor: border ? col(border) : undefined, borderWidth: border ? 0.8 : 0 });
  const gradBar = (x, yy, w, h) => {
    const a = [1, 0.353, 0.388], b = [1, 0.627, 0.31], n = 40;
    for (let i = 0; i < n; i++) { const t = i / (n - 1); rect(x + (w / n) * i, yy, w / n + 0.6, h, a.map((v, k) => v + (b[k] - v) * t)); }
  };
  const newPage = (first = false) => {
    page = doc.addPage([W, H]); pages.push(page);
    if (first) {
      rect(0, H - 128, W, 128, C.anth);
      gradBar(0, H - 132, W, 4);
      txt('STEUERBERATER-PAKET', M, H - 52, { f: B, size: 10, c: C.coral });
      txt('Inhaltsverzeichnis & Summen', M, H - 80, { f: B, size: 22, c: C.white });
      txt(title, M, H - 102, { size: 11, c: [0.78, 0.8, 0.83], w: W - 2 * M - 90 });
      txt('Nibvion', W - M, H - 52, { f: B, size: 12, c: C.white, right: true });
      y = H - 160;
    } else {
      rect(0, H - 6, W, 6, C.anth); gradBar(0, H - 8, W, 2);
      txt(fit(F, title, 9, 300), M, H - 30, { size: 9, c: C.text2 });
      txt('Einzelaufstellung (Fortsetzung)', W - M, H - 30, { f: B, size: 9, c: C.text2, right: true });
      y = H - 52;
    }
  };
  newPage(true);

  // Kopfdaten
  const zeitraum = totals.from ? `${deDate(totals.from)} – ${deDate(totals.to)}` : 'unbekannt';
  const meta = [['Ordner', title], ['Zeitraum', zeitraum], ['Belege', `${items.length} Belege · ${totals.pages} Seiten`], ['Erstellt am', deDate(created) + ' · ' + pad(created.getHours()) + ':' + pad(created.getMinutes()) + ' Uhr']];
  meta.forEach(([k, v], i) => {
    const cx = M + (i % 2) * ((W - 2 * M) / 2), cy = y - Math.floor(i / 2) * 30;
    txt(k.toUpperCase(), cx, cy, { f: B, size: 7.5, c: C.text2 });
    txt(v, cx, cy - 13, { size: 10.5, w: (W - 2 * M) / 2 - 12 });
  });
  y -= 78;

  // Summen-Kacheln
  const kw = (W - 2 * M - 2 * 12) / 3, kh = 64;
  [['Summe Netto', totals.net, false], ['Summe MwSt.', totals.vat, false], ['Summe Brutto', totals.gross, true]].forEach(([k, v, hi], i) => {
    const x = M + i * (kw + 12);
    rrect(x, y, kw, kh, 10, hi ? C.anth : C.zebra, hi ? null : C.line);
    if (hi) gradBar(x + 10, y - kh + 8, kw - 20, 2.5);
    txt(k.toUpperCase(), x + 14, y - 20, { f: B, size: 7.5, c: hi ? C.coral : C.text2 });
    txt(eurSign(v), x + 14, y - 44, { f: B, size: 17, c: hi ? C.white : C.ink, w: kw - 24 });
  });
  y -= kh + 22;
  if (totals.open) {
    rrect(M, y, W - 2 * M, 26, 7, C.soft);
    txt(`Hinweis: Bei ${totals.open} ${totals.open === 1 ? 'Beleg' : 'Belegen'} fehlen Datum oder Betrag (mit ? markiert) – bitte prüfen.`, M + 10, y - 16.5, { size: 9, c: C.warn, w: W - 2 * M - 20 });
    y -= 50;
  }

  // Übersicht nach Monat
  const months = new Map();
  for (const it of items) {
    const k = it.date ? `${it.date.getFullYear()}-${pad(it.date.getMonth() + 1)}` : 'zz';
    const m = months.get(k) || { n: 0, net: 0, vat: 0, gross: 0, label: it.date ? `${MONTH_NAMES[it.date.getMonth()]} ${it.date.getFullYear()}` : 'Ohne Datum' };
    m.n++; m.net += it.net || 0; m.vat += it.vat || 0; m.gross += it.gross || 0; months.set(k, m);
  }
  const head = (cols, yy) => {
    rect(M, yy - 6, W - 2 * M, 20, C.anth);
    for (const c of cols) txt(c.t, c.r ? c.x + c.w - 6 : c.x + 6, yy, { f: B, size: 8, c: C.white, right: c.r });
  };
  txt('Übersicht nach Monat', M, y, { f: B, size: 12 }); y -= 22;
  const mc = [{ t: 'Monat', x: M, w: 175 }, { t: 'Belege', x: M + 175, w: 60, r: 1 }, { t: 'Netto', x: M + 235, w: 93, r: 1 }, { t: 'MwSt.', x: M + 328, w: 93, r: 1 }, { t: 'Brutto', x: M + 421, w: W - 2 * M - 421, r: 1 }];
  head(mc, y); y -= 20;
  [...months.keys()].sort().forEach((k, i) => {
    const m = months.get(k);
    if (i % 2) rect(M, y - 6, W - 2 * M, 18, C.zebra);
    const v = [m.label, String(m.n), eur(round2(m.net)), eur(round2(m.vat)), eur(round2(m.gross))];
    mc.forEach((c, j) => txt(v[j], c.r ? c.x + c.w - 6 : c.x + 6, y, { size: 9, right: c.r, w: c.w - 10, f: j === 4 ? B : F }));
    y -= 18;
  });
  y -= 22;

  // Einzelaufstellung
  const cols = [
    { t: 'Nr.', x: M, w: 30 }, { t: 'Datum', x: M + 30, w: 58 }, { t: 'Aussteller', x: M + 88, w: 150 }, { t: 'Beleg-Nr.', x: M + 238, w: 80 },
    { t: 'Netto', x: M + 318, w: 64, r: 1 }, { t: 'MwSt.', x: M + 382, w: 58, r: 1 }, { t: 'Brutto', x: M + 440, w: W - 2 * M - 440, r: 1 },
  ];
  const tableHead = () => { head(cols, y); y -= 20; };
  if (y < 160) { newPage(); }
  txt('Einzelaufstellung', M, y, { f: B, size: 12 });
  txt('Dateinamen im ZIP: Nr_Datum_Aussteller.pdf', W - M, y, { size: 8, c: C.text2, right: true });
  y -= 22; tableHead();
  items.forEach((it, i) => {
    if (y < 70) { newPage(); tableHead(); }
    if (i % 2) rect(M, y - 6, W - 2 * M, 18, C.zebra);
    const q = v => v == null ? '?' : eur(v);
    const v = [String(i + 1).padStart(3, '0'), it.date ? deDate(it.date) : '?', it.issuer, it.number || '–', q(it.net), q(it.vat), q(it.gross)];
    cols.forEach((c, j) => txt(v[j], c.r ? c.x + c.w - 6 : c.x + 6, y, { size: 8.5, right: c.r, w: c.w - 10, f: j === 6 ? B : F, c: v[j] === '?' ? C.warn : C.ink }));
    y -= 18;
  });
  // Summenzeile
  if (y < 70) { newPage(); }
  rect(M, y - 8, W - 2 * M, 1.2, C.coral);
  y -= 22;
  rrect(M, y + 14, W - 2 * M, 24, 6, C.soft);
  txt('Summe', M + 6, y, { f: B, size: 9.5 });
  txt(`${items.length} Belege`, M + 88 + 6, y, { size: 9, c: C.text2 });
  [[4, totals.net], [5, totals.vat], [6, totals.gross]].forEach(([j, v]) => txt(eur(v), cols[j].x + cols[j].w - 6, y, { f: B, size: 9.5, right: true, w: cols[j].w - 6 }));

  // Fußzeile mit Seitenzahlen
  pages.forEach((p, i) => {
    page = p;
    rect(M, 40, W - 2 * M, 0.6, C.line);
    txt('Automatisch ausgelesen mit Nibvion (lokal auf dem Gerät) – Angaben ohne Gewähr, bitte mit den Belegen abgleichen.', M, 28, { size: 7, c: C.text2, w: W - 2 * M - 70 });
    txt(`Seite ${i + 1} von ${pages.length}`, W - M, 28, { size: 7.5, c: C.text2, right: true });
  });
  return doc.save();
}

// ---------- Ablauf ----------
async function docsOf(folder) {
  const fs = await folders(), t = subtree(fs, folder.id);
  const docs = visibleDocs((await db.all('docs')).filter(d => !isDeleted(d) && t.has(d.folder)));
  return { docs, fs };
}

/** Einstieg aus dem Werkzeuge-Tab: Ordner wählen (gesperrte erst entsperren) */
export async function taxFolderPicker(ctx) {
  const fs = (await folders()).filter(f => f.type !== 'id');
  const docs = (await db.all('docs')).filter(d => !isDeleted(d));
  const rows = fs.map(f => ({ f, path: folderPath(fs, f), n: docs.filter(d => subtree(fs, f.id).has(d.folder)).length })).sort((a, b) => a.path.localeCompare(b.path, 'de', { numeric: true }));
  sheet({
    title: 'Steuerberater-Paket (ZIP)',
    html: `<p class="tx-lead">Wähle den Ordner mit den Belegen. Alle PDFs darin (auch in Unterordnern) werden ausgelesen, durchnummeriert und mit Deckblatt und CSV-Liste als ZIP gepackt.</p>
      ${rows.length ? `<div class="menu">${rows.map(({ f, path, n }) => {
        const shut = isLockedFolder(f.id) && !isOpenFolder(f.id);
        return `<button class="row" data-f="${f.id}"><span class="row-ic c-green">${icon(shut ? 'lock' : 'folder')}</span><span class="row-main"><span class="row-title">${esc(path)}</span><span class="row-sub">${shut ? 'Gesperrt – Face ID / PIN' : `${n} ${n === 1 ? 'Dokument' : 'Dokumente'}`}</span></span>${icon('chevronRight')}</button>`;
      }).join('')}</div>` : `<div class="empty">${icon('folder')}<b>Noch keine Ordner</b>Lege unter „Dateien“ einen Ordner mit deinen Belegen an.</div>`}`,
    onMount(el, api) {
      el.querySelectorAll('[data-f]').forEach(b => b.onclick = async () => {
        const f = fs.find(x => x.id === b.dataset.f); if (!f) return;
        haptic(); api.close();
        if (!isOpenFolder(f.id) && !(await unlockFolder(f))) return;
        taxPackage(f, ctx);
      });
    },
  });
}

/** Ordner auslesen → Prüfliste → ZIP */
export async function taxPackage(folder, ctx) {
  if (!isOpenFolder(folder.id) && !(await unlockFolder(folder))) return;
  const { docs, fs } = await docsOf(folder);
  if (!docs.length) return toast('In diesem Ordner liegen keine PDFs', true);
  const title = folderPath(fs, folder);
  const items = [];
  busy(true, 'Belege werden ausgelesen …');
  try {
    for (let i = 0; i < docs.length; i++) {
      busy(true, `Beleg ${i + 1} von ${docs.length} wird ausgelesen …`);
      try { items.push(await analyzeDoc(docs[i], new Uint8Array(await ctx.docBytes(docs[i])))); }
      catch (e) { console.warn(e); items.push({ id: docs[i].id, doc: docs[i], pages: docs[i].pages || 1, date: null, issuer: baseName(docs[i]).slice(0, 60), number: '', gross: null, net: null, vat: null, noText: true }); }
    }
  } finally { busy(false); }
  haptic();
  reviewSheet(title, items, ctx);
}

function sortItems(items) {
  return items.sort((a, b) => (a.date ? a.date.getTime() : 9e15) - (b.date ? b.date.getTime() : 9e15) || a.issuer.localeCompare(b.issuer, 'de'));
}

function reviewSheet(title, items, ctx) {
  sheet({
    title: 'Steuerberater-Paket',
    html: `<div class="tx-head"><span class="tx-ic">${icon('archive')}</span><div><b>${esc(title)}</b><span data-sub></span></div></div>
      <div class="tx-sums" data-sums></div>
      <p class="tx-lead">Automatisch ausgelesen – tippe in ein Feld, um es zu korrigieren. Fehlende Werte sind markiert.</p>
      <div class="tx-list" data-list></div>
      <div class="btn-row tx-go"><button class="btn primary" data-go>${icon('archive')} ZIP erstellen</button></div>`,
    onMount(el, api) {
      const list = el.querySelector('[data-list]');
      const paintSums = () => {
        const t = totalsOf(items);
        el.querySelector('[data-sub]').textContent = `${items.length} Belege · ${t.from ? `${deDate(t.from)} – ${deDate(t.to)}` : 'Zeitraum unbekannt'}`;
        el.querySelector('[data-sums]').innerHTML = [['Netto', t.net], ['MwSt.', t.vat], ['Brutto', t.gross]].map(([k, v], i) => `<div class="${i === 2 ? 'hi' : ''}"><small>${k}</small><b>${eurSign(v)}</b></div>`).join('')
          + (t.open ? `<p class="tx-warn">${t.open} ${t.open === 1 ? 'Beleg braucht' : 'Belege brauchen'} noch Datum oder Betrag</p>` : '');
      };
      list.innerHTML = items.map((it, i) => `
        <div class="tx-it${it.gross == null || !it.date ? ' miss' : ''}" data-i="${i}" style="animation-delay:${Math.min(i, 10) * 30}ms">
          <div class="tx-top"><span class="doc-thumb" style="background-image:url('${it.doc.thumb || ''}')"></span>
            <div class="tx-name"><b>${esc(it.doc.name)}</b><small>${it.pages} S.${it.noText ? ' · kein Text (Scan) – Werte bitte eintragen' : ''}</small></div></div>
          <div class="tx-grid">
            <label><span>Datum</span><input type="date" data-k="date" value="${iso(it.date)}"></label>
            <label class="wide"><span>Aussteller</span><input data-k="issuer" value="${esc(it.issuer)}" autocomplete="off"></label>
            <label><span>Beleg-Nr.</span><input data-k="number" value="${esc(it.number)}" autocomplete="off"></label>
            <label><span>Netto</span><input data-k="net" inputmode="decimal" value="${eur(it.net)}" placeholder="–"></label>
            <label><span>MwSt.</span><input data-k="vat" inputmode="decimal" value="${eur(it.vat)}" placeholder="–"></label>
            <label class="hi"><span>Brutto</span><input data-k="gross" inputmode="decimal" value="${eur(it.gross)}" placeholder="?"></label>
          </div></div>`).join('');
      list.querySelectorAll('.tx-it').forEach(row => {
        const it = items[+row.dataset.i];
        row.querySelectorAll('[data-k]').forEach(inp => inp.addEventListener('change', () => {
          const k = inp.dataset.k, v = inp.value.trim();
          if (k === 'date') { const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/); it.date = m ? mkDate(+m[1], +m[2], +m[3]) : null; }
          else if (k === 'issuer') it.issuer = v || baseName(it.doc);
          else if (k === 'number') it.number = v;
          else { it[k] = parseAmount(v); inp.value = eur(it[k]); }
          row.classList.toggle('miss', it.gross == null || !it.date);
          paintSums();
        }));
      });
      paintSums();
      const go = el.querySelector('[data-go]');
      go.onclick = async () => {
        if (go.dataset.busy) return;
        go.dataset.busy = '1'; haptic();
        try { const r = await buildZip(title, items, ctx); api.close(); doneSheet(r); }
        catch (e) { console.error(e); busy(false); toast('ZIP konnte nicht erstellt werden', true); }
        finally { delete go.dataset.busy; }
      };
    },
  });
}

async function buildZip(title, items, ctx) {
  busy(true, 'Deckblatt wird erstellt …');
  try {
    sortItems(items);
    const w = Math.max(3, String(items.length).length);
    const used = new Set();
    items.forEach((it, i) => {
      let n = fileFor(it, i, w), k = 2;
      while (used.has(n.toLowerCase())) n = fileFor(it, i, w).replace(/\.pdf$/, `-${k++}.pdf`);
      used.add(n.toLowerCase()); it.file = n;
    });
    const totals = totalsOf(items);
    const cover = await buildCover({ title, items, totals });
    const { loadLib } = await import('./convert.js');
    await loadLib('jszip.min.js');
    const zip = new window.JSZip();
    const now = new Date();
    zip.file('0'.repeat(w) + '_Inhaltsverzeichnis_Summen.pdf', cover, { date: now });
    zip.file('Summenliste.csv', buildCsv(items, totals), { date: now });
    for (let i = 0; i < items.length; i++) {
      busy(true, `Beleg ${i + 1} von ${items.length} wird gepackt …`);
      zip.file(items[i].file, await ctx.docBytes(items[i].doc), { date: items[i].date || new Date(items[i].doc.updated || Date.now()) });
    }
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 1 } }, m => busy(true, `ZIP wird erstellt … ${Math.round(m.percent)} %`));
    const span = totals.from ? (iso(totals.from).slice(0, 7) === iso(totals.to).slice(0, 7) ? iso(totals.from).slice(0, 7) : `${iso(totals.from).slice(0, 7)}_bis_${iso(totals.to).slice(0, 7)}`) : iso(now);
    const name = `Steuerberater-Paket_${slug(title.split(' › ').pop())}_${span}.zip`;
    return { bytes, name, n: items.length, totals };
  } finally { busy(false); }
}

function doneSheet({ bytes, name, n, totals }) {
  haptic();
  sheet({
    title: 'Paket ist fertig',
    html: `<div class="zip-card"><span class="zip-ic">${icon('archive')}</span><div><b>${esc(name)}</b><span>${n} Belege · ${eurSign(totals.gross)} brutto · ${fmtSize(bytes.byteLength)}</span></div></div>
      <ul class="tx-contents"><li>${icon('check')}Deckblatt mit Summen &amp; Einzelaufstellung</li><li>${icon('check')}Summenliste.csv für Excel / DATEV</li><li>${icon('check')}${n} nummerierte Beleg-PDFs</li></ul>
      <div class="btn-row"><button class="btn" data-dl>${icon('download')} Sichern</button><button class="btn primary" data-sh>${icon('share')} Teilen</button></div>`,
    onMount(el, api) {
      // Teilen erst nach einem Tipp (iOS verlangt eine Nutzeraktion)
      el.querySelector('[data-sh]').onclick = () => { api.close(); shareBytes(bytes, name, 'application/zip'); };
      el.querySelector('[data-dl]').onclick = () => { api.close(); downloadBytes(bytes, name, 'application/zip'); };
    },
  });
}
