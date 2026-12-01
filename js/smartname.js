// ================= Auto-Renamer: intelligente Dateinamen-Vorschläge =================
// Liest Seite 1 lokal (pdf.js-Textebene – bei OCR-Scans ist das der unsichtbare Tesseract-Text) und erkennt per
// Mustererkennung Dokumentdatum, Absender und Dokumenttyp → 3 antippbare Chips unter dem Namensfeld.
import { pageLines } from './reader.js';
import { cleanName, TYPES, LEGAL } from './titles.js';
import { esc, haptic } from './ui.js';
import { icon } from './icons.js';

const MONTHS = { januar: 1, jänner: 1, februar: 2, märz: 3, maerz: 3, april: 4, mai: 5, juni: 6, juli: 7, august: 8, september: 9, oktober: 10, november: 11, dezember: 12 };
const AUTH = /\b(Finanzamt|Bundesagentur für Arbeit|Agentur für Arbeit|Jobcenter|Amtsgericht|Landgericht|Landratsamt|Stadtverwaltung|Gemeindeverwaltung|Gemeinde|Stadtwerke|Stadt|Kreisverwaltung|Bürgeramt|Ordnungsamt|Zollamt|Hauptzollamt|Deutsche Rentenversicherung|Rentenversicherung|Krankenkasse|AOK|Techniker Krankenkasse|Barmer|DAK|IKK|Sparkasse|Volksbank|Raiffeisenbank|Commerzbank|Deutsche Bank|Postbank|ING|Allianz|HUK[-\s]?COBURG|HUK|ERGO|AXA|Generali|Telekom|Vodafone|Telefónica|O2|Amazon|PayPal)\b[\wäöüÄÖÜß\-]*(?:\s+[A-ZÄÖÜ][\wäöüß\-]+){0,2}/;
const pad = n => String(n).padStart(2, '0');
const valid = (y, m, d) => y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31;
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

/** Alle Datumsangaben im Text → [{ iso, idx }] (erkennt 01.12.2026, 1.12.26, 2026-12-01, 1. Dezember 2026, 01/12/2026) */
export function findDates(text) {
  const out = [];
  const add = (idx, y, m, d) => { y = +y; m = +m; d = +d; if (y < 100) y += 2000; if (valid(y, m, d)) out.push({ iso: iso(y, m, d), idx }); };
  for (const m of text.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) add(m.index, m[1], m[2], m[3]);
  for (const m of text.matchAll(/\b(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})\b/g)) add(m.index, m[3], m[2], m[1]);
  for (const m of text.matchAll(/\b(\d{1,2})\.?\s*(Januar|Jänner|Februar|März|Maerz|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\s+(\d{4})\b/gi)) add(m.index, m[3], MONTHS[m[2].toLowerCase()], m[1]);
  return out.sort((a, b) => a.idx - b.idx);
}
function pickDate(text) {
  const ds = findDates(text); if (!ds.length) return '';
  // Bevorzugt: Datum direkt hinter einem Schlüsselwort („Rechnungsdatum“, „Datum“, „vom“ …)
  const key = /(?:\w*datum|datum|date|vom|den|ausgestellt am|ausstellungsdatum)\s*[:.]?\s*$/i;
  const near = ds.find(d => key.test(text.slice(Math.max(0, d.idx - 24), d.idx)));
  return (near || ds[0]).iso;
}

/** Dokumenttyp: Treffer in Überschriften zählen stärker als im Fließtext */
function pickType(lines, full) {
  let best = null, score = 0;
  for (const t of TYPES) {
    const re = new RegExp(`\\b${t}\\b`, 'gi');
    let s = (full.match(re) || []).length;
    for (const l of lines.slice(0, 14)) if (re.test(l.text)) { s += 3; re.lastIndex = 0; }
    if (!s) continue;
    if (s > score) { best = t; score = s; }
  }
  if (!best) { // Zusammensetzungen wie „Steuerbescheid“, „Jahresrechnung“
    const m = full.match(/\b\w{3,}(bescheid|rechnung|vertrag|zeugnis|quittung|angebot)\b/i);
    if (m) best = m[1];
  }
  if (!best) return '';
  const map = { invoice: 'Rechnung', receipt: 'Quittung', offer: 'Angebot', gehaltsabrechnung: 'Gehaltsabrechnung' };
  const lbl = map[best.toLowerCase()] || best;
  return lbl[0].toUpperCase() + lbl.slice(1);
}

