// ================= Rechnungs- & Beleg-Radar =================
// Viele Rechnungen/Belege auf einmal auswerten – alles lokal auf dem Gerät:
//   1. PDFs wählen (eigene Dateien, ganze Ordner, Import, Mehrfachauswahl in „Dateien“)
//   2. Text je PDF über pdf.js lesen – Scans ohne Textebene: Texterkennung (Tesseract) auf Seite 1
//   3. Per Mustererkennung: Datum, Aussteller, Rechnungsnummer, Netto, MwSt.-Satz/-Betrag, Brutto, Währung
//   4. Ergebnis-Tabelle mit Summe – jeder Wert lässt sich antippen und korrigieren
//   5. Export als Excel (.xlsx, ExcelJS – SheetJS als Ersatz) oder CSV (UTF-8, Semikolon)
//
// radarTool({ docs?, ctx })
//   ctx: { docBytes(d), allDocs(), importPicked() → docs[], renderRecents() }

import { db } from './db.js';
import { icon } from './icons.js';
import { sheet, toast, haptic, esc } from './ui.js';
import { settings } from './settings.js';
import { loadPdf, closePdf } from './pdfcore.js';
import { invoiceDate, invoiceAmount } from './invoices.js';

// ---------------------------------------------------------------------------------
// Zahlen & Formate
// ---------------------------------------------------------------------------------
// Beträge: 1.234,56 · 1 234,56 · 1234,56 · 1,234.56 · 1234.56 (auch negativ, Gutschriften)
const NUM = String.raw`-?\d{1,3}(?:[.   ']\d{3})+,\d{2}(?!\d)|-?\d+,\d{2}(?!\d)|-?\d{1,3}(?:,\d{3})+\.\d{2}(?!\d)|-?\d+\.\d{2}(?!\d)`;
const toNum = s => {
  s = String(s).trim();
  const v = /,\d{2}$/.test(s) ? +s.replace(/[.\s  ']/g, '').replace(',', '.') : +s.replace(/[,\s']/g, '');
  return Number.isFinite(v) ? v : null;
};
const r2 = v => v == null ? null : Math.round(v * 100) / 100;
const pad = n => String(n).padStart(2, '0');
const fmtD = dt => dt ? `${pad(dt.getDate())}.${pad(dt.getMonth() + 1)}.${dt.getFullYear()}` : '';
const iso = dt => dt ? `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}` : '';
const fromIso = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const fmtN = v => v == null ? '' : v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtRate = r => r == null ? '' : String(r).replace('.', ',');
const SYM = { EUR: '€', USD: '$', GBP: '£', CHF: 'CHF' };
const money = (v, cur = 'EUR') => v == null ? '–' : `${fmtN(v)} ${SYM[cur] || cur}`;
/** Eingabe aus der Tabelle: „1.234,56 €“, „12,5“, „-3“ → Zahl */
export function parseInput(s) {
  s = String(s || '').replace(/[€$£%]|eur|chf|usd|gbp/gi, '').replace(/\s/g, '');
  if (!s) return null;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) || s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const v = +s;
  return Number.isFinite(v) ? v : null;
}

// ---------------------------------------------------------------------------------
// Erkennung (reine Textfunktionen)
// ---------------------------------------------------------------------------------
const RATES = [0, 2.5, 3.7, 5, 5.5, 7, 7.7, 8.1, 10, 13, 16, 19, 20, 21, 22, 23, 25];
const snapRate = r => { const k = RATES.reduce((a, b) => Math.abs(b - r) < Math.abs(a - r) ? b : a); return Math.abs(k - r) <= 0.6 ? k : null; };
const VAT_W = String.raw`(?:mwst|mw\.\s?-?st|mehrwertsteuer|ust|umsatzsteuer|vat|tva|iva|btw|tax)`;

/** Beschrifteter Betrag: alle Treffer { v, w, i } (w = Gewicht der Beschriftung) */
function labeled(flat, list, last = false) {
  const out = [];
  for (const [src, w] of list) {
    const re = new RegExp(String.raw`(?:${src})[^\d\n]{0,40}?(${NUM})`, 'gi');
    let m;
    while ((m = re.exec(flat))) {
      const between = m[0].slice(0, m[0].length - m[1].length);
      if (/%/.test(between)) continue;
      let s = m[1];
      // „Gesamtpreis  42,01 €  49,99 €“ (Netto · Brutto in einer Zeile): beim Brutto zählt der letzte Betrag
      if (last) {
        const tail = flat.slice(m.index + m[0].length).split('\n')[0];
        const more = new RegExp(String.raw`^(?:\s*(?:€|eur|euro)?\s+(${NUM}))+`, 'i').exec(tail);
        if (more) s = more[1];
      }
      const v = toNum(s);
      if (v != null && Math.abs(v) < 1e7) out.push({ v, w, i: m.index });
    }
  }
  return out;
}
/** Summen als Tabelle: Kopfzeile „USt. %  Zwischensumme  MwSt.  Gesamt“, darunter die Werte (je Steuersatz eine Zeile) */
function tableTotals(lines) {
  const out = { net: null, vat: null, gross: null, rates: [] };
  const kind = h => {
    h = h.toLowerCase();
    const tax = new RegExp(VAT_W, 'i').test(h) || /steuer/.test(h);
    if (/%|satz|rate/.test(h) && tax) return 'rate';
    if (/netto|zwischensumme|subtotal|\bnet\b|warenwert/.test(h)) return 'net';
    if (tax) return 'vat';
    if (/brutto|gesamt|total|summe|rechnungsbetrag|endbetrag|betrag/.test(h)) return 'gross';
    return '';
  };
  for (let k = 0; k < lines.length - 1; k++) {
    const head = lines[k].split(/\s{2,}/).map(kind);
    if (head.filter(Boolean).length < 2 || !head.some(h => h === 'vat' || h === 'rate')) continue;
    const sums = { net: 0, vat: 0, gross: 0 }, seen = { net: 0, vat: 0, gross: 0 }, rates = [];
    for (let j = k + 1; j < lines.length; j++) {
      const vals = lines[j].split(/\s{2,}/);
      if (vals.length !== head.length) break;
      let hit = 0, noRate = false;
      const row = {};
      vals.forEach((v, c) => {
        const h = head[c];
        if (h === 'rate') { const m = /(\d{1,2}(?:[.,]\d{1,2})?)\s?%/.exec(v); const r = m && snapRate(parseFloat(m[1].replace(',', '.'))); if (r != null) { row.rate = r; hit++; } else noRate = true; }
        else if (h) { const m = new RegExp(NUM).exec(v); if (m) { row[h] = toNum(m[0]); hit++; } }
      });
      if (hit < 2 || noRate) break;      // Summenzeile ohne Satz („Gesamtbetrag …“) nicht doppelt zählen
      // Zeile übernehmen
      for (const h of ['net', 'vat', 'gross']) if (row[h] != null) { sums[h] += row[h]; seen[h]++; }
      if (row.rate != null) rates.push(row.rate);
    }
    if (seen.vat + seen.net + seen.gross < 2) continue;
    for (const h of ['net', 'vat', 'gross']) if (seen[h]) out[h] = r2(sums[h]);
    out.rates = [...new Set(rates)];
    return out;
  }
  return out;
}

