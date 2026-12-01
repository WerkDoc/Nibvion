// ================= Rechnungen nach Monat =================
// Händler-Rechnungen (eBay, Amazon, Großhändler …) importieren oder vorhandene PDFs auswählen –
// Nibvion liest lokal das Rechnungsdatum aus dem Text und legt jede PDF in einen Monatsordner:
//   „Ersatzteile 2026 · 01 Januar“, „Ersatzteile 2026 · 02 Februar“ …
// (Jahr + Monatsnummer vorne, damit die Ordner in der Liste richtig sortiert sind.)
//
// Datum: Kandidaten aus allen gängigen Schreibweisen (06.01.2026, 6.1.26, 2026-01-06, 6. Januar 2026,
// Jan 6, 2026). Gewichtet nach der Beschriftung davor: „Rechnungsdatum“ > Liefer-/Leistungsdatum >
// Bestell-/Zahlungsdatum > „Datum“. Fälligkeits-/Zahlungsziel-Daten zählen nicht. Ohne Text (Scan)
// kann die Texterkennung (OCR) nachhelfen. Vor dem Ablegen zeigt eine Prüfliste alles an –
// jedes Datum lässt sich dort korrigieren. Alles bleibt auf dem Gerät.
//
// monthSort({ docs?, files?, ctx })
//   ctx: { saveNewDoc(bytes, name) → id, ocrDoc(d, { quiet }), ensureIndex(d), renderFiles(), renderRecents() }

import { db, uid } from './db.js';
import { icon } from './icons.js';
import { sheet, toast, busy, haptic, esc } from './ui.js';
import { settings } from './settings.js';

export const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const MON = {
  jan: 1, januar: 1, january: 1, feb: 2, februar: 2, february: 2, mär: 3, maer: 3, märz: 3, maerz: 3, mar: 3, march: 3,
  apr: 4, april: 4, mai: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, okt: 10, oktober: 10, oct: 10, october: 10, nov: 11, november: 11, dez: 12, dezember: 12, dec: 12, december: 12,
};
const MON_RE = 'januar|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember|january|february|march|may|june|july|october|december|jan|feb|mär|mar|apr|jun|jul|aug|sept|sep|okt|oct|nov|dez|dec';

// Beschriftungen vor dem Datum (Gewicht)
const LABELS = [
  [/(rechnungs-?\s?datum|datum\s+der\s+rechnung|rechnung\s+vom|rg\.?-?\s?datum|re\.?-?\s?datum|invoice\s+date|date\s+of\s+invoice|invoice\s+issued|belegdatum|beleg-datum|ausstellungsdatum|ausgestellt\s+am|faktura-?datum|rechnungsdatum\/lieferdatum)\W{0,12}$/i, 10],
  [/(liefer-?\s?datum|leistungs-?\s?datum|liefer-\s?\/\s?leistungsdatum|leistungszeitraum|lieferdatum\/leistungsdatum|versand-?\s?datum|versendet\s+am|geliefert\s+am|delivery\s+date|ship(ping)?\s+date)\W{0,12}$/i, 6],
  [/(bestell-?\s?datum|bestellt\s+am|kauf-?\s?datum|gekauft\s+am|auftragsdatum|order\s+date|order\s+placed|zahlungs-?\s?datum|bezahlt\s+am|payment\s+date|paid\s+on|wurde\s+am)\W{0,12}$/i, 5],
  [/(datum|date|vom|am)\W{0,6}$/i, 3],
];
const BAD = /(fällig|faellig|zahlbar\s+bis|zahlungsziel|zu\s+zahlen\s+bis|due\s+date|payable|gültig\s+bis|gueltig|valid\s+until|geburt|mhd|garantie\s+bis|ablauf|expir|kündig|lieferung\s+bis|voraussichtlich|estimated)\W{0,30}$/i;

const valid = (y, m, d) => {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getMonth() !== m - 1) return null;
  if (dt.getTime() > Date.now() + 7 * 864e5) return null;        // Rechnungen liegen nicht in der Zukunft
  return dt;
};