/** Absender: Firma mit Rechtsform → bekannte Behörde/Firma → größte Zeile im Briefkopf */
function pickSender(lines, h) {
  const txt = lines.map(l => l.text);
  const tidy = s => {
    s = s.split(/\s+[|·•]\s+|,\s+|\s+-\s+|\s{2,}/)[0].replace(/\(haftungsbeschränkt\)/i, '').replace(LEGAL, '').replace(/[\d]{4,}/g, '').replace(/\s+/g, ' ').trim();
    const w = s.split(' '); if (w.length > 3) s = w.slice(0, 3).join(' ');
    return cleanName(s);
  };
  const head = lines.filter(l => l.y < h * 0.35).map(l => l.text);
  const legal = [...head, ...txt].find(t => LEGAL.test(t) && t.length < 80 && !/Rechnung|Datum/i.test(t.replace(LEGAL, '')));
  if (legal) { const s = tidy(legal); if (s.length >= 2) return s; }
  for (const t of [...head, ...txt]) { const m = t.match(AUTH); if (m) return tidy(m[0]); }
  const cand = lines.filter(l => l.y < h * 0.22 && /[A-Za-zÄÖÜäöü]{3}/.test(l.text) && !/^\d/.test(l.text) && l.text.length < 40 && !TYPES.some(t => new RegExp(`^${t}\\b`, 'i').test(l.text)));
  if (!cand.length) return '';
  const top = cand.sort((a, b) => b.size - a.size || a.y - b.y)[0];
  return tidy(top.text);
}

const part = s => cleanName(s).replace(/\s+/g, '-').replace(/_+/g, '-');

/** Seite 1 analysieren → { date, sender, type, title } */
export async function analyzeFirstPage(pdf) {
  const { lines, h } = await pageLines(pdf, 1);
  if (!lines.length) return null;
  const full = lines.map(l => l.text).join('\n');
  const date = pickDate(full), type = pickType(lines, full), sender = pickSender(lines, h);
  // Haupttitel: größte Überschrift im oberen Teil
  const cand = lines.filter(l => l.y < h * 0.7 && /[A-Za-zÄÖÜäöü]{3}/.test(l.text) && !/^\d/.test(l.text) && l.text.length < 90);
  let title = '';
  if (cand.length) { const mx = Math.max(...cand.map(l => l.size)); title = cleanName(cand.filter(l => l.size >= mx * 0.95).sort((a, b) => a.y - b.y)[0].text); }
  return { date, sender, type, title };
}

/** Bis zu 3 Namensvorschläge (ohne .pdf) */
export async function smartNames(pdf, current = '') {
  const a = await analyzeFirstPage(pdf).catch(() => null);
  if (!a) return [];
  const { date, sender, type, title } = a;
  const out = [];
  const j = arr => arr.filter(Boolean).join('_');
  if ([date, sender, type].filter(Boolean).length >= 2) {
    out.push(j([date, sender && part(sender), type && part(type)]));
    out.push(j([sender && part(sender), type && part(type), date]));
  } else if (date || sender || type) {
    out.push(j([date, sender && part(sender), type && part(type)]));
  }
  if (title) out.push(title);
  const cur = cleanName(current.replace(/\.pdf$/i, ''));
  return [...new Set(out.map(s => s.replace(/_+/g, '_')).filter(s => s.length >= 3 && s !== cur))].slice(0, 3);
}

/** Chips unter einem Eingabefeld einblenden; Tipp übernimmt den Vorschlag. */
export function renderChips(host, input, names) {
  host.innerHTML = names.length
    ? `<div class="sm-label">${icon('sparkles')}<span>Vorschläge</span></div><div class="sm-chips">${names.map((s, i) => `<button type="button" class="sm-chip" data-s="${i}" style="animation-delay:${i * 60}ms"><span>${esc(s)}</span></button>`).join('')}</div>` : '';
  host.querySelectorAll('[data-s]').forEach(b => b.onclick = () => {
    haptic(); input.value = names[+b.dataset.s];
    host.querySelectorAll('.sm-chip').forEach(x => x.classList.toggle('on', x === b));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