const pick = c => c.length ? c.reduce((a, b) => b.w > a.w || (b.w === a.w && Math.abs(b.v) > Math.abs(a.v)) ? b : a).v : null;

const NET_L = [
  [String.raw`netto-?\s?betrag|netto-?\s?summe|summe\s+netto|gesamt\s*netto|netto\s*gesamt|gesamtbetrag\s+netto|rechnungsbetrag\s+netto|warenwert\s+netto|betrag\s+netto|nettowert|net\s+(?:amount|total)|total\s+net|total\s+excl\.?\s*(?:vat|tax)|summe\s+exkl\.?|gesamt\s+exkl\.?`, 3],
  [String.raw`zwischensumme|subtotal|sub-total`, 2],
  [String.raw`\bnetto\b|\bnet\b`, 1],
];
const GROSS_L = [
  [String.raw`gesamtbetrag(?:\s+brutto)?|rechnungsbetrag|endbetrag|endsumme|brutto-?\s?betrag|brutto-?\s?summe|summe\s*\(?brutto\)?|gesamt\s*brutto|brutto\s*gesamt|zu\s+zahlende?r?\s+betrag|zahlbetrag|zu\s+zahlen|gesamtsumme|amount\s+due|grand\s+total|order\s+total|invoice\s+total|total\s+amount|total\s+incl\.?\s*(?:vat|tax)|summe\s+inkl\.?|gesamt\s+inkl\.?|gesamtpreis`, 3],
  [String.raw`\bbrutto\b|\btotal\b|\bgesamt\b|\bsumme\b|\bbetrag\b|\bbar\b|\bec-?karte\b|\bkartenzahlung\b`, 1],
];

/** MwSt.: { rates: [..], vat, kind } */
function findVat(flat) {
  const pairs = [], rates = new Set(), amounts = [];
  const add = (r, v) => {
    const rate = snapRate(parseFloat(String(r).replace(',', '.')));
    if (rate == null) return;
    rates.add(rate);
    if (v != null && !pairs.some(p => p.r === rate && Math.abs(p.v - v) < 0.005)) pairs.push({ r: rate, v });
  };
  let m;
  // „19 % MwSt. 3,19 €“ · „MwSt. 19 %: 3,19“ · „USt 19% auf 16,81 = 3,19“
  const reA = new RegExp(String.raw`${VAT_W}\.?[^\d\n%]{0,20}?(\d{1,2}(?:[.,]\d{1,2})?)\s?%([^\d\n]{0,30}?(${NUM}))?(?:[^\d\n]{0,12}?(${NUM}))?`, 'gi');
  while ((m = reA.exec(flat))) {
    // „auf 16,81 = 3,19“: zwei Beträge → der kleinere ist die Steuer
    let v = m[3] ? toNum(m[3]) : null;
    if (m[4] != null && v != null) { const v2 = toNum(m[4]); if (v2 != null && Math.abs(v2) < Math.abs(v)) v = v2; }
    add(m[1], v);
  }
  const reB = new RegExp(String.raw`(\d{1,2}(?:[.,]\d{1,2})?)\s?%\s*(?:inkl\.?\s*|enth\.?\s*|enthaltene\s+)?${VAT_W}\.?(?:[^\d\n%]{0,30}?(${NUM}))?`, 'gi');
  while ((m = reB.exec(flat))) add(m[1], m[2] ? toNum(m[2]) : null);
  // Betrag ohne Satz: „MwSt.: 3,19 €“ · „enthaltene Umsatzsteuer 3,19“
  const reC = new RegExp(String.raw`${VAT_W}\.?(?:-?betrag)?[^\d\n%]{0,30}?(${NUM})`, 'gi');
  while ((m = reC.exec(flat))) { const v = toNum(m[1]); if (v != null) amounts.push(v); }
  const exempt = /§\s?19\s?(abs\.?\s?1\s?)?ustg|kleinunternehmer|ohne\s+(ausweis\s+der\s+)?(mwst|mehrwertsteuer|umsatzsteuer)|umsatzsteuerfrei|steuerfreie?\s+(innergemeinschaftliche|ausfuhr)|reverse[\s-]charge|steuerschuldnerschaft\s+des\s+leistungsempf/i.test(flat);
  const rl = [...rates].filter(r => r > 0).sort((a, b) => b - a);
  let vat = null;
  if (pairs.some(p => p.r > 0)) {
    // je Satz den größten Betrag (Summenzeile statt Einzelpositionen), Sätze addieren
    const by = new Map();
    for (const p of pairs) if (p.r > 0 && (!by.has(p.r) || Math.abs(p.v) > Math.abs(by.get(p.r)))) by.set(p.r, p.v);
    vat = r2([...by.values()].reduce((a, b) => a + b, 0));
  } else if (amounts.length) vat = Math.max(...amounts);
  if (!rl.length && exempt) return { rates: [0], vat: vat ?? 0, kind: 'frei' };
  return { rates: rl.length ? rl : rates.has(0) ? [0] : [], vat, kind: '' };
}

/** Rechnungsnummer */
const NO_L = String.raw`(?:rechnungs?-?\s?(?:nummer|nr\.?|no\.?)|rechnung\s+(?:nr\.?|nummer|no\.?|#)|re\.?\s?-?\s?nr\.?|rg\.?\s?-?\s?nr\.?|beleg-?\s?(?:nummer|nr\.?)|invoice\s*(?:number|no\.?|nr\.?|#|id)|bon-?\s?(?:nummer|nr\.?)|quittungs?-?\s?(?:nummer|nr\.?)|gutschrifts?-?\s?(?:nummer|nr\.?)|faktura-?\s?(?:nummer|nr\.?)|document\s+(?:no\.?|number))`;
const TOKEN = String.raw`[A-Z0-9][A-Z0-9\-\/._]{1,30}`;
const okNo = t => !!t && /\d/.test(t) && t.replace(/\D/g, '').length >= 2 && !/^\d{1,2}[./]\d{1,2}[./]\d{2,4}$/.test(t) && !/^\d{4}-\d{2}-\d{2}$/.test(t) && !/,\d{2}$/.test(t);
const cleanNo = t => t.replace(/[.\-/_]+$/, '');
function findNumber(lines) {
  const reL = new RegExp(NO_L, 'i');
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k], m = reL.exec(line);
    if (!m) continue;
    // gleiche Zeile: „Rechnungsnummer: RE-2026-0012“
    const rest = line.slice(m.index + m[0].length).replace(/^[\s:#.\-–]*/, '');
    const t = new RegExp('^' + TOKEN, 'i').exec(rest)?.[0];
    if (okNo(t)) return cleanNo(t);
    // Tabellenkopf: „Rechnungsnummer  Kundennummer  Datum“ / darunter die Werte in derselben Spalte
    const next = lines[k + 1];
    if (next) {
      const head = line.split(/\s{2,}/), vals = next.split(/\s{2,}/);
      const col = head.findIndex(h => reL.test(h));
      if (col >= 0 && head.length === vals.length) { const v = vals[col].trim().split(/\s+/)[0]; if (okNo(v)) return cleanNo(v); }
      const t2 = new RegExp('^' + TOKEN, 'i').exec(next.trim())?.[0];
      if (okNo(t2) && !/^\d{1,2}[./]/.test(t2)) return cleanNo(t2);
    }
  }
  const m = /\brechnung\s+([A-Z]{0,4}[-/]?\d[\dA-Z\-/]{3,24})\b/i.exec(lines.join('\n'));
  return m && okNo(m[1]) ? cleanNo(m[1]) : '';
}