/** Alle Datums-Kandidaten im Text mit Position */
function candidates(text) {
  const out = [];
  const add = (dt, i, len) => { if (dt) out.push({ dt, i, len }); };
  let m;
  const r1 = /(?<![\d.])(\d{1,2})\s?[./-]\s?(\d{1,2})\s?[./-]\s?(\d{4}|\d{2})(?![\d])/g;     // 06.01.2026 · 6.1.26 · 06/01/2026
  while ((m = r1.exec(text))) add(valid(+m[3], +m[2], +m[1]), m.index, m[0].length);
  const r2 = /(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)/g;                                          // 2026-01-06
  while ((m = r2.exec(text))) add(valid(+m[1], +m[2], +m[3]), m.index, m[0].length);
  const r3 = new RegExp(`(?<!\\d)(\\d{1,2})\\.?\\s*(${MON_RE})\\.?\\s*(\\d{4})`, 'gi');          // 6. Januar 2026
  while ((m = r3.exec(text))) add(valid(+m[3], MON[m[2].toLowerCase()], +m[1]), m.index, m[0].length);
  const r4 = new RegExp(`\\b(${MON_RE})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})`, 'gi');                // Jan 6, 2026
  while ((m = r4.exec(text))) add(valid(+m[3], MON[m[1].toLowerCase()], +m[2]), m.index, m[0].length);
  return out;
}

/** Rechnungsdatum finden: { date, score, how } oder null */
export function invoiceDate(text, name = '') {
  const t = String(text || '').replace(/\s+/g, ' ');
  let best = null;
  for (const c of candidates(t)) {
    const before = t.slice(Math.max(0, c.i - 60), c.i);
    if (BAD.test(before)) continue;
    let score = 1, how = 'Datum im Text';
    for (const [re, w] of LABELS) if (re.test(before)) { score = w; how = w >= 10 ? 'Rechnungsdatum' : w >= 6 ? 'Liefer-/Leistungsdatum' : w >= 5 ? 'Bestell-/Zahlungsdatum' : 'Datum'; break; }
    // Tabellenkopf: „Rechnungsnr. Rechnungsdatum Kundennr.“ und darunter die Werte – erstes Datum danach
    if (score < 7) {
      const far = t.slice(Math.max(0, c.i - 110), c.i), lab = far.search(/rechnungs-?\s?datum|invoice\s+date|belegdatum/i);
      if (lab >= 0 && !candidates(far.slice(lab)).length) { score = 7; how = 'Rechnungsdatum'; }
    }
    if (c.i < 2500) score += 0.5;                                     // Kopfbereich der ersten Seite
    if (!best || score > best.score || (score === best.score && c.i < best.i)) best = { date: c.dt, score, how, i: c.i };
  }
  // Dateiname: „Rechnung_2026-01-06.pdf“, „invoice-20260106“
  if (!best || best.score < 3) {
    const m = name.match(/(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})/) || name.match(/(\d{2})[-_.](\d{2})[-_.](20\d{2})/);
    const dt = m && (m[1].length === 4 ? valid(+m[1], +m[2], +m[3]) : valid(+m[3], +m[2], +m[1]));
    if (dt) best = { date: dt, score: 2.5, how: 'aus dem Dateinamen' };
  }
  return best;
}

