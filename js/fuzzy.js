// ================= Fehlertolerante Suche (Fuzzy) =================
// Levenshtein-Abstand (Myers-Bitvektor, bei langen Begriffen Sellers) plus typische
// OCR-Verwechslungen: 0/O, 1/l/I/|, 5/S, rn/m, vv/w, cl/d – dazu ß/ss und Umlaute ä/ae.
// Alles lokal, ohne Bibliotheken. Positionen beziehen sich immer auf den ORIGINAL-Text.

const UML = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', æ: 'ae', œ: 'oe' };
const OCR = { 0: 'o', 1: 'l', i: 'l', '|': 'l', '!': 'l', 5: 's', $: 's', 8: 'b', 2: 'z' };

// Faltet Text: klein, Umlaute → ae/oe/ue, ß → ss, Akzente weg. Mit ocr=true zusätzlich
// OCR-Zeichenklassen angleichen. map[i] = Position im Original (Start/Ende) des i-ten Zeichens.
export function fold(str, ocr = false) {
  let s = '';
  const a = [], b = [];
  const src = String(str || '');
  for (let i = 0; i < src.length; i++) {
    let ch = src[i].toLowerCase();
    let out = UML[ch];
    if (!out) {
      const d = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
      out = d || '';
    }
    if (!out) continue;
    let end = i + 1;
    if (ocr) {
      if (out === 'r' && src[i + 1] === 'n') { out = 'm'; end = i + 2; i++; }
      else if (out === 'v' && src[i + 1] && src[i + 1].toLowerCase() === 'v') { out = 'w'; end = i + 2; i++; }
      else if (out === 'c' && src[i + 1] === 'l') { out = 'd'; end = i + 2; i++; }
      else if (OCR[out]) out = OCR[out];
    }
    // Leerraum zusammenziehen
    if (/\s/.test(out)) { if (s.endsWith(' ') || !s) continue; out = ' '; }
    for (const c of out) { s += c; a.push(i); b.push(end); }
  }
  return { s, a, b };
}

// Erlaubte Fehler je Länge des Suchbegriffs (nach dem Falten)
export const maxErrors = len => len < 4 ? 0 : len < 8 ? 1 : 2;

// Myers/Hyyrö: letzte Positionen j, an denen ein Teilstring von t mit höchstens k Fehlern auf p passt
function endsMyers(t, p, k) {
  const m = p.length, ends = [];
  const peq = new Map();
  for (let i = 0; i < m; i++) peq.set(p[i], (peq.get(p[i]) || 0) | (1 << i));
  const mask = m === 31 ? 0x7fffffff : (1 << m) - 1, hb = 1 << (m - 1);
  let pv = mask, mv = 0, score = m;
  for (let j = 0; j < t.length; j++) {
    const eq = peq.get(t[j]) || 0;
    const xv = eq | mv;
    const xh = ((((eq & pv) + pv) & mask) ^ pv) | eq;
    let ph = mv | (~(xh | pv) & mask), mh = pv & xh;
    if (ph & hb) score++; else if (mh & hb) score--;
    ph = (ph << 1) & mask; mh = (mh << 1) & mask;
    pv = mh | (~(xv | ph) & mask);
    mv = ph & xv;
    if (score <= k) ends.push([j, score]);
  }
  return ends;
}

// Sellers (Zeilen-DP) für lange Begriffe
function endsSellers(t, p, k) {
  const m = p.length, ends = [];
  let prev = new Array(m + 1), cur = new Array(m + 1);
  for (let i = 0; i <= m; i++) prev[i] = i;
  for (let j = 0; j < t.length; j++) {
    cur[0] = 0;
    for (let i = 1; i <= m; i++) cur[i] = Math.min(prev[i] + 1, cur[i - 1] + 1, prev[i - 1] + (p[i - 1] === t[j] ? 0 : 1));
    if (cur[m] <= k) ends.push([j, cur[m]]);
    [prev, cur] = [cur, prev];
  }
  return ends;
}

// Kleiner Levenshtein (nur für die Startsuche eines Treffers)
function lev(a, b) {
  const n = a.length, m = b.length;
  let prev = Array.from({ length: m + 1 }, (_, i) => i);
  for (let i = 1; i <= n; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[m];
}

// Treffer (in gefalteten Koordinaten) zu Bereichen [von, bis) mit Fehlerzahl
function approx(t, p, k) {
  if (!p || t.length < 1) return [];
  const ends = p.length <= 30 ? endsMyers(t, p, k) : endsSellers(t, p, k);
  const out = [];
  let i = 0;
  while (i < ends.length) {
    // zusammenhängende Endpositionen → die mit den wenigsten Fehlern nehmen
    let j = i, best = ends[i];
    while (j + 1 < ends.length && ends[j + 1][0] === ends[j][0] + 1) { j++; if (ends[j][1] <= best[1]) best = ends[j]; }
    const e = best[0] + 1;
    // Start: Fenster um e − m, geringster Abstand (kürzester bei Gleichstand ist ungünstig → längster)
    let bs = Math.max(0, e - p.length), bd = 1e9;
    for (let s = Math.max(0, e - p.length - k); s <= Math.min(e - 1, e - p.length + k); s++) {
      const d = lev(p, t.slice(s, e));
      if (d < bd || (d === bd && s < bs)) { bd = d; bs = s; }
    }
    out.push({ s: bs, e, d: Math.min(bd, best[1]) });
    i = j + 1;
  }
  return out;
}

/**
 * fuzzyFind(text, query, { fuzzy }) → [{ start, end, exact, dist }] im Original-Text.
 * exact: gleicher Text (Groß/Klein, Umlaut-/ß-Schreibweisen egal) – sonst ähnlich.
 */
export function fuzzyFind(text, query, { fuzzy = true } = {}) {
  const q1 = fold(query.trim(), false);
  if (!q1.s) return [];
  const t1 = fold(text, false);
  const hits = [];
  for (let i = t1.s.indexOf(q1.s); i >= 0; i = t1.s.indexOf(q1.s, i + q1.s.length)) {
    hits.push({ start: t1.a[i], end: t1.b[i + q1.s.length - 1], exact: true, dist: 0 });
  }
  if (!fuzzy) return hits;
  const q2 = fold(query.trim(), true), t2 = fold(text, true);
  if (!q2.s) return hits;
  const k = maxErrors(q2.s.length);
  for (const r of approx(t2.s, q2.s, k)) {
    const start = t2.a[r.s], end = t2.b[r.e - 1];
    if (start == null || end == null) continue;
    if (hits.some(h => start < h.end && end > h.start)) continue;     // schon als exakter Treffer da
    hits.push({ start, end, exact: false, dist: r.d });
  }
  return hits.sort((a, b) => a.start - b.start);
}

// Schneller Vorab-Test ohne Positionen (für die globale Suche): { exact, approx }
export function fuzzyCount(text, query, opts) {
  const h = fuzzyFind(text, query, opts);
  let exact = 0;
  for (const x of h) if (x.exact) exact++;
  return { exact, approx: h.length - exact, first: h[0] || null, hits: h };
}