/** Aussteller / Firma */
const LEGAL = /(?:^|[\s,])(?:GmbH(?:\s?&\s?Co\.?\s?KG)?|gGmbH|AG|UG(?:\s?\(haftungsbeschränkt\))?|KGaA|KG|OHG|e\.\s?K\.|e\.\s?Kfm\.|e\.\s?Kfr\.|GbR|PartG|Ltd\.?|Limited|Inc\.?|LLC|Corp\.?|SE|S\.\s?à\s?r\.\s?l\.?|S\.?a\.?r\.?l\.?|B\.\s?V\.|N\.\s?V\.|S\.\s?L\.|S\.\s?A\.|S\.\s?p\.\s?A\.|Sp\.\s?z\s?o\.\s?o\.|A\/S|AB|Oy|e\.\s?V\.)(?=$|[\s,.·|•)])/;
const BRANDS = [
  [/amazon/i, 'Amazon'], [/\bebay\b/i, 'eBay'], [/\bapple\b/i, 'Apple'], [/telekom/i, 'Telekom'], [/vodafone/i, 'Vodafone'], [/telef[oó]nica|\bo2\b/i, 'Telefónica o2'],
  [/\b1&1\b/i, '1&1'], [/ionos/i, 'IONOS'], [/\bikea\b/i, 'IKEA'], [/media\s?markt/i, 'MediaMarkt'], [/\bsaturn\b/i, 'Saturn'], [/\bconrad\b/i, 'Conrad'],
  [/reichelt/i, 'reichelt'], [/mobilesentrix/i, 'MobileSentrix'], [/\bw[üu]rth\b/i, 'Würth'], [/\baral\b/i, 'Aral'], [/\bshell\b/i, 'Shell'], [/\besso\b/i, 'Esso'],
  [/\bdhl\b/i, 'DHL'], [/deutsche\s+post/i, 'Deutsche Post'], [/\bhermes\b/i, 'Hermes'], [/\bdpd\b/i, 'DPD'], [/\bgls\b/i, 'GLS'], [/\bups\b/i, 'UPS'],
  [/\bobi\b/i, 'OBI'], [/hornbach/i, 'Hornbach'], [/\btoom\b/i, 'toom'], [/\bbauhaus\b/i, 'Bauhaus'], [/\brewe\b/i, 'REWE'], [/\bedeka\b/i, 'EDEKA'],
  [/\blidl\b/i, 'Lidl'], [/\baldi\b/i, 'ALDI'], [/\bdm-drogerie|\bdm\s+drogerie/i, 'dm'], [/\brossmann\b/i, 'Rossmann'], [/notebooksbilliger/i, 'notebooksbilliger'],
  [/cyberport/i, 'Cyberport'], [/alternate/i, 'ALTERNATE'], [/\botto\b/i, 'OTTO'], [/\bzalando\b/i, 'Zalando'], [/aliexpress/i, 'AliExpress'], [/\btemu\b/i, 'Temu'],
];
const FREEMAIL = /^(gmail|googlemail|web|gmx|t-online|outlook|hotmail|live|icloud|me|mac|yahoo|aol|freenet|posteo|mailbox|protonmail|proton)$/i;
const NOT_NAME = /rechnung|invoice|quittung|beleg|gutschrift|lieferschein|seite|page|datum|kunde|bestell|auftrag|angebot|kassenbon|steuer|ust|mwst|tel\.?|fax|e-?mail|www\.|http|iban|bic|konto|bank|^\d|^[^a-zäöü]*$/i;
const tidy = s => s.replace(/^(absender|von|from|verkäufer|verkauft\s+von|sold\s+by|rechnungssteller|anbieter|lieferant)\s*:?\s*/i, '').replace(/[\s,;:·|•\-–]+$/, '').replace(/\s{2,}/g, ' ').trim();

export function findIssuer(lines, skip = []) {
  const bad = s => skip.some(k => k && s.toLowerCase().includes(k));
  // 1) Firmenname mit Rechtsform – wer öfter vorkommt (Absenderzeile + Fußzeile) und weiter oben steht, gewinnt
  const cand = new Map();
  lines.forEach((line, i) => {
    for (const seg of line.split(/\s{2,}|\s[·|•–]\s|\s-\s|,\s|;\s/)) {
      if (!LEGAL.test(seg) || seg.length > 80) continue;
      const name = tidy(seg);
      if (name.length < 3 || bad(name) || /^(gmbh|ag|ug|kg|se|ltd)\b/i.test(name)) continue;
      const key = name.toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
      const c = cand.get(key) || { name, n: 0, first: i };
      c.n++; cand.set(key, c);
    }
  });
  if (cand.size) {
    const best = [...cand.values()].sort((a, b) => (b.n * 2 - b.first / 15) - (a.n * 2 - a.first / 15))[0];
    return { name: best.name, sure: true };
  }
  const all = lines.join('\n');
  // 2) bekannte Händler
  for (const [re, name] of BRANDS) if (re.test(all) && !bad(name)) return { name, sure: true };
  // 3) Briefkopf: erste sinnvolle Zeile ganz oben
  const top = topLine(lines.slice(0, 3), bad);
  if (top) return { name: top, sure: false };
  // 4) Webadresse / E-Mail-Domain
  const dm = /(?:www\.|@)([a-z0-9-]{2,40})\.(?:de|com|eu|at|ch|net|org|shop|store|info|biz|co\.uk|nl|fr|it|es|pl)\b/gi;
  let m;
  while ((m = dm.exec(all))) if (!FREEMAIL.test(m[1]) && !bad(m[1])) return { name: m[1].charAt(0).toUpperCase() + m[1].slice(1), sure: false };
  // 5) erste sinnvolle Zeile weiter unten
  return { name: topLine(lines.slice(3, 12), bad), sure: false };
}
function topLine(lines, bad) {
  for (const line of lines) {
    const s = tidy(line.split(/\s{2,}/)[0] || '');
    if (s.length >= 3 && s.length <= 50 && /[a-zäöü]{3}/i.test(s) && !NOT_NAME.test(s) && !/\d{5}/.test(s) && !bad(s)) return s;
  }
  return '';
}

