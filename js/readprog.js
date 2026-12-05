// ================= Lese-Fortschritt & Kapitel-Zeit-Rechner =================
// • Letzte Leseposition je Dokument (Seite, Anteil, Zoom, Prozent) liegt am Dokument in IndexedDB
//   (`doc.read`) – beim erneuten Öffnen springt der Viewer dorthin und zeigt kurz eine Pille
//   „Fortgesetzt ab Seite X (Y %)“ mit „Zum Anfang“.
// • Dateiliste: hauchdünner Fortschrittsbalken (2 px, Koralle) unter der Metazeile.
// • Viewer: kompakte Leiste „Kapitel · ~6 Min. · Gesamt 42 %“. Die Wortzahl je Seite wird aus einer
//   Stichprobe von höchstens 3 Seiten geschätzt (getTextContent + sofort page.cleanup()) – nie aus
//   dem ganzen Buch. Ohne Inhaltsverzeichnis: Restlesezeit des ganzen Dokuments.
// Nur transform/opacity-Übergänge.
import { icon } from './icons.js';
import { haptic } from './ui.js';

export const WPM = 220;
const MIN_PAGES = 2;

/** Fortschritt 0…1 aus einer Leseposition */
export const readPct = (pos, n) => n > 0 ? Math.max(0, Math.min(1, ((pos.page || 0) + (pos.frac || 0)) / n)) : 0;

/** Ist das Dokument angefangen (aber nicht ganz durch)? → Prozent 0…1 oder null */
export function startedPct(d) {
  const r = d?.read;
  if (!r || (d.pages || 1) < MIN_PAGES) return null;
  const p = typeof r.pct === 'number' ? r.pct : readPct(r, d.pages || 1);
  return p >= 0.02 && p < 0.995 ? p : null;
}

/** Hauchdünner Balken für die Dateiliste (leer, wenn nicht angefangen) */
export function progBar(d) {
  const p = startedPct(d);
  return p == null ? '' : `<div class="doc-prog" aria-label="${Math.round(p * 100)} % gelesen"><i style="transform:scaleX(${p.toFixed(3)})"></i></div>`;
}

/** Soll beim Öffnen automatisch fortgesetzt werden? */
export function shouldResume(d, n) {
  const r = d?.read;
  return !!r && n >= MIN_PAGES && r.page < n && (r.page > 0 || (r.frac || 0) > 0.25);
}

// ---------- Wort-Stichprobe ----------
const wordsOf = tc => {
  let s = '';
  for (const it of tc.items) { s += it.str || ''; s += it.hasEOL ? '\n' : ' '; }
  const m = s.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu);
  return m ? m.length : 0;
};
const cache = new Map();          // Schlüssel (Dok-ID + Größe) → Wörter je Seite oder 0

/**
 * Durchschnittliche Wortzahl je Seite aus höchstens 3 Seiten (Anfang des Fließtexts, Mitte, ¾).
 * Gescannte Seiten ohne Text zählen nicht. → Zahl oder 0 (keine Schätzung möglich)
 */
export async function wordsPerPage(pdf, key, alive = () => true) {
  if (cache.has(key)) return cache.get(key);
  const n = pdf.numPages;
  const picks = [...new Set([Math.min(n - 1, Math.max(0, Math.round(n * 0.12))), Math.floor(n / 2), Math.min(n - 1, Math.floor(n * 0.75))])].slice(0, 3);
  const counts = [];
  for (const i of picks) {
    if (!alive()) return 0;
    let page = null;
    try {
      page = await pdf.getPage(i + 1);
      const c = wordsOf(await page.getTextContent());
      if (c >= 25) counts.push(c);
    } catch {} finally { try { page?.cleanup(); } catch {} }
  }
  const wpp = counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : 0;
  if (cache.size > 30) cache.delete(cache.keys().next().value);
  cache.set(key, wpp);
  return wpp;
}

export function fmtMin(min) {
  const m = Math.max(1, Math.round(min));
  if (m < 60) return `~${m} Min.`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `~${h} Std. ${r} Min.` : `~${h} Std.`;
}

