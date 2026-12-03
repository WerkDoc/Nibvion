// ================= Live-Währungs- & Einheiten-Umrechner bei Textauswahl =================
// Markiert man im PDF z. B. „$ 49,90“, „12 in“, „5 lbs“ oder „72 °F“, schwebt eine kleine Bubble mit dem
// umgerechneten Wert (€, mm / cm / m / km, g / kg, °C) über der Auswahl. Tippen kopiert den Wert.
// Kurse sind feste Richtwerte (offline, nicht tagesaktuell) – hier anpassbar.
import { tselHooks } from './editor.js';
import { icon } from './icons.js';
import { toast, haptic, sheet, esc as escH } from './ui.js';
import { settings } from './settings.js';

export const RATES_DATE = '12/2026';
export const EUR_PER = { USD: 0.92, GBP: 1.17, CHF: 1.06, JPY: 0.0061, CNY: 0.128 };
const BASE = { ...EUR_PER };
const CUR_NAME = { USD: 'US-Dollar ($)', GBP: 'Pfund (£)', CHF: 'Franken (CHF)', JPY: 'Yen (¥)', CNY: 'Yuan (¥ / 元)' };

/** Eigene Kurse aus den Einstellungen übernehmen (fehlende/ungültige → Richtkurs) */
export function loadRates() {
  const c = settings.get('eurRates') || {};
  for (const k in BASE) { const v = +c[k]; EUR_PER[k] = v > 0 && isFinite(v) ? v : BASE[k]; }
}
export const ratesCustom = () => Object.keys(BASE).some(k => EUR_PER[k] !== BASE[k]);
export const ratesLabel = () => ratesCustom() ? 'eigener Kurs' : `Richtkurs ${RATES_DATE}`;
export const ratesSummary = () => ['USD', 'GBP', 'CHF'].map(k => `${k} ${EUR_PER[k].toLocaleString('de-DE', { maximumFractionDigits: 4 })}`).join(' · ');

const CUR = { '$': 'USD', usd: 'USD', dollar: 'USD', dollars: 'USD', us$: 'USD', '£': 'GBP', gbp: 'GBP', pfund: 'GBP', '¥': 'JPY', jpy: 'JPY', yen: 'JPY', cny: 'CNY', rmb: 'CNY', '元': 'CNY', chf: 'CHF', fr: 'CHF', sfr: 'CHF' };
const NUM = String.raw`\d{1,3}(?:[.,' ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?`;
const CUR_SYM = String.raw`US\$|\$|£|¥|元|USD|GBP|JPY|CNY|RMB|CHF|SFr|Dollars?|Yen|Pfund`;

/** "1,234.56" · "1.234,56" · "12,5" · "1'234.50" → Zahl */
export function parseNum(s) {
  s = String(s).replace(/[\s']/g, '');
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc >= 0 && ld >= 0) { const dec = lc > ld ? ',' : '.'; return parseFloat(s.replace(dec === ',' ? /\./g : /,/g, '').replace(',', '.')); }
  const sep = lc >= 0 ? ',' : ld >= 0 ? '.' : '';
  if (!sep) return parseFloat(s);
  const parts = s.split(sep);
  if (parts.length > 2 || (parts[1].length === 3 && parts[0] !== '0' && parts[0].length <= 3)) return parseFloat(parts.join(''));   // Tausendertrenner
  return parseFloat(parts.join('.'));
}

const nf = (v, d) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = v => v.toLocaleString('de-DE', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 100 ? 1 : 2 });
const money = v => nf(v, 2);

function lengthOut(mm) {
  const cm = mm / 10, m = mm / 1000;
  if (Math.abs(mm) >= 1e6) return { txt: `${fmt(m / 1000)} km`, copy: `${fmt(m / 1000)} km` };
  if (Math.abs(mm) >= 3000) return { txt: `${fmt(m)} m`, copy: `${fmt(m)} m` };
  return { txt: `${fmt(mm)} mm · ${fmt(cm)} cm`, copy: `${fmt(mm)} mm` };
}

const LEN = { in: 25.4, inch: 25.4, inches: 25.4, '"': 25.4, '″': 25.4, '”': 25.4, ft: 304.8, feet: 304.8, foot: 304.8, "'": 304.8, '′': 304.8, '’': 304.8, yd: 914.4, yds: 914.4, yard: 914.4, yards: 914.4, mi: 1609344, mile: 1609344, miles: 1609344 };
const MASS = { lb: 453.59237, lbs: 453.59237, pound: 453.59237, pounds: 453.59237, oz: 28.349523, ounce: 28.349523, ounces: 28.349523 };   // in Gramm