function findCurrency(flat) {
  const c = { EUR: (flat.match(/€|\bEUR\b|\bEuro\b/gi) || []).length, USD: (flat.match(/\$|\bUSD\b/g) || []).length, GBP: (flat.match(/£|\bGBP\b/g) || []).length, CHF: (flat.match(/\bCHF\b|\bSFr\.?/g) || []).length };
  const best = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  return best[1] > c.EUR ? best[0] : 'EUR';
}

/** Netto/MwSt./Brutto gegenseitig ergänzen und prüfen. Gibt { net, vat, gross, rate, rates, calc:Set, warn } zurück */
export function reconcile({ net, vat, gross, rates = [] }) {
  const calc = new Set();
  let rate = rates.length === 1 ? rates[0] : null;
  if (gross == null && net != null && vat != null) { gross = r2(net + vat); calc.add('gross'); }
  if (net == null && gross != null && vat != null) { net = r2(gross - vat); calc.add('net'); }
  if (vat == null && gross != null && net != null && gross >= net) { vat = r2(gross - net); calc.add('vat'); }
  if (rate == null && !rates.length && net && vat != null) { rate = snapRate(vat / net * 100); if (rate != null) { rates = [rate]; calc.add('rate'); } }
  if (rate != null) {
    const k = rate / 100;
    if (gross != null && net == null && vat == null) { net = r2(gross / (1 + k)); vat = r2(gross - net); calc.add('net'); calc.add('vat'); }
    else if (net != null && gross == null && vat == null) { vat = r2(net * k); gross = r2(net + vat); calc.add('vat'); calc.add('gross'); }
    else if (vat != null && net == null && gross == null && k) { net = r2(vat / k); gross = r2(net + vat); calc.add('net'); calc.add('gross'); }
  }
  // Netto/Brutto vertauscht (z. B. „Netto“ in einer Fußnote)?
  if (net != null && gross != null && net > gross && gross > 0) { [net, gross] = [gross, net]; }
  const warn = net != null && vat != null && gross != null && Math.abs(net + vat - gross) > 0.05;
  return { net, vat, gross, rate, rates, calc, warn };
}

/** Text einer Rechnung → Felder */
export function parseInvoice(text, name = '', skip = []) {
  const lines = String(text || '').split(/\n/).map(l => l.replace(/[\t ]/g, ' ').replace(/\s+$/, '')).filter(l => l.trim());
  const flat = lines.map(l => l.replace(/\s+/g, ' ').trim()).join('\n');
  const one = flat.replace(/\n/g, ' ');
  const dt = invoiceDate(one, name);
  const v = findVat(flat), tt = tableTotals(lines);
  if (v.vat == null && tt.vat != null) v.vat = tt.vat;
  if (!v.rates.length && tt.rates.length) v.rates = tt.rates.filter(r => r > 0).sort((a, b) => b - a);
  let gross = pick(labeled(flat, GROSS_L, true)) ?? tt.gross;
  if (gross == null) gross = invoiceAmount(one);
  const net = pick(labeled(flat, NET_L)) ?? tt.net;
  const iss = findIssuer(lines, skip);
  const r = reconcile({ net, vat: v.vat, gross, rates: v.rates });
  return {
    date: dt?.date || null, dateSure: (dt?.score ?? 0) >= 3,
    issuer: iss.name, issuerSure: iss.sure,
    no: findNumber(lines),
    net: r.net, vat: r.vat, gross: r.gross,
    rate: r.rate, rates: r.rates, exempt: v.kind === 'frei',
    cur: findCurrency(one),
    calc: r.calc, warn: r.warn,
  };
}