/** Rechnungsbetrag (brutto), falls eindeutig beschriftet */
export function invoiceAmount(text) {
  const t = String(text || '').replace(/\s+/g, ' ');
  const re = /(gesamtbetrag|rechnungsbetrag|gesamtsumme|endbetrag|endsumme|summe\s*\(?brutto\)?|bruttobetrag|brutto\s*gesamt|gesamt\s*brutto|zu\s+zahlender\s+betrag|zahlbetrag|order\s+total|grand\s+total|total\s+amount|gesamtpreis|total|gesamt|summe)[^\d€]{0,40}?(€|eur)?\s?(\d{1,3}(?:[.\s']\d{3})*,\d{2}|\d+,\d{2}|\d{1,3}(?:,\d{3})*\.\d{2})\s?(€|eur)?/gi;
  let m, best = null;
  while ((m = re.exec(t))) {
    let s = m[3];
    const v = /,\d{2}$/.test(s) ? +s.replace(/[.\s']/g, '').replace(',', '.') : +s.replace(/,/g, '');
    if (!(v > 0 && v < 1e6)) continue;
    const strong = !/^(total|gesamt|summe)$/i.test(m[1]);
    // stärkere Beschriftung schlägt schwächere, sonst der größte Betrag (Brutto ≥ Netto)
    if (!best || strong > best.strong || (strong === best.strong && v > best.v)) best = { v, strong };
  }
  return best?.v ?? null;
}

const pad = n => String(n).padStart(2, '0');
const iso = dt => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
const fromIso = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const fmtD = dt => dt ? `${pad(dt.getDate())}.${pad(dt.getMonth() + 1)}.${dt.getFullYear()}` : '';
const eur = v => v.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
// Alte Form (bis v1.69): ein Ordner je Monat auf oberster Ebene – wird beim nächsten Ablegen umgezogen
export const monthFolderName = (prefix, dt) => `${prefix ? prefix.trim() + ' ' : ''}${dt.getFullYear()} · ${pad(dt.getMonth() + 1)} ${MONTHS[dt.getMonth()]}`;
// Neu: Jahresordner „Ersatzteile 2026“ mit Monatsordnern „01 Januar“ … darin
export const yearFolderName = (prefix, dt) => `${prefix ? prefix.trim() + ' ' : ''}${dt.getFullYear()}`;
export const monthName = dt => `${pad(dt.getMonth() + 1)} ${MONTHS[dt.getMonth()]}`;
const pathName = (prefix, dt) => `${yearFolderName(prefix, dt)} › ${monthName(dt)}`;
const textOf = d => (d.textIdx?.pages || []).slice(0, 3).join('\n');

// ---------------------------------------------------------------------------------
// Ablauf
// ---------------------------------------------------------------------------------
export async function monthSort({ docs = [], files = [], ctx }) {
  const list = [...docs];
  const meta = { zips: 0, fromZip: 0 };
  // 1) Neue Dateien importieren (wie der normale Import) – ZIP-Archive vorher lokal entpacken
  if (files.length) {
    try { const z = await ctx.expandPicked(files); files = z.files; meta.zips = z.zips; meta.fromZip = z.fromZip; }
    catch (e) { console.warn(e); busy(false); toast(e?.message?.includes('iOS') ? e.message : 'ZIP konnte nicht gelesen werden', true); return; }
    if (!files.length) { busy(false); toast('Im ZIP wurden keine Rechnungen (PDF, JPG, PNG) gefunden', true); return; }
    let fails = 0;
    const n = files.length, step = k => meta.zips
      ? `${k} von ${n} Rechnungen aus ZIP verarbeitet`
      : `Rechnung ${Math.min(k + 1, n)} von ${n} wird importiert …`;
    for (let k = 0; k < n; k++) {
      busy(true, step(k), { progress: k / n });
      try { const id = await ctx.importAny(files[k]); const d = id && await db.get('docs', id); if (d) list.push(d); }
      catch (e) { console.warn(e); fails++; }
    }
    busy(true, step(n), { progress: 1 });
    if (fails) toast(`${fails} ${fails === 1 ? 'Datei' : 'Dateien'} übersprungen (keine PDF oder defekt)`, true);
  }
  if (!list.length) { busy(false); return; }
  // 2) Text sicherstellen + Datum/Betrag erkennen
  for (let k = 0; k < list.length; k++) {
    busy(true, `Rechnungsdatum wird gelesen … ${k + 1} von ${list.length}`, { progress: (k + 1) / list.length });
    if (!list[k].textIdx) { try { await ctx.ensureIndex(list[k]); } catch {} }
  }
  busy(false);
  const rows = list.map(d => analyze(d));
  // 3) Aus ZIP: Scans/Belegfotos ohne Text gleich per Texterkennung (Tesseract) lesen
  if (meta.zips) await ocrRows(rows.filter(r => !r.date && r.scan), ctx);
  review(rows, ctx, meta);
}

/** Texterkennung für Zeilen ohne Text, danach Datum neu erkennen */
async function ocrRows(todo, ctx) {
  for (let k = 0; k < todo.length; k++) {
    const label = `Texterkennung ${k + 1} von ${todo.length}`;
    busy(true, label, { scan: todo[k].d.thumb, progress: k / todo.length });
    try {
      await ctx.ocrDoc(todo[k].d, { quiet: true, label });
      const fresh = await db.get('docs', todo[k].d.id);
      await ctx.ensureIndex(fresh);
      Object.assign(todo[k], analyze(fresh));
    } catch (e) { console.warn(e); }
  }
  busy(false);
}

function analyze(d) {
  const txt = textOf(d);
  const f = invoiceDate(txt, d.name);
  const known = fromIso(d.invDate);
  return {
    d, scan: !txt.trim(),
    date: known || f?.date || null,
    how: known ? 'gespeichert' : f?.how || '',
    sure: !!known || (f?.score ?? 0) >= 5,
    amount: d.invAmount ?? invoiceAmount(txt),
  };
}

function review(rows, ctx, meta = {}) {
  const st = { prefix: settings.get('invPrefix') ?? 'Ersatzteile', rename: settings.get('invRename') ?? true };
  sheet({
    title: 'Rechnungen nach Monat',
    html: `<div class="inv" data-inv></div>`,
    onMount(el, api) {
      const host = el.querySelector('[data-inv]');
      const render = () => {
        const groups = new Map();
        for (const r of rows) {
          const k = r.date ? `${r.date.getFullYear()}-${pad(r.date.getMonth() + 1)}` : '';
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k).push(r);
        }
        const keys = [...groups.keys()].sort((a, b) => !a ? -1 : !b ? 1 : a.localeCompare(b));
        const dated = rows.filter(r => r.date).length, scans = rows.filter(r => !r.date && r.scan).length;
        host.innerHTML = `
          <p class="inv-sum"><b>${rows.length} ${rows.length === 1 ? 'Rechnung' : 'Rechnungen'}</b> · ${keys.filter(Boolean).length} ${keys.filter(Boolean).length === 1 ? 'Monat' : 'Monate'}${meta.zips ? ` · ${meta.fromZip} aus ${meta.zips === 1 ? 'ZIP' : `${meta.zips} ZIPs`}` : ''}${dated < rows.length ? ` · <span class="inv-warn">${rows.length - dated} ohne Datum</span>` : ''}</p>
          ${scans ? `<button class="inv-ocr" data-ocr>${icon('scan')}<span><b>${scans} ${scans === 1 ? 'Scan' : 'Scans'} ohne Text</b><small>Texterkennung starten, um das Datum zu finden</small></span>${icon('chevronRight')}</button>` : ''}
          ${keys.map(k => {
            const g = groups.get(k).sort((a, b) => (a.date || 0) - (b.date || 0));
            const sum = g.reduce((s, r) => s + (r.amount || 0), 0), nAm = g.filter(r => r.amount).length;
            return `<div class="inv-grp${k ? '' : ' none'}">
              <div class="inv-gh">${k ? `${icon('folder')}<b data-k="${k}">${esc(pathName(st.prefix, g[0].date))}</b>` : `${icon('info')}<b>Ohne Datum – bitte eintragen</b>`}<span>${g.length}${nAm ? ` · ${eur(sum)}` : ''}</span></div>
              ${g.map(r => `<div class="inv-row" data-i="${rows.indexOf(r)}">
                <div class="inv-th" style="background-image:url('${r.d.thumb || ''}')"></div>
                <div class="inv-main"><div class="inv-nm">${esc(r.d.name.replace(/\.pdf$/i, ''))}</div>
                  <div class="inv-how${r.date && !r.sure ? ' warn' : ''}">${r.date ? (r.sure ? r.how : `${r.how || 'geschätzt'} – bitte prüfen`) : r.scan ? 'Scan ohne Text' : 'kein Datum gefunden'}${r.amount ? ` · ${eur(r.amount)}` : ''}</div></div>
                <label class="inv-date${r.date ? '' : ' empty'}"><span>${r.date ? fmtD(r.date) : 'Datum'}</span><input type="date" value="${r.date ? iso(r.date) : ''}" max="${iso(new Date())}" aria-label="Rechnungsdatum"></label>
              </div>`).join('')}
            </div>`;
          }).join('')}
          <div class="inv-opts">
            <label class="inv-field"><span>Ordnername</span><input class="field" data-prefix value="${esc(st.prefix)}" placeholder="z. B. Ersatzteile" maxlength="40"></label>
            <div class="inv-ex" data-ex>${rows.find(r => r.date) ? `z. B. „${esc(pathName(st.prefix, rows.find(r => r.date).date))}“` : ''}</div>
            <div class="row inv-tg"><span class="row-main"><span class="row-title">Dateiname mit Datum beginnen</span><span class="row-sub">„2026-01-06 Rechnung eBay.pdf“ – sortiert sich von selbst</span></span>
              <div class="seg" data-ren><button data-v="1" class="${st.rename ? 'on' : ''}">An</button><button data-v="0" class="${st.rename ? '' : 'on'}">Aus</button></div></div>
          </div>
          <button class="btn primary" data-go ${dated ? '' : 'disabled'}>${icon('folderMove')} ${dated === rows.length ? `In ${keys.filter(Boolean).length} Monatsordner ablegen` : `${dated} von ${rows.length} ablegen`}</button>`;
        host.querySelectorAll('.inv-row').forEach(row => {
          const r = rows[+row.dataset.i], inp = row.querySelector('input');
          inp.onchange = () => { const dt = fromIso(inp.value); r.date = dt; r.sure = !!dt; r.how = dt ? 'von dir eingetragen' : ''; haptic(); render(); };
        });
        const pf = host.querySelector('[data-prefix]');
        pf.oninput = () => {
          st.prefix = pf.value; const r0 = rows.find(r => r.date);
          host.querySelector('[data-ex]').textContent = r0 ? `z. B. „${pathName(st.prefix, r0.date)}“` : '';
          host.querySelectorAll('.inv-gh b[data-k]').forEach(b => { b.textContent = pathName(st.prefix, fromIso(b.dataset.k + '-01')); });
        };
        host.querySelectorAll('[data-ren] button').forEach(b => b.onclick = () => {
          st.rename = b.dataset.v === '1'; haptic();
          host.querySelectorAll('[data-ren] button').forEach(x => x.classList.toggle('on', x === b));
        });
        host.querySelector('[data-ocr]')?.addEventListener('click', async () => {
          await ocrRows(rows.filter(r => !r.date && r.scan), ctx);
          render();
        });
        host.querySelector('[data-go]').onclick = async () => {
          settings.set('invPrefix', st.prefix.trim()); settings.set('invRename', st.rename);
          const n = await file(rows.filter(r => r.date), st);
          api.close();
          ctx.renderFiles?.(); ctx.renderRecents?.();
          summary(n, rows.length - n.docs, meta);
        };
      };
      render();
    },
  });
}

// Monatsordner der alten Form („Ersatzteile 2026 · 01 Januar“) auf oberster Ebene erkennen
const OLD_RE = new RegExp(`^(.*?)\\s*(20\\d{2}) · (\\d{2}) (${MONTHS.join('|')})$`);
export const oldMonthFolders = fs => fs.filter(f => f.type !== 'id' && (!f.parent || !fs.some(x => x.id === f.parent)) && OLD_RE.test(f.name));
/** Alte Monatsordner in Jahresordner verschieben: „Ersatzteile 2026“ › „01 Januar“ */
export async function groupOldMonthFolders() {
  const all = (await db.all('assets')).filter(a => a.kind === 'folder');
  const top = x => !x.parent || !all.some(y => y.id === x.parent);
  let n = 0;
  for (const f of oldMonthFolders(all)) {
    const [, pre, yy, mm, mon] = f.name.match(OLD_RE);
    const yName = `${pre.trim() ? pre.trim() + ' ' : ''}${yy}`;
    let y = all.find(x => x.type !== 'id' && x.name === yName && top(x) && x.id !== f.id);
    if (!y) { y = { id: uid(), kind: 'folder', type: 'normal', name: yName, created: Date.now() }; await db.put('assets', y); all.push(y); }
    // gibt es den Monat dort schon → Dokumente zusammenlegen, sonst Ordner umziehen
    const twin = all.find(x => x.parent === y.id && x.name === `${mm} ${mon}`);
    if (twin) {
      for (const d of await db.all('docs')) if (d.folder === f.id) { d.folder = twin.id; await db.put('docs', d); }
      await db.del('assets', f.id);
    } else { f.parent = y.id; f.name = `${mm} ${mon}`; await db.put('assets', f); }
    n++;
  }
  return n;
}

/** Ordner anlegen/finden und Dokumente verschieben */
async function file(rows, st) {
  const all = (await db.all('assets')).filter(a => a.kind === 'folder');
  const used = new Set(), months = new Map();
  const live = id => all.some(x => x.id === id);
  const top = x => !x.parent || !live(x.parent);
  for (const r of rows) {
    // Jahresordner (oberste Ebene) …
    const yName = yearFolderName(st.prefix, r.date);
    let y = all.find(x => x.type !== 'id' && x.name === yName && top(x));
    if (!y) { y = { id: uid(), kind: 'folder', type: 'normal', name: yName, created: Date.now() }; await db.put('assets', y); all.push(y); }
    // … darin der Monat. Monatsordner aus der alten Form („Ersatzteile 2026 · 01 Januar“) ziehen um.
    const mName = monthName(r.date);
    let f = all.find(x => x.type !== 'id' && x.parent === y.id && x.name === mName);
    if (!f) {
      const old = all.find(x => x.type !== 'id' && x.name === monthFolderName(st.prefix, r.date) && top(x));
      if (old) { old.parent = y.id; old.name = mName; await db.put('assets', old); f = old; }
    }
    if (!f) { f = { id: uid(), kind: 'folder', type: 'normal', name: mName, parent: y.id, created: Date.now() }; await db.put('assets', f); all.push(f); }
    used.add(f.id);
    const key = iso(r.date).slice(0, 7);
    const m = months.get(key) || { key, path: pathName(st.prefix, r.date), n: 0, sum: 0 };
    m.n++; m.sum += r.amount || 0; months.set(key, m);
    const d = await db.get('docs', r.d.id) || r.d;
    d.folder = f.id; delete d.idCat;
    d.invDate = iso(r.date);
    if (r.amount) d.invAmount = r.amount;
    if (st.rename) {
      const base = d.name.replace(/^\d{4}-\d{2}-\d{2}\s+/, '');
      d.name = base.includes(d.invDate) ? base : `${d.invDate} ${base}`;    // Datum nicht doppelt
    }
    await db.put('docs', d);
  }
  haptic();
  return { docs: rows.length, folders: used.size, months: [...months.values()].sort((a, b) => a.key.localeCompare(b.key)) };
}

/** Kompakte Übersicht nach dem Ablegen: wie viele Rechnungen in welchem Monat */
function summary(n, left, meta = {}) {
  const total = n.months.reduce((s, m) => s + m.sum, 0);
  sheet({
    title: 'Rechnungen abgelegt',
    html: `<div class="inv inv-done">
      <div class="inv-ok">${icon('check')}</div>
      <p class="inv-sum"><b>${n.docs} ${n.docs === 1 ? 'Rechnung' : 'Rechnungen'}</b> in ${n.folders} Monatsordner${meta.zips ? ` · ${meta.fromZip} aus ${meta.zips === 1 ? 'ZIP' : `${meta.zips} ZIPs`}` : ''}${total ? ` · ${eur(total)}` : ''}</p>
      <div class="inv-grp"><div class="inv-sumlist">${n.months.map((m, i) => `
        <div class="inv-mrow" style="--i:${i}">${icon('folder')}<b>${esc(m.path)}</b><span>${m.sum ? `${eur(m.sum)} · ` : ''}<em>${m.n}</em></span></div>`).join('')}
      </div></div>
      ${left ? `<p class="inv-sum"><span class="inv-warn">${left} ohne Datum</span> – ${left === 1 ? 'liegt' : 'liegen'} weiter in „Dateien“</p>` : ''}
      <button class="btn primary" data-ok>Fertig</button></div>`,
    onMount(el, api) { el.querySelector('[data-ok]').onclick = () => { haptic(); api.close(); }; },
  });
}