/** Alle erkannten Umrechnungen: [{ from, txt, copy }] */
export function convert(text) {
  const out = [], seen = new Set();
  const add = (from, txt, copy) => { const k = from + txt; if (!seen.has(k)) { seen.add(k); out.push({ from, txt, copy }); } };
  const cur = (code, n, raw) => { if (!(n >= 0) || !EUR_PER[code]) return; const e = n * EUR_PER[code]; add(raw.trim(), `${money(e)} €`, `${money(e)} €`); };
  const t = ' ' + text.replace(/ /g, ' ') + ' ';
  let m;
  // Währung vor der Zahl: $ 19,99 · USD 1,200.00
  const reA = new RegExp(String.raw`(?<![\p{L}\d])(${CUR_SYM})\s?(${NUM})`, 'giu');
  while ((m = reA.exec(t))) cur(CUR[m[1].toLowerCase()], parseNum(m[2]), m[0]);
  // … nach der Zahl: 19,99 $ · 1.200 USD · 50 CHF
  const reB = new RegExp(String.raw`(${NUM})\s?(${CUR_SYM})(?![\p{L}\d])`, 'giu');
  while ((m = reB.exec(t))) cur(CUR[m[2].toLowerCase()], parseNum(m[1]), m[0]);
  // Fuß + Zoll: 5'10" · 5 ft 10 in
  const reFi = /(\d+(?:[.,]\d+)?)\s?(?:ft|feet|foot|'|′|’)\s?(\d+(?:[.,]\d+)?)\s?(?:in|inch|inches|"|″|”)/gi;
  const used = [];
  while ((m = reFi.exec(t))) { const mm = parseNum(m[1]) * 304.8 + parseNum(m[2]) * 25.4; const o = lengthOut(mm); add(m[0].trim(), o.txt, o.copy); used.push([m.index, m.index + m[0].length]); }
  // Länge: 10 in · 6 ft · 3.5 mi
  const reL = new RegExp(String.raw`(${NUM})\s?(inches|inch|in|feet|foot|ft|yards?|yds?|miles?|mi|"|″|”|'|′|’)(?![\p{L}\d])`, 'giu');
  while ((m = reL.exec(t))) {
    if (used.some(([a, b]) => m.index >= a && m.index < b)) continue;
    if (/^["”'’]$/.test(m[2]) && !/\d\s?["”'’]/.test(m[0])) continue;
    const mm = parseNum(m[1]) * LEN[m[2].toLowerCase()]; const o = lengthOut(mm); add(m[0].trim(), o.txt, o.copy);
  }
  // Gewicht: 5 lbs · 8 oz
  const reM = new RegExp(String.raw`(${NUM})\s?(pounds?|lbs?|ounces?|oz)(?![\p{L}\d])`, 'giu');
  while ((m = reM.exec(t))) {
    const g = parseNum(m[1]) * MASS[m[2].toLowerCase()];
    const txt = Math.abs(g) >= 1000 ? `${fmt(g / 1000)} kg` : `${fmt(g)} g`;
    add(m[0].trim(), txt, txt);
  }
  // Temperatur: 72 °F · 98.6°F · 72 F nur mit Grad-Zeichen
  const reT = new RegExp(String.raw`(-?\d+(?:[.,]\d+)?)\s?(?:°|º|˚)\s?F(?![\p{L}\d])`, 'giu');
  while ((m = reT.exec(t))) { const c = (parseNum(m[1].replace(/^-/, '')) * (m[1][0] === '-' ? -1 : 1) - 32) * 5 / 9; add(m[0].trim(), `${fmt(c)} °C`, `${fmt(c)} °C`); }
  return out.slice(0, 4);
}

// ---------- Bubble ----------
const e = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function makeBubble(host, cls = '') {
  const b = document.createElement('div'); b.className = 'unitbub ' + cls; b.setAttribute('role', 'status');
  host.appendChild(b);
  b.addEventListener('pointerdown', ev => ev.stopPropagation());
  b.addEventListener('click', async ev => {
    const btn = ev.target.closest('[data-c]'); if (!btn) return;
    haptic();
    try { await navigator.clipboard.writeText(btn.dataset.c); toast('Kopiert: ' + btn.dataset.c); btn.classList.add('done'); } catch { toast('Kopieren nicht möglich', true); }
  });
  return b;
}
/** Inhalt nur neu aufbauen, wenn sich etwas geändert hat */
function fill(b, list) {
  const key = list.map(x => x.from + x.txt).join('|') + ratesLabel();
  if (key === b._key) return;
  b._key = key;
  b.innerHTML = list.map(x => `<button data-c="${e(x.copy)}"><span class="ub-from">${e(x.from)}</span><span class="ub-eq">≈</span><span class="ub-to">${e(x.txt)}</span><i>${icon('copy')}</i></button>`).join('')
    + (list.some(x => x.txt.includes('€')) ? `<div class="ub-note">${ratesLabel()} · offline</div>` : '');
}
const hideB = b => { if (!b) return; b.classList.remove('show'); b._key = ''; };

// ----- Ansicht (Viewer) -----
let bub = null;
function place(pos, text) {
  const list = convert(text || '');
  if (!list.length) return hide();
  const b = bub ??= makeBubble(document.getElementById('editor'));
  fill(b, list);
  const h = b.offsetHeight || 40, w = b.offsetWidth || 220;
  // Die Aktionsleiste (Markieren, Kopieren …) liegt auf der einen Seite der Auswahl – die Bubble auf der anderen
  const above = pos.below;
  let top = above ? pos.top - 12 - h : pos.bottom + 16;
  if (above && top < 64) top = pos.bottom + 16 + 62;       // oben kein Platz: unter die Aktionsleiste stellen statt über den Text
  top = Math.max(64, top);
  b.style.left = Math.min(pos.w - w / 2 - 8, Math.max(w / 2 + 8, pos.cx)) + 'px';
  b.style.top = top + 'px';
  if (!b.classList.contains('show')) { b.classList.add('show'); haptic(); }
}
function hide() { hideB(bub); }

// ----- Lesemodus: Auswahl im Fließtext (document-weite Auswahl, Bubble liegt fest im Fenster) -----
/** Bubble für markierten Text innerhalb von `root`; gibt eine Funktion zurück, die Listener und Bubble wieder entfernt */
export function attachSelectionUnits(root) {
  const b = makeBubble(document.body, 'fx');
  let raf = 0;
  const upd = () => {
    raf = 0;
    const sel = getSelection(), text = sel && !sel.isCollapsed ? sel.toString() : '';
    if (!text || !sel.anchorNode || !root.contains(sel.anchorNode)) return hideB(b);
    const list = convert(text); if (!list.length) return hideB(b);
    fill(b, list);
    const r = sel.getRangeAt(0).getBoundingClientRect();
    const h = b.offsetHeight || 40, w = b.offsetWidth || 220;
    // unter die Auswahl (oben sitzt das Kopieren-Menü von iOS), sonst darüber
    let top = r.bottom + 26; if (top + h > innerHeight - 12) top = Math.max(12, r.top - h - 14);
    b.style.left = Math.min(innerWidth - w / 2 - 8, Math.max(w / 2 + 8, r.left + r.width / 2)) + 'px';
    b.style.top = top + 'px';
    if (!b.classList.contains('show')) b.classList.add('show');
  };
  const on = () => { if (!raf) raf = requestAnimationFrame(upd); };
  document.addEventListener('selectionchange', on);
  return () => { document.removeEventListener('selectionchange', on); if (raf) cancelAnimationFrame(raf); b.remove(); };
}

// ----- Einstellungen: eigene Wechselkurse -----
/** Kurse als „1 USD = x €“ bearbeiten; onDone wird nach dem Speichern aufgerufen */
export function ratesSheet(onDone) {
  const fmtIn = v => String(+v.toPrecision(6)).replace('.', ',');
  sheet({
    title: 'Wechselkurse (offline)',
    html: `<p style="color:var(--text2);margin:0 2px 10px;line-height:1.45;font-size:14px">Für die Umrechnung markierter Beträge in Euro. Die Werte sind Richtkurse und werden nie aus dem Netz geladen – trage hier deinen aktuellen Kurs ein.</p>
      <div class="menu" style="margin-bottom:6px">${Object.keys(BASE).map(k => `<label class="row" style="cursor:text"><span class="row-main"><span class="row-title">1 ${k} =</span><span class="row-sub" style="display:block">${escH(CUR_NAME[k])}</span></span>
        <input class="field" data-k="${k}" inputmode="decimal" autocomplete="off" value="${fmtIn(EUR_PER[k])}" style="width:92px;text-align:right"><span class="row-end">€</span></label>`).join('')}</div>
      <div class="btn-row"><button class="btn" data-reset>Zurücksetzen</button><button class="btn primary" data-ok>Speichern</button></div>`,
    onMount(el, api) {
      el.querySelector('[data-reset]').onclick = () => { settings.set('eurRates', {}); loadRates(); haptic(); api.close(); toast('Richtkurse wiederhergestellt'); onDone?.(); };
      el.querySelector('[data-ok]').onclick = () => {
        const out = {}; let bad = false;
        el.querySelectorAll('[data-k]').forEach(i => {
          const v = parseNum(i.value.trim().replace(/€/g, ''));
          if (!(v > 0 && isFinite(v) && v < 1e6)) { bad = true; i.style.outline = '2px solid var(--danger)'; } else { i.style.outline = ''; out[i.dataset.k] = v; }
        });
        if (bad) return toast('Bitte gültige Kurse eintragen (größer als 0)', true);
        settings.set('eurRates', out); loadRates(); haptic(); api.close(); toast('Kurse gespeichert'); onDone?.();
      };
    },
  });
}

export function initUnitFx() { loadRates(); tselHooks.place = place; tselHooks.hide = hide; }