// ---------------------------------------------------------------------------------
// Text aus der PDF (pdf.js) – Zeilen mit Spaltenabständen
// ---------------------------------------------------------------------------------
async function pageLines(page) {
  const tc = await page.getTextContent();
  const it = tc.items.filter(x => x.str && x.str.trim()).map(x => ({ s: x.str, x: x.transform[4], y: x.transform[5], w: x.width || 0, h: Math.abs(x.transform[3]) || Math.abs(x.transform[0]) || 10 }));
  it.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const t of it) {
    const row = rows.find(r => Math.abs(r.y - t.y) < Math.max(2, Math.min(r.h, t.h) * 0.45));
    if (row) row.items.push(t); else rows.push({ y: t.y, h: t.h, items: [t] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map(r => {
    r.items.sort((a, b) => a.x - b.x);
    let s = '', end = null;
    for (const t of r.items) {
      if (end != null) { const gap = t.x - end; s += gap > t.h * 1.4 ? '   ' : gap > t.h * 0.15 && !/\s$/.test(s) && !/^\s/.test(t.s) ? ' ' : ''; }
      s += t.s; end = t.x + t.w;
    }
    return s;
  });
}

// ---------------------------------------------------------------------------------
// Ablauf
// ---------------------------------------------------------------------------------
const MAX_PAGES = 3;            // Kopf + Summen stehen fast immer auf den ersten Seiten …
const MIN_CHARS = 40;           // … weniger Text auf Seite 1 → Scan → Texterkennung
const skipList = () => { const s = settings.get('radarSkip'); return Array.isArray(s) ? s : []; };

export async function radarTool({ docs = null, ctx }) {
  if (docs?.length) return run(docs, ctx);
  pickSheet(ctx);
}

// ----- 1) Auswahl: Dateien, ganze Ordner, Import -----
async function pickSheet(ctx) {
  const docs = (await ctx.allDocs()).filter(d => !d.type || d.type === 'pdf' || /\.pdf$/i.test(d.name) || d.pages);
  const folders = (await db.all('assets')).filter(a => a.kind === 'folder');
  const byId = new Map(folders.map(f => [f.id, f]));
  const path = f => { const p = []; let x = f, n = 0; while (x && n++ < 8) { p.unshift(x.name); x = byId.get(x.parent); } return p.join(' › '); };
  const inside = (fid, id) => { let x = byId.get(fid), n = 0; while (x && n++ < 12) { if (x.id === id) return true; x = byId.get(x.parent); } return false; };
  const fdocs = new Map(folders.map(f => [f.id, docs.filter(d => d.folder && inside(d.folder, f.id))]));
  const fl = folders.filter(f => fdocs.get(f.id).length).map(f => ({ f, path: path(f) })).sort((a, b) => a.path.localeCompare(b.path, 'de'));
  const sel = new Set();
  sheet({
    title: 'Rechnungs-Radar',
    html: `<div class="rr">
      <p class="rr-intro">Wähle Rechnungen und Belege – Nibvion liest Datum, Firma, Rechnungsnummer, Netto, MwSt. und Brutto aus und erstellt daraus eine <b>Excel-</b> oder <b>CSV-Datei</b>. Alles bleibt auf dem iPhone.</p>
      <div class="menu" style="margin-bottom:12px"><button class="row" data-imp><span class="row-ic c-red">${icon('filePlus')}</span><span class="row-main"><span class="row-title">Belege importieren</span><span class="row-sub">PDFs, Belegfotos oder ZIP aus „Dateien“</span></span>${icon('chevronRight')}</button></div>
      ${fl.length ? `<div class="lbl" style="margin-top:0">Ganzer Ordner</div><div class="rr-folders no-swipe">${fl.map(({ f, path }) => `<button class="rr-chip" data-f="${f.id}">${icon('folder')}<span>${esc(path)}</span><em>${fdocs.get(f.id).length}</em></button>`).join('')}</div>` : ''}
      ${docs.length ? `<div class="rr-lh"><div class="lbl" style="margin:0">Meine Dateien</div><button class="rr-all" data-all>Alle wählen</button></div>
      <div class="menu rr-list">${docs.map(d => `<button class="row rr-it" data-id="${d.id}"><span class="doc-thumb" style="width:30px;height:40px;background-image:url('${d.thumb || ''}')"></span><span class="row-main"><span class="row-title rr-nm">${esc(d.name)}</span><span class="row-sub">${d.folder && byId.get(d.folder) ? esc(path(byId.get(d.folder))) : 'Dateien'}${d.pages ? ` · ${d.pages} ${d.pages === 1 ? 'Seite' : 'Seiten'}` : ''}</span></span><span class="rr-ck">${icon('check')}</span></button>`).join('')}</div>`
      : `<p class="rr-intro">Noch keine PDFs in Nibvion – importiere oben deine Belege.</p>`}
      <div class="rr-go"><button class="btn primary" data-go disabled>${icon('radar')} <span data-gl>Belege wählen</span></button></div>
    </div>`,
    onMount(el, api) {
      const paint = () => {
        el.querySelectorAll('.rr-it').forEach(b => b.classList.toggle('on', sel.has(b.dataset.id)));
        el.querySelectorAll('[data-f]').forEach(b => { const ds = fdocs.get(b.dataset.f); b.classList.toggle('on', ds.length > 0 && ds.every(d => sel.has(d.id))); });
        const n = sel.size, go = el.querySelector('[data-go]');
        go.disabled = !n;
        el.querySelector('[data-gl]').textContent = n ? `${n} ${n === 1 ? 'Beleg' : 'Belege'} auswerten` : 'Belege wählen';
        const all = el.querySelector('[data-all]');
        if (all) all.textContent = n === docs.length ? 'Keine' : 'Alle wählen';
      };
      el.querySelectorAll('.rr-it').forEach(b => b.onclick = () => { const id = b.dataset.id; sel.has(id) ? sel.delete(id) : sel.add(id); haptic(); paint(); });
      el.querySelectorAll('[data-f]').forEach(b => b.onclick = () => {
        const ds = fdocs.get(b.dataset.f), on = ds.every(d => sel.has(d.id));
        ds.forEach(d => on ? sel.delete(d.id) : sel.add(d.id)); haptic(); paint();
        if (!on) el.querySelector(`.rr-it[data-id="${ds[0].id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
      el.querySelector('[data-all]')?.addEventListener('click', () => { const none = sel.size === docs.length; sel.clear(); if (!none) docs.forEach(d => sel.add(d.id)); haptic(); paint(); });
      el.querySelector('[data-imp]').onclick = async () => {
        // Dateiauswahl muss direkt im Tipp starten (iOS)
        const got = await ctx.importPicked();
        if (!got?.length) return;
        api.close();
        const chosen = docs.filter(d => sel.has(d.id));
        run([...chosen, ...got.filter(g => !sel.has(g.id))], ctx);
      };
      el.querySelector('[data-go]').onclick = () => {
        const chosen = docs.filter(d => sel.has(d.id));
        if (!chosen.length) return;
        api.close(); run(chosen, ctx);
      };
      paint();
    },
  });
}

// ----- 2) Auswerten mit Live-Fortschritt, danach 3) Tabelle -----
function run(docs, ctx) {
  const rows = [];
  let stop = false, ocr = null;
  sheet({
    title: 'Rechnungs-Radar',
    html: `<div class="rr" data-host></div>`,
    onClose() { stop = true; ocr?.close(); ocr = null; },
    onMount(el, api) {
      const host = el.querySelector('[data-host]');
      host.innerHTML = `
        <div class="rr-run">
          <div class="rr-radar"><i></i><b data-pc>0</b></div>
          <p class="rr-status"><b data-st>Belege werden ausgewertet …</b><small data-sub>${docs.length} ${docs.length === 1 ? 'Beleg' : 'Belege'} · alles lokal auf dem Gerät</small></p>
          <div class="wf-prog"><div class="wf-bar"><i data-bar></i></div><span data-pct>0 %</span></div>
          <div class="bt-list rr-blist">${docs.map((d, i) => `<div class="bt-it" data-i="${i}"><span class="doc-thumb" style="width:30px;height:40px;background-image:url('${d.thumb || ''}')"></span><div><b>${esc(d.name)}</b><small data-m>wartet …</small></div><span class="wf-state"></span></div>`).join('')}</div>
        </div>`;
      const bar = host.querySelector('[data-bar]'), pct = host.querySelector('[data-pct]'), pc = host.querySelector('[data-pc]');
      const st = host.querySelector('[data-st]'), sub = host.querySelector('[data-sub]');
      const prog = f => { bar.style.transform = `scaleX(${f.toFixed(3)})`; pct.textContent = `${Math.round(f * 100)} %`; };
      const item = i => host.querySelector(`.bt-it[data-i="${i}"]`);
      (async () => {
        const skip = skipList();
        for (let i = 0; i < docs.length && !stop; i++) {
          const d = docs[i], it = item(i), msg = it.querySelector('[data-m]');
          it.classList.add('run'); msg.textContent = 'Text wird gelesen …';
          it.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          st.textContent = `Beleg ${i + 1} von ${docs.length}`;
          sub.textContent = d.name;
          prog(i / docs.length);
          let row;
          try {
            row = await analyzeDoc(d, ctx, skip, {
              onOcr: async () => {
                msg.textContent = 'Scan erkannt – Texterkennung …';
                st.textContent = `Beleg ${i + 1} von ${docs.length} · Texterkennung`;
                if (!ocr) { const { ocrReader } = await import('./ocr.js'); ocr = await ocrReader({ onProgress: f => prog((i + 0.2 + f * 0.8) / docs.length) }); }
                if (stop) throw new Error('stop');
                return ocr;
              },
            });
          } catch (e) {
            if (stop) break;
            console.warn(e);
            row = { d, file: d.name, err: true, cur: 'EUR', calc: new Set() };
          }
          rows.push(row);
          it.classList.remove('run');
          it.classList.add(row.err ? 'err' : 'ok');
          msg.textContent = row.err ? 'konnte nicht gelesen werden' : [row.gross != null ? money(row.gross, row.cur) : 'kein Betrag', row.issuer || null, row.ocr ? 'Texterkennung' : null].filter(Boolean).join(' · ');
          pc.textContent = String(i + 1);
        }
        ocr?.close(); ocr = null;
        if (stop || api.closed) return;
        prog(1); haptic();
        await new Promise(r => setTimeout(r, 380));
        if (api.closed) return;
        results(host, rows, api);
      })();
    },
  });
}

/** Eine PDF auswerten */
async function analyzeDoc(d, ctx, skip, { onOcr }) {
  const bytes = await ctx.docBytes(d);
  const pdf = await loadPdf(bytes);
  let text = '', usedOcr = false;
  try {
    const n = Math.min(pdf.numPages, MAX_PAGES), pages = [];
    for (let p = 1; p <= n; p++) { const pg = await pdf.getPage(p); pages.push((await pageLines(pg)).join('\n')); pg.cleanup(); }
    if ((pages[0] || '').replace(/\s/g, '').length < MIN_CHARS) {
      // Gescannter Beleg ohne Textebene: Seite 1 lokal per Tesseract lesen
      const reader = await onOcr();
      const canvas = await pageCanvas(pdf, 1);
      try { pages[0] = await reader.read(canvas); usedOcr = true; } finally { canvas.width = canvas.height = 0; }
    }
    text = pages.join('\n');
  } finally { closePdf(pdf); }
  const f = parseInvoice(text, d.name, skip);
  return { d, file: d.name, ...f, ocr: usedOcr, empty: !text.trim() };
}

async function pageCanvas(pdf, no) {
  const page = await pdf.getPage(no);
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: Math.min(2400 / Math.max(base.width, base.height), 4) });
  const c = document.createElement('canvas');
  c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: x, viewport: vp }).promise;
  page.cleanup();
  return c;
}

// ---------------------------------------------------------------------------------
// Ergebnis-Tabelle
// ---------------------------------------------------------------------------------
const COLS = [
  ['file', 'Datei'], ['date', 'Datum'], ['issuer', 'Aussteller'], ['no', 'Rechnungs-Nr.'],
  ['net', 'Netto', 1], ['rate', 'MwSt. %', 1], ['vat', 'MwSt.', 1], ['gross', 'Brutto', 1], ['cur', 'Währ.'],
];
const rateText = r => r.rates?.length > 1 ? r.rates.map(fmtRate).join(' / ') : fmtRate(r.rate);
const missing = (r, k) => k === 'date' ? !r.date : k === 'rate' ? !r.rates?.length : k === 'file' || k === 'cur' ? false : r[k] == null || r[k] === '';
const val = (r, k) => k === 'net' || k === 'vat' || k === 'gross' ? fmtN(r[k]) : k === 'rate' ? rateText(r) : k === 'date' ? fmtD(r.date) : r[k] || '';
const unsure = (r, k) => (k === 'date' && r.date && !r.dateSure) || (k === 'issuer' && r.issuer && !r.issuerSure) || ((k === 'net' || k === 'vat' || k === 'gross') && r.warn);

function totals(rows) {
  const by = new Map();
  for (const r of rows) {
    const t = by.get(r.cur) || { cur: r.cur, net: 0, vat: 0, gross: 0, n: 0 };
    t.net += r.net || 0; t.vat += r.vat || 0; t.gross += r.gross || 0; t.n++;
    by.set(r.cur, t);
  }
  return [...by.values()].map(t => ({ ...t, net: r2(t.net), vat: r2(t.vat), gross: r2(t.gross) })).sort((a, b) => (b.cur === 'EUR') - (a.cur === 'EUR') || b.n - a.n);
}

function results(host, rows, api) {
  const cell = (r, i, k, num) => {
    const cls = ['rr-c', num ? 'num' : '', missing(r, k) ? 'miss' : '', r.calc?.has(k) ? 'calc' : '', unsure(r, k) ? 'warn' : ''].filter(Boolean).join(' ');
    if (k === 'file') return `<th class="rr-c rr-file" scope="row"><div class="rr-fw"><span class="rr-th" style="background-image:url('${r.d.thumb || ''}')"></span><span class="rr-fn">${esc(r.file.replace(/\.pdf$/i, ''))}</span>${r.ocr ? `<i class="rr-tag">OCR</i>` : ''}</div></th>`;
    if (k === 'date') return `<td class="${cls}"><label class="rr-dl"><span>${r.date ? fmtD(r.date) : '–'}</span><input type="date" data-i="${i}" data-k="date" value="${iso(r.date)}" aria-label="Rechnungsdatum"></label></td>`;
    if (k === 'cur') return `<td class="${cls}"><select data-i="${i}" data-k="cur" aria-label="Währung">${['EUR', 'USD', 'GBP', 'CHF'].map(c => `<option${c === r.cur ? ' selected' : ''}>${c}</option>`).join('')}</select></td>`;
    const mode = num ? ` inputmode="decimal"` : '';
    return `<td class="${cls}"><input data-i="${i}" data-k="${k}" value="${esc(val(r, k))}" placeholder="–"${mode} autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-label="${COLS.find(c => c[0] === k)[1]}"></td>`;
  };
  const rowHtml = (r, i) => `<tr data-r="${i}" class="${r.err ? 'err' : ''}" style="--i:${Math.min(i, 14)}">${COLS.map(([k, , num]) => cell(r, i, k, num)).join('')}<td class="rr-x"><button data-del="${i}" aria-label="Zeile entfernen">${icon('x')}</button></td></tr>`;
  const foot = () => totals(rows.filter(r => !r.removed)).map((t, j) => `<tr><th class="rr-c rr-file" scope="row">${j ? '' : `<b>Summe</b>`}<small>${t.n} ${t.n === 1 ? 'Beleg' : 'Belege'}${totals(rows.filter(r => !r.removed)).length > 1 ? ` · ${t.cur}` : ''}</small></th><td></td><td></td><td></td>
      <td class="num">${fmtN(t.net)}</td><td></td><td class="num">${fmtN(t.vat)}</td><td class="num"><b>${fmtN(t.gross)}</b></td><td>${SYM[t.cur] || t.cur}</td><td></td></tr>`).join('');
  const live = () => rows.filter(r => !r.removed);
  const summary = () => {
    const L = live(), ocrN = L.filter(r => r.ocr).length, chk = L.filter(r => !r.err && (r.gross == null || !r.date || r.warn)).length, errN = L.filter(r => r.err).length;
    const t = totals(L)[0];
    return `<b>${L.length} ${L.length === 1 ? 'Beleg' : 'Belege'}</b>${t ? ` · ${money(t.gross, t.cur)} brutto` : ''}${ocrN ? ` · ${ocrN} per Texterkennung` : ''}${chk ? ` · <span class="inv-warn">${chk} bitte prüfen</span>` : ''}${errN ? ` · <span class="inv-warn">${errN} nicht lesbar</span>` : ''}`;
  };
  host.innerHTML = `
    <p class="inv-sum rr-sum" data-sum>${summary()}</p>
    <div class="rr-tw no-swipe">
      <table class="rr-t">
        <thead><tr>${COLS.map(([k, l, num]) => `<th class="${k === 'file' ? 'rr-file' : ''}${num ? ' num' : ''}" scope="col">${l}</th>`).join('')}<th></th></tr></thead>
        <tbody>${rows.map(rowHtml).join('')}</tbody>
        <tfoot data-foot>${foot()}</tfoot>
      </table>
    </div>
    <p class="rr-hint">${icon('edit')} Tippe einen Wert an, um ihn zu korrigieren · <span class="rr-lg miss">fehlt</span> <span class="rr-lg calc">berechnet</span> <span class="rr-lg warn">prüfen</span></p>
    <div class="rr-ex">
      <button class="btn primary" data-x="xlsx">${icon('excel')} Als Excel (.xlsx) exportieren</button>
      <button class="btn" data-x="csv">${icon('share')} Als CSV exportieren</button>
    </div>`;
  const tb = host.querySelector('tbody');
  const repaint = i => {
    const tr = tb.querySelector(`tr[data-r="${i}"]`);
    tr.outerHTML = rowHtml(rows[i], i);
    bindRow(tb.querySelector(`tr[data-r="${i}"]`));
    host.querySelector('[data-foot]').innerHTML = foot();
    host.querySelector('[data-sum]').innerHTML = summary();
  };
  const edit = (i, k, raw) => {
    const r = rows[i], before = r[k];
    r.calc = new Set(r.calc || []); r.calc.delete(k);
    if (k === 'date') { r.date = fromIso(raw); r.dateSure = !!r.date; }
    else if (k === 'cur') r.cur = raw;
    else if (k === 'issuer') {
      r.issuer = raw.trim(); r.issuerSure = true;
      // Eigene Firma (Empfänger) statt Aussteller erkannt? → künftig überspringen
      const words = s => new Set(String(s || '').toLowerCase().split(/[^a-z0-9äöüß]+/).filter(w => w.length >= 3));
      const a = words(before), b = words(r.issuer);
      if (before && r.issuer && LEGAL.test(before) && ![...a].some(w => b.has(w))) settings.set('radarSkip', [before.toLowerCase(), ...skipList().filter(s => s !== before.toLowerCase())].slice(0, 20));
    } else if (k === 'no') r.no = raw.trim();
    else if (k === 'rate') {
      const parts = String(raw).split(/[\/+;]/).map(parseInput).filter(v => v != null && v >= 0 && v < 100);
      r.rates = parts; r.rate = parts.length === 1 ? parts[0] : null;
      if (r.rate != null && r.gross != null) { r.net = r2(r.gross / (1 + r.rate / 100)); r.vat = r2(r.gross - r.net); r.calc.add('net'); r.calc.add('vat'); }
    } else {
      r[k] = r2(parseInput(raw));
      if (k === 'gross' && r.gross != null && r.rate != null) { r.net = r2(r.gross / (1 + r.rate / 100)); r.vat = r2(r.gross - r.net); r.calc.add('net'); r.calc.add('vat'); }
      if (k === 'net' && r.net != null && r.rate != null && r.gross == null) { r.vat = r2(r.net * r.rate / 100); r.gross = r2(r.net + r.vat); r.calc.add('vat'); r.calc.add('gross'); }
    }
    r.warn = r.net != null && r.vat != null && r.gross != null && Math.abs(r.net + r.vat - r.gross) > 0.05;
    haptic(); repaint(i);
  };
  const bindRow = tr => {
    tr.querySelectorAll('[data-k]').forEach(inp => {
      const i = +inp.dataset.i, k = inp.dataset.k;
      if (k === 'date' || k === 'cur') { inp.onchange = () => edit(i, k, inp.value); return; }
      inp.onfocus = () => { inp.closest('td').classList.add('on'); setTimeout(() => { try { inp.select(); } catch {} }, 30); };
      inp.onblur = () => { inp.closest('td')?.classList.remove('on'); if (inp.value !== val(rows[i], k)) edit(i, k, inp.value); };
      inp.onkeydown = e => { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = val(rows[i], k); inp.blur(); } };
    });
    tr.querySelector('[data-del]').onclick = () => {
      const i = +tr.dataset.r; rows[i].removed = true; haptic();
      tr.classList.add('out'); setTimeout(() => { tr.remove(); host.querySelector('[data-foot]').innerHTML = foot(); host.querySelector('[data-sum]').innerHTML = summary(); }, 260);
      if (!live().length) setTimeout(() => api.close(), 300);
    };
  };
  tb.querySelectorAll('tr').forEach(bindRow);
  host.querySelectorAll('[data-x]').forEach(b => b.onclick = async () => {
    document.activeElement?.blur?.();
    await new Promise(r => setTimeout(r, 0));          // offene Eingabe erst übernehmen
    haptic();
    const L = live();
    if (!L.length) return toast('Keine Belege in der Tabelle', true);
    b.disabled = true;
    try { b.dataset.x === 'xlsx' ? await exportXlsx(L) : await exportCsv(L); }
    catch (e) { console.error(e); toast('Export fehlgeschlagen', true); }
    finally { b.disabled = false; }
  });
}

// ---------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------
const today = () => iso(new Date());
const fileBase = () => `Rechnungs-Radar ${today()}`;
const HEAD = ['Dateiname', 'Rechnungsdatum', 'Aussteller / Firma', 'Rechnungsnummer', 'Netto', 'MwSt.-Satz', 'MwSt.-Betrag', 'Brutto', 'Währung'];
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const curFmt = cur => `#,##0.00 "${SYM[cur] || cur}";-#,##0.00 "${SYM[cur] || cur}"`;
const utcDate = dt => dt ? new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate())) : null;   // Excel-Datum ohne Zeitzonen-Versatz

async function share(bytes, name, type) {
  const { shareBytes } = await import('./editor.js');
  await shareBytes(bytes, name, type);
}

export async function buildXlsx(rows) {
  const { loadLib } = await import('./convert.js');
  try {
    await loadLib('exceljs.min.js');
    return await xlsxExcelJS(rows);
  } catch (e) {
    console.warn('ExcelJS → SheetJS', e);
    await loadLib('xlsx.core.min.js');
    return xlsxSheetJS(rows);
  }
}

async function xlsxExcelJS(rows) {
  const wb = new window.ExcelJS.Workbook();
  wb.creator = 'Nibvion'; wb.created = new Date();
  const ws = wb.addWorksheet('Belege', {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    headerFooter: { oddFooter: '&L&8Rechnungs-Radar · Nibvion&R&8Seite &P von &N' },
  });
  ws.columns = [
    { key: 'file', width: 34 }, { key: 'date', width: 15 }, { key: 'issuer', width: 30 }, { key: 'no', width: 20 },
    { key: 'net', width: 15 }, { key: 'rate', width: 11 }, { key: 'vat', width: 15 }, { key: 'gross', width: 15 }, { key: 'cur', width: 9 },
  ];
  const line = { style: 'thin', color: { argb: 'FFD9DCE1' } };
  const head = ws.addRow(HEAD);
  head.height = 24;
  head.eachCell((c, col) => {
    c.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2B2F36' } };
    c.alignment = { vertical: 'middle', horizontal: col >= 5 && col <= 8 ? 'right' : 'left' };
    c.border = { bottom: { style: 'medium', color: { argb: 'FFFF7A45' } } };
  });
  rows.forEach((r, i) => {
    const multi = r.rates?.length > 1;
    const row = ws.addRow({
      file: r.file, date: utcDate(r.date), issuer: r.issuer || null, no: r.no || null,
      net: r.net, rate: multi ? r.rates.map(v => fmtRate(v) + ' %').join(' / ') : r.rate != null ? r.rate / 100 : null,
      vat: r.vat, gross: r.gross, cur: r.cur,
    });
    row.font = { name: 'Arial', size: 10 };
    row.getCell('date').numFmt = 'dd.mm.yyyy';
    row.getCell('date').alignment = { horizontal: 'left' };
    for (const k of ['net', 'vat', 'gross']) row.getCell(k).numFmt = curFmt(r.cur);
    row.getCell('rate').numFmt = r.rate != null && r.rate % 1 ? '0.0%' : '0%';
    row.getCell('rate').alignment = { horizontal: 'right' };
    row.getCell('no').numFmt = '@';
    row.eachCell({ includeEmpty: true }, c => {
      c.border = { bottom: line };
      if (i % 2) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF6F7F9' } };
    });
  });
  const first = 2, last = rows.length + 1;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: last, column: 9 } };
  // SUMME-Zeile(n) – bei mehreren Währungen je Währung (SUMMEWENN)
  const tots = totals(rows);
  tots.forEach((t, j) => {
    const f = col => tots.length > 1 ? `SUMIF(I${first}:I${last},"${t.cur}",${col}${first}:${col}${last})` : `SUM(${col}${first}:${col}${last})`;
    const row = ws.addRow({
      file: tots.length > 1 ? `SUMME ${t.cur}` : 'SUMME', issuer: `${t.n} ${t.n === 1 ? 'Beleg' : 'Belege'}`,
      net: { formula: f('E'), result: t.net }, vat: { formula: f('G'), result: t.vat }, gross: { formula: f('H'), result: t.gross }, cur: t.cur,
    });
    row.height = 22;
    row.eachCell({ includeEmpty: true }, c => {
      c.font = { name: 'Arial', size: 10, bold: true };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEFE6' } };
      c.alignment = { vertical: 'middle', horizontal: c.alignment?.horizontal };
      if (!j) c.border = { top: { style: 'double', color: { argb: 'FF2B2F36' } } };
    });
    for (const k of ['net', 'vat', 'gross']) row.getCell(k).numFmt = curFmt(t.cur);
  });
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

function xlsxSheetJS(rows) {
  const X = window.XLSX;
  const aoa = [HEAD, ...rows.map(r => [r.file, r.date ? utcDate(r.date) : '', r.issuer || '', r.no || '', r.net ?? '', r.rates?.length > 1 ? r.rates.map(fmtRate).join(' / ') + ' %' : r.rate != null ? r.rate / 100 : '', r.vat ?? '', r.gross ?? '', r.cur])];
  const ws = X.utils.aoa_to_sheet(aoa, { cellDates: true });
  const last = rows.length + 1, s = last + 1;
  for (let i = 2; i <= last; i++) {
    for (const c of ['E', 'G', 'H']) if (ws[c + i] && ws[c + i].t === 'n') ws[c + i].z = '#,##0.00 "€"';
    if (ws['F' + i]?.t === 'n') ws['F' + i].z = '0%';
    if (ws['B' + i]?.t === 'd' || ws['B' + i]?.t === 'n') ws['B' + i].z = 'dd.mm.yyyy';
  }
  const t = totals(rows)[0] || { net: 0, vat: 0, gross: 0 };
  ws['A' + s] = { t: 's', v: 'SUMME' };
  for (const [c, v] of [['E', t.net], ['G', t.vat], ['H', t.gross]]) ws[c + s] = { t: 'n', v, f: `SUM(${c}2:${c}${last})`, z: '#,##0.00 "€"' };
  ws['!ref'] = `A1:I${s}`;
  ws['!cols'] = [34, 15, 30, 20, 15, 11, 15, 15, 9].map(wch => ({ wch }));
  ws['!autofilter'] = { ref: `A1:I${last}` };
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, ws, 'Belege');
  return new Uint8Array(X.write(wb, { bookType: 'xlsx', type: 'array' }));
}

async function exportXlsx(rows) {
  toast('Excel-Datei wird erstellt …');
  const bytes = await buildXlsx(rows);
  await share(bytes, `${fileBase()}.xlsx`, XLSX_MIME);
}

/** CSV für deutsche Buchhaltungsprogramme: UTF-8 (mit BOM), Semikolon, Dezimalkomma, TT.MM.JJJJ */
export function buildCsv(rows) {
  const q = v => { const s = String(v ?? ''); return /[;"\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const n = v => v == null ? '' : v.toFixed(2).replace('.', ',');
  const lines = [HEAD.map(q).join(';')];
  for (const r of rows) lines.push([r.file, fmtD(r.date), r.issuer || '', r.no || '', n(r.net), r.rates?.length > 1 ? r.rates.map(fmtRate).join('/') : fmtRate(r.rate), n(r.vat), n(r.gross), r.cur].map(q).join(';'));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

async function exportCsv(rows) {
  const bytes = new TextEncoder().encode(buildCsv(rows));
  await share(bytes, `${fileBase()}.csv`, 'text/csv');
}

// Für Tests/Debugging
export const _test = { pageLines, findNumber, findVat, labeled, NET_L, GROSS_L };