/**
 * Kapitel & Restzeit berechnen.
 * marks: [{ title, page }] aus dem Inhaltsverzeichnis – mit chapterMarks() vorbereitet (sortiert)
 * pos:  { page, frac }, n: Seitenzahl, wpp: Wörter je Seite (0 = unbekannt)
 */
export const chapterMarks = flat => (flat || []).filter(x => x.page != null).sort((a, b) => a.page - b.page);
export function readInfo(marks, pos, n, wpp) {
  const at = (pos.page || 0) + (pos.frac || 0), pct = readPct(pos, n);
  let chapter = null, end = n;
  if (marks?.length) {
    // letzter Eintrag mit Seite ≤ aktueller Seite (binäre Suche – auch bei 3.000 Einträgen pro Frame billig)
    let lo = 0, hi = marks.length - 1, k = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (marks[m].page <= pos.page) { k = m; lo = m + 1; } else hi = m - 1; }
    if (k >= 0) {
      chapter = marks[k];
      for (let j = k + 1; j < marks.length; j++) if (marks[j].page > chapter.page) { end = marks[j].page; break; }
    }
  }
  const per = wpp > 0 ? wpp / WPM : 0;          // Minuten je Seite
  return {
    chapter: chapter?.title || null,
    chMin: per && chapter ? Math.max(0, end - at) * per : null,
    restMin: per ? Math.max(0, n - at) * per : null,
    pct,
  };
}

// ---------- Leiste im Viewer ----------
/** initReadBar({ root, onTap }) → { set(info | null), hide() } */
export function initReadBar({ root, onTap }) {
  const el = document.createElement('button');
  el.type = 'button'; el.className = 'rt-bar'; el.setAttribute('aria-label', 'Lese-Fortschritt · Inhaltsverzeichnis öffnen');
  el.innerHTML = `<span class="rt-ic">${icon('clock')}</span><span class="rt-t"></span>`;   // .rt-t: Kapitel · Zeiten
  root.appendChild(el);
  const t = el.querySelector('.rt-t');
  el.addEventListener('click', e => { e.stopPropagation(); haptic(); onTap?.(); });
  let last = '';
  return {
    set(info) {
      if (!info) { el.classList.remove('show'); return; }
      // Kapitelname wird gekürzt, Zeit und Prozent bleiben immer lesbar
      const nums = [];
      if (info.chMin != null) nums.push(`Kapitel: ${fmtMin(info.chMin)}`);
      else if (info.restMin != null) nums.push(`Rest: ${fmtMin(info.restMin)}`);
      nums.push(`Gesamt: ${Math.round(info.pct * 100)} %`);
      const html = (info.chapter ? `<b class="rt-ch">${escHtml(info.chapter)}</b><i>·</i>` : '') + `<span class="rt-n">${nums.join('<i>·</i>')}</span>`;
      if (html !== last) { t.innerHTML = html; last = html; }
      el.classList.add('show');
    },
    hide() { el.classList.remove('show'); },
  };
}
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- „Fortgesetzt ab Seite X (Y %)“ ----------
let pillEl = null, pillT = 0;
export function hideResumed() {
  clearTimeout(pillT);
  const p = pillEl; pillEl = null; if (!p) return;
  p.classList.remove('show'); setTimeout(() => p.remove(), 320);
}
export function showResumed({ root, page, pct, onStart }) {
  hideResumed();
  const el = document.createElement('div'); el.className = 'rp-pill';
  el.innerHTML = `${icon('bookmark')}<span>Fortgesetzt ab Seite ${page + 1} (${Math.round(pct * 100)} %)</span><button type="button" data-start>Zum Anfang</button>`;
  root.appendChild(el); pillEl = el;
  el.querySelector('[data-start]').onclick = e => { e.stopPropagation(); haptic(); hideResumed(); onStart?.(); };
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
  pillT = setTimeout(hideResumed, 6000);
}
