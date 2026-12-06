// ================= Kernaussagen-Spotlight (Smart-Highlighter ohne KI) =================
// Liest den Text der aktuellen Seite lokal über pdf.js (Textstücke + Koordinaten), zerlegt ihn
// in Sätze und bewertet jeden Satz rein rechnerisch – ohne Netz, ohne Modell:
//   • TF-IDF über die Sätze der Seite (seltene, aber wiederkehrende Begriffe = Kernbegriffe)
//   • Zusatzpunkte für Beträge (€, EUR, %), Daten & Fristen, Paragraphen (§, Art., Abs.),
//     Signalwörter („muss“, „spätestens“, „fällig“ …) und Überschriften
// Darstellung: Über der scharfen Seite liegt ein Nebel (vorab weichgezeichnetes Seitenbild +
// heller Schleier). Die besten Sätze werden aus dem Nebel „herausgeschnitten“ und bekommen einen
// weichen Korall-Schein. Nebel & Schein sind kleine Leinwände in CSS-Pixeln (1×) – ein Bild pro
// Frame kostet < 1 ms, Übergänge laufen per requestAnimationFrame mit 60 FPS.
//
// spotlightView({ pdf, pageNo, name, apply(pageIndex, groups) → Promise<boolean> })
//   groups: [{ text, rects: [{ x, y, w, h }] }] in Seitenpunkten (oben-links, wie pageInfos)

import { icon } from './icons.js';
import { haptic, reducedMotion, toast, esc } from './ui.js';
import { pageLines, readingOrder } from './reader.js';

// ---------------------------------------------------------------------------------
// Text → Sätze mit Geometrie
// ---------------------------------------------------------------------------------
const ABBR = new Set(('z b bzw ca vgl ggf evtl inkl exkl zzgl abs art nr s str tel fa hr fr dr prof dipl ing usw etc ff gem lt '
  + 'max min mind ggü i d r u a o ä e v w g m bspw sog insb jan feb mär apr jun jul aug sep sept okt nov dez st co kg ltd mio mrd '
  + 'no vs e g i e mr mrs ms inc approx dept fig vol').split(' '));

let mctx = null; const widths = new Map();
const cw = c => {
  let w = widths.get(c); if (w != null) return w;
  if (!mctx) { mctx = document.createElement('canvas').getContext('2d'); mctx.font = '20px Helvetica, Arial, sans-serif'; }
  w = Math.max(2, mctx.measureText(c).width); widths.set(c, w); return w;
};

/** Zeilen (Lesereihenfolge) → Zeichenstrom mit x-Position je Zeichen */
function charStream(lines, body) {
  const G = [];          // { ch, li, x0, x1 }
  const brk = new Set(); // Index im Strom, vor dem ein neuer Block beginnt
  const isBullet = t => /^([•●▪◦‣∙·\-–—*]|\(?\d{1,2}[.)]|\(?[a-z][.)])\s+/.test(t);
  lines.forEach((L, li) => {
    const prev = lines[li - 1];
    const head = L.size >= body * 1.16 && L.text.length < 160;
    L.head = head;
    if (prev) {
      const gap = L.top - prev.y;
      const newBlock = head || prev.head || prev.col !== L.col || gap > L.size * 0.95 || gap < -L.size * 0.6 || isBullet(L.text)
        || Math.abs(L.size - prev.size) > body * 0.15;
      // Silbentrennung am Zeilenende auflösen
      const last = G[G.length - 1];
      if (!newBlock && last && last.ch === '-' && /[a-zäöüß]/i.test(G[G.length - 2]?.ch || '') && /^[a-zäöüß]/.test(L.text)) {
        last.ch = '';          // Trennstrich unsichtbar, Geometrie bleibt
      } else {
        if (newBlock) brk.add(G.length);
        G.push({ ch: ' ', li: -1 });
      }
    }
    let prevPart = null;
    for (const p of L.parts) {
      if (prevPart) {
        const gap = p.x - (prevPart.x + prevPart.w);
        if (gap > p.size * 0.18 && !/\s$/.test(prevPart.str) && !/^\s/.test(p.str)) G.push({ ch: ' ', li });
      }
      // Zeichenbreiten proportional messen (Schrift ähnlich), auf die echte Breite des Stücks skaliert
      const s = p.str.replace(/\s+/g, ' '), ws = [...s].map(c => cw(c)), sum = ws.reduce((a, b) => a + b, 0) || 1;
      let x = p.x;
      for (let k = 0; k < s.length; k++) { const d = ws[k] / sum * p.w; G.push({ ch: s[k], li, x0: x, x1: x + d }); x += d; }
      prevPart = p;
    }
  });
  return { G, brk };
}

/** Zeichenstrom → Sätze */
function sentences(lines, body) {
  const { G, brk } = charStream(lines, body);
  const out = [];
  let a = 0;
  const push = b => {
    let s = a, e = b;
    while (s < e && (G[s].ch === ' ' || G[s].ch === '')) s++;
    while (e > s && (G[e - 1].ch === ' ' || G[e - 1].ch === '')) e--;
    a = b;
    if (e - s < 2) return;
    const chars = G.slice(s, e);
    const text = chars.map(c => c.ch).join('').replace(/\s+/g, ' ').trim();
    if (!/[\p{L}\p{N}]/u.test(text)) return;
    // Rechtecke: je Zeile von erstem bis letztem Zeichen
    const per = new Map();
    for (const c of chars) {
      if (c.li < 0 || c.x0 == null || c.ch === ' ') continue;
      const r = per.get(c.li);
      if (r) { r.x0 = Math.min(r.x0, c.x0); r.x1 = Math.max(r.x1, c.x1); } else per.set(c.li, { x0: c.x0, x1: c.x1 });
    }
    const rects = [...per].map(([li, r]) => {
      const L = lines[li];
      return { x: r.x0 - L.size * 0.12, y: L.y - L.size * 0.9, w: r.x1 - r.x0 + L.size * 0.24, h: L.size * 1.18 };
    });
    if (!rects.length) return;
    const head = [...per.keys()].every(li => lines[li].head);
    out.push({ text, rects, head });
  };
  for (let i = 0; i < G.length; i++) {
    if (brk.has(i) && i > a) { push(i); continue; }
    const ch = G[i].ch;
    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '…') continue;
    // weitere Satzzeichen/Anführungszeichen mitnehmen
    let j = i + 1;
    while (j < G.length && /[.!?…"“”»«')\]]/.test(G[j].ch)) j++;
    if (j < G.length && G[j].ch !== ' ') continue;                    // 1.200 · 12.03.2024 · z.B.
    let k = j; while (k < G.length && (G[k].ch === ' ' || G[k].ch === '')) k++;
    const next = G[k]?.ch || '';
    if (ch === '.') {
      // Wort vor dem Punkt
      let w = i - 1; while (w >= 0 && /[\p{L}\p{N}]/u.test(G[w].ch)) w--;
      const word = G.slice(w + 1, i).map(c => c.ch).join('');
      if (ABBR.has(word.toLowerCase())) continue;
      if (/^\d{1,2}$/.test(word) && next && /[\p{L}\d]/u.test(next)) continue;  // „12. März“, „3. Absatz“
      if (word.length === 1 && /\p{Lu}/u.test(word)) continue;        // Initialen „M. Müller“
      if (next && /\p{Ll}/u.test(next)) continue;                      // klein weiter → kein Satzende
    }
    push(j);
    i = j - 1;
  }
  if (a < G.length) push(G.length);
  // überlange Blöcke ohne Satzzeichen (Tabellen, Listen) zeilenweise teilen
  return out.flatMap(s => s.text.length > 420 && s.rects.length > 3 && !/[.!?]/.test(s.text.slice(0, -1))
    ? s.rects.map(r => ({ text: s.text, rects: [r], head: s.head, part: true })) : [s]);
}

// ---------------------------------------------------------------------------------
// Bewertung (TF-IDF + Muster)
// ---------------------------------------------------------------------------------
const STOP = new Set(('der die das den dem des ein eine einer eines einem einen und oder aber auch als am an auf aus bei bis '
  + 'durch für gegen hinter in im ins mit nach neben ohne seit über um unter von vom vor während wegen zu zum zur zwischen '
  + 'ist sind war waren wird werden wurde wurden sein seine seiner ihr ihre ihren ihrem hat haben hatte hatten kann können '
  + 'soll sollen sollte darf dürfen will wollen mag mögen nicht kein keine keiner noch nur schon sehr so wie wo was wer wenn '
  + 'dass daß ob weil denn doch da dann also hier dort dies diese dieser dieses diesem diesen jene jener man sich sie er es '
  + 'wir ihr ich du uns euch mich mir dich dir ihm ihn alle allen aller alles andere anderen mehr viel viele einige jeder jede '
  + 'jedes etwa sowie bzw ggf bitte sehr geehrte geehrter damen herren freundlichen grüßen mfg seite '
  + 'the a an and or but of to in on at by for with from as is are was were be been being this that these those it its '
  + 'we you he she they them our your their not no yes can could will would shall should may might have has had do does did '
  + 'there here which who whom what when where why how all any each more most other some such than too very').split(' '));
const SIGNAL = /\b(muss|müssen|musst|verpflichtet|pflicht|frist|fristen|spätestens|fällig|fälligkeit|zahlbar|zahlung|zahlen|überweis\w*|kündig\w*|haft\w*|vertrag\w*|gilt|gelten|beträgt|betragen|gesamt\w*|summe|ergebnis|fazit|zusammenfassend|insgesamt|wichtig\w*|achtung|hinweis|beachten|unbedingt|erforderlich|notwendig|ausschließlich|verbindlich|garantie|gewährleistung|mahnung|rechnung|termin|deadline|must|required|due|total|important|note|warning|result|conclusion|summary)\b/giu;
const MONEY = /(\d[\d.'\s]*,\d{2}\s?(€|eur|euro|chf|usd|\$)|(€|eur|chf|usd|\$)\s?\d[\d.,']*|\d[\d.,']*\s?(€|eur\b|euro\b|chf\b|usd\b|tsd\.?\s?€|mio\.?\s?€))/giu;
const DATE = /(\b\d{1,2}\.\s?\d{1,2}\.\s?(\d{2}|\d{4})\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\.\s?(januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)\b|\b(januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember|january|february|march|june|july|october|december)\s+\d{4}\b|\b(bis zum|bis spätestens|innerhalb von|binnen)\b)/giu;
const PARA = /(§{1,2}\s?\d+\w*|\bart(ikel|\.)\s?\d+|\babs(atz|\.)\s?\d+|\bziff(er|\.)\s?\d+|\bnr\.\s?\d+|\b(bgb|hgb|stgb|zpo|dsgvo|ustg|estg|ao)\b)/giu;
const PCT = /\d[\d.,]*\s?(%|prozent|percent)/giu;
const count = (re, s) => (s.match(re) || []).length;
const words = s => (s.toLowerCase().match(/[\p{L}][\p{L}\p{N}-]{2,}/gu) || []).filter(w => !STOP.has(w));
// grobes Stemming, damit „Vertrag/Vertrages/Verträge“ zusammenfallen
const stem = w => w.length > 5 ? w.replace(/(ungen|ung|en|er|es|em|e|n|s)$/u, '') : w;

/** Sätze bewerten; gibt Kernbegriffe der Seite zurück */
export function scoreSentences(list) {
  const N = list.length || 1, df = new Map();
  const toks = list.map(s => words(s.text).map(stem));
  toks.forEach(t => new Set(t).forEach(w => df.set(w, (df.get(w) || 0) + 1)));
  const idf = w => Math.log(1 + N / (df.get(w) || 1));
  // Kernbegriffe: kommen mehrfach vor, aber nicht in fast jedem Satz
  const pageTf = new Map(), surface = new Map();
  toks.flat().forEach(w => pageTf.set(w, (pageTf.get(w) || 0) + 1));
  // Anzeigeform je Wortstamm: häufigste Originalschreibweise (mit Großbuchstaben)
  list.forEach(s => (s.text.match(/[\p{L}][\p{L}\p{N}-]{2,}/gu) || []).forEach(o => {
    const st = stem(o.toLowerCase()), m = surface.get(st) || new Map();
    m.set(o, (m.get(o) || 0) + 1); surface.set(st, m);
  }));
  const key = new Map([...pageTf].filter(([w, n]) => n >= 2 && (df.get(w) || 0) < N * 0.6 && w.length > 3)
    .map(([w, n]) => [w, Math.log(1 + n) * idf(w)]).sort((a, b) => b[1] - a[1]).slice(0, 12));
  list.forEach((s, i) => {
    const t = toks[i], tf = new Map();
    t.forEach(w => tf.set(w, (tf.get(w) || 0) + 1));
    let tfidf = 0; tf.forEach((n, w) => { tfidf += (1 + Math.log(n)) * idf(w); });
    tfidf /= Math.sqrt(Math.max(4, t.length));
    let kern = 0; tf.forEach((n, w) => { if (key.has(w)) kern += key.get(w); });
    const x = s.text;
    const money = count(MONEY, x), date = count(DATE, x), para = count(PARA, x), pct = count(PCT, x), sig = count(SIGNAL, x);
    const nums = Math.min(3, count(/\d+/g, x));
    let sc = tfidf + kern * 0.35 + money * 2.4 + date * 1.8 + para * 1.9 + pct * 1.2 + Math.min(3, sig) * 1.1 + nums * 0.25;
    if (s.head) sc += 1.2;
    const nw = x.split(/\s+/).length;
    if (nw < 4 && !s.head && !money && !date && !para) sc *= 0.45;          // Bruchstücke, Grußformeln
    if (nw > 60) sc *= 0.85;                                       // Bandwurmsätze leicht dämpfen
    s.score = sc; s.hits = { money, date, para, pct, sig };
    s.len = x.length;
  });
  return [...key.keys()].map(w => [...(surface.get(w) || new Map([[w, 1]]))].sort((a, b) => b[1] - a[1])[0][0]);
}

// ---------------------------------------------------------------------------------
// Ansicht
// ---------------------------------------------------------------------------------
async function analyzePage(pdf, pageNo) {
  const { lines, w, h } = await pageLines(pdf, pageNo);
  if (!lines.length) return { list: [], w, h };
  const sz = {}; lines.forEach(l => { const k = Math.round(l.size * 2) / 2; sz[k] = (sz[k] || 0) + l.text.length; });
  const body = +(Object.entries(sz).sort((a, b) => b[1] - a[1])[0]?.[0] || 10);
  const ordered = readingOrder(lines, w);
  const list = sentences(ordered, body);
  const keys = scoreSentences(list);
  // Rang (0 = wichtigster)
  [...list].sort((a, b) => b.score - a.score).forEach((s, r) => s.rank = r);
  return { list, w, h, keys };
}

const CORAL = [255, 112, 84];

export function spotlightView({ pdf, pageNo = 1, name = '', apply }) {
  return new Promise(resolve => {
    const reduced = reducedMotion();
    const el = document.createElement('div');
    el.className = 'spl';
    el.innerHTML = `
      <div class="spl-top">
        <button class="spl-x" data-x aria-label="Schließen">${icon('x')}</button>
        <div class="spl-title"><b>Kernaussagen-Spotlight</b><span data-sub>${esc(name)}</span></div>
        <div class="spl-nav"><button data-pg="-1" aria-label="Vorige Seite">${icon('chevronLeft')}</button><button data-pg="1" aria-label="Nächste Seite">${icon('chevronRight')}</button></div>
      </div>
      <div class="spl-stage" data-stage>
        <div class="spl-page" data-page>
          <canvas class="spl-c" data-c></canvas>
          <canvas class="spl-fog" data-fog></canvas>
          <canvas class="spl-glow" data-glow></canvas>
        </div>
        <div class="spl-load" data-load><span class="xpl-spin"></span>Sätze werden bewertet …</div>
      </div>
      <div class="spl-panel">
        <div class="spl-keys" data-keys></div>
        <label class="spl-sl"><span>Kernaussagen</span><input type="range" min="10" max="50" step="1" value="25" data-pct aria-label="Anteil der Seite"><b data-pv>25 %</b></label>
        <p class="spl-tip" data-tip>Tippe auf einen Satz, um ihn hinzuzufügen oder herauszunehmen.</p>
        <div class="spl-btns">
          <button class="spl-copy" data-copy aria-label="Kernaussagen kopieren">${icon('copy')}</button>
          <button class="spl-apply" data-apply>${icon('highlight')}<span>Als Markierung ins PDF übernehmen</span></button>
        </div>
      </div>`;
    document.body.appendChild(el);
    document.body.classList.add('spl-open');
    requestAnimationFrame(() => el.classList.add('show'));
    const $ = s => el.querySelector(s);
    const stage = $('[data-stage]'), pageEl = $('[data-page]'), cv = $('[data-c]'), fog = $('[data-fog]'), glow = $('[data-glow]');
    const fg = fog.getContext('2d'), gg = glow.getContext('2d');
    const pctIn = $('[data-pct]');

    let dead = false, cur = pageNo, data = null, W = 300, H = 400, k = 1, blur = null, pct = 25, gen = 0;
    const over = new Map();          // manuell: Satz-Index → true/false

    // ---------- Zustand je Satz ----------
    // a = aktuelle Sichtbarkeit (0 Nebel … 1 Spotlight), t = Ziel, d = Startverzögerung (Einblenden)
    const targets = () => {
      if (!data) return;
      const L = data.list, total = L.reduce((s, x) => s + x.len, 0) || 1;
      const byRank = [...L].sort((a, b) => a.rank - b.rank);
      let acc = 0; const on = new Set();
      for (const s of byRank) { if (acc / total >= pct / 100) break; on.add(s); acc += s.len; }
      L.forEach((s, i) => { s.t = over.has(i) ? (over.get(i) ? 1 : 0) : on.has(s) ? 1 : 0; });
      const n = L.filter(s => s.t).length;
      $('[data-pv]').textContent = `${pct} %`;
      $('[data-apply]').disabled = !n;
      $('[data-sub]').textContent = `Seite ${cur} von ${pdf.numPages} · ${n} ${n === 1 ? 'Kernaussage' : 'Kernaussagen'}`;
    };

    // ---------- Zeichnen (1× CSS-Pixel, sehr schnell) ----------
    const rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); };
    const draw = () => {
      if (!data) return;
      fg.globalCompositeOperation = 'source-over'; fg.globalAlpha = 1; fg.shadowBlur = 0;
      fg.clearRect(0, 0, W, H);
      if (blur) fg.drawImage(blur, 0, 0, W, H);
      fg.fillStyle = 'rgba(247,244,241,.64)'; fg.fillRect(0, 0, W, H);
      // Spotlight-Sätze aus dem Nebel schneiden (weiche Kante über verschobenen Schatten)
      fg.globalCompositeOperation = 'destination-out';
      const off = W + 200;
      fg.shadowOffsetX = off; fg.shadowOffsetY = 0; fg.shadowBlur = 4; fg.fillStyle = '#000';
      gg.clearRect(0, 0, W, H);
      gg.shadowOffsetX = 0; gg.shadowBlur = 10;
      for (const s of data.list) {
        const a = s.a; if (a < 0.01) continue;
        fg.shadowColor = `rgba(0,0,0,${a})`;
        gg.shadowColor = `rgba(${CORAL},${0.8 * a})`; gg.fillStyle = `rgba(${CORAL},${0.3 * a})`;
        for (const r of s.rects) {
          const x = r.x * k, y = r.y * k, w = r.w * k, h = r.h * k;
          rr(fg, x - 1 - off, y, w + 2, h, 3); fg.fill();
          rr(gg, x, y, w, h, Math.min(5, h / 3)); gg.fill();
        }
      }
      fg.shadowColor = 'transparent';
    };

    // ---------- Animation ----------
    let raf = 0, last = 0;
    const step = now => {
      raf = 0; if (dead || !data) return;
      const dt = Math.min(50, now - (last || now)); last = now;
      let busy = false;
      for (const s of data.list) {
        if (s.d > 0) { s.d -= dt; busy = true; continue; }
        const diff = s.t - s.a;
        if (Math.abs(diff) < 0.004) { s.a = s.t; continue; }
        s.a += diff * (1 - Math.pow(0.0006, dt / 1000 * (s.t > s.a ? 1.6 : 2.2)));   // weiches Annähern
        busy = true;
      }
      draw();
      if (busy) raf = requestAnimationFrame(step); else last = 0;
    };
    const kick = () => {
      if (reduced) { data?.list.forEach(s => { s.a = s.t; s.d = 0; }); draw(); return; }
      if (!raf) { last = 0; raf = requestAnimationFrame(step); }
    };

    // ---------- Seite laden ----------
    const layout = () => {
      const r = stage.getBoundingClientRect();
      const ar = data ? data.w / data.h : 0.707;
      W = Math.floor(Math.min(r.width - 24, 820)); H = Math.round(W / ar);
      k = data ? W / data.w : 1;
      pageEl.style.width = W + 'px'; pageEl.style.height = H + 'px';
      fog.width = glow.width = W; fog.height = glow.height = H;
      draw();
    };
    async function load(no) {
      const my = ++gen;
      over.clear(); data = null;
      $('[data-load]').classList.remove('done');
      el.classList.remove('ready');
      $('[data-keys]').innerHTML = '';
      el.querySelectorAll('[data-pg]').forEach(b => b.disabled = true);
      try {
        const page = await pdf.getPage(no);
        const res = await analyzePage(pdf, no);
        if (dead || my !== gen) return;
        data = res; cur = no; layout();
        // scharfes Seitenbild nach Display-Auflösung (Fläche gedeckelt wegen iOS-Speicher)
        const v = page.getViewport({ scale: 1 });
        let sc = W * Math.min(3, devicePixelRatio || 1) / v.width;
        const maxPx = 4.2e6; if (v.width * v.height * sc * sc > maxPx) sc = Math.sqrt(maxPx / (v.width * v.height));
        const vp = page.getViewport({ scale: sc });
        cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
        try { await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; }
        finally { try { page.cleanup(); } catch {} }           // dekodierte Seitenbilder sofort frei
        if (dead || my !== gen) return;
        pageEl.classList.add('in');
        // Nebel-Vorlage: stark verkleinert = weichgezeichnet (ohne ctx.filter, läuft überall)
        if (blur) blur.width = blur.height = 0;                // Vorlage der vorigen Seite freigeben
        blur = document.createElement('canvas');
        blur.width = Math.max(8, Math.round(W / 7)); blur.height = Math.max(8, Math.round(H / 7));
        const bg = blur.getContext('2d'); bg.imageSmoothingQuality = 'high';
        bg.fillStyle = '#fff'; bg.fillRect(0, 0, blur.width, blur.height);    // pdf.js-Leinwand kann durchsichtig sein
        bg.drawImage(cv, 0, 0, blur.width, blur.height);
        $('[data-load]').classList.add('done');
        el.querySelectorAll('[data-pg]').forEach(b => b.disabled = cur + +b.dataset.pg < 1 || cur + +b.dataset.pg > pdf.numPages);
        if (!data.list.length) {
          $('[data-tip]').textContent = 'Auf dieser Seite gibt es keinen lesbaren Text (Scan?). Tipp: Erst die Texterkennung (OCR) nutzen.';
          $('[data-apply]').disabled = true; $('[data-sub]').textContent = `Seite ${cur} von ${pdf.numPages}`;
          fog.style.opacity = 0; glow.style.opacity = 0; return;
        }
        $('[data-tip]').textContent = 'Tippe auf einen Satz, um ihn hinzuzufügen oder herauszunehmen.';
        $('[data-keys]').innerHTML = (data.keys || []).slice(0, 6).map(w => `<span>${esc(w)}</span>`).join('');
        data.list.forEach(s => { s.a = 0; s.t = 0; s.d = reduced ? 0 : 260 + Math.min(14, s.rank) * 70; });
        targets(); fog.style.opacity = glow.style.opacity = '';
        el.classList.add('ready');
        kick();
      } catch (e) {
        console.error(e);
        if (my !== gen) return;
        $('[data-load]').classList.add('done');
        $('[data-tip]').textContent = 'Diese Seite konnte nicht gelesen werden.';
        el.querySelectorAll('[data-pg]').forEach(b => b.disabled = cur + +b.dataset.pg < 1 || cur + +b.dataset.pg > pdf.numPages);
      }
    }
    const ro = new ResizeObserver(() => { if (data) layout(); });
    ro.observe(stage);

    // ---------- Bedienung ----------
    let pending = 0;
    pctIn.addEventListener('input', () => {
      pct = +pctIn.value; over.clear();
      if (pending) return;
      pending = requestAnimationFrame(() => { pending = 0; targets(); kick(); });
    });
    pctIn.addEventListener('change', () => haptic());
    // Tippen: Satz hinzufügen/herausnehmen (Scrollen bleibt nativ)
    let down = null;
    pageEl.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    pageEl.addEventListener('pointerup', e => {
      if (!down || !data) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8 || performance.now() - down.t > 600; down = null;
      if (moved) return;
      const b = pageEl.getBoundingClientRect(), px = (e.clientX - b.left) / k, py = (e.clientY - b.top) / k;
      const i = data.list.findIndex(s => s.rects.some(r => px >= r.x - 2 && px <= r.x + r.w + 2 && py >= r.y - 1 && py <= r.y + r.h + 1));
      if (i < 0) return;
      haptic(); over.set(i, !data.list[i].t); targets(); kick();
    });
    pageEl.addEventListener('pointercancel', () => { down = null; });
    el.querySelectorAll('[data-pg]').forEach(b => b.onclick = () => {
      const n = cur + +b.dataset.pg; if (n < 1 || n > pdf.numPages) return;
      haptic(); stage.scrollTop = 0; load(n);
    });
    const chosen = () => (data?.list || []).filter(s => s.t);
    $('[data-copy]').onclick = async () => {
      const txt = chosen().sort((a, b) => data.list.indexOf(a) - data.list.indexOf(b)).map(s => '• ' + s.text).join('\n');
      if (!txt) return;
      try { await navigator.clipboard.writeText(txt); haptic(); toast('Kernaussagen kopiert'); } catch { toast('Kopieren nicht möglich', true); }
    };
    $('[data-apply]').onclick = async () => {
      const ch = chosen(); if (!ch.length || !apply) return;
      haptic();
      const btn = $('[data-apply]'); btn.disabled = true;
      // Ein Satz kann in mehrere Stücke geteilt sein (Tabellen) – je Rechteck-Gruppe eine Markierung
      const groups = ch.map(s => ({ text: s.text, rects: s.rects.map(r => ({ ...r })) }));
      let ok = false;
      try { ok = await apply(cur - 1, groups); } catch (e) { console.error(e); }
      if (ok) { toast(`${groups.length} ${groups.length === 1 ? 'Kernaussage' : 'Kernaussagen'} markiert`); close(); }
      else { btn.disabled = false; toast('Markieren hat nicht geklappt', true); }
    };

    // ---------- Schließen ----------
    const close = () => {
      if (dead) return; dead = true;
      cancelAnimationFrame(raf); cancelAnimationFrame(pending); ro.disconnect();
      removeEventListener('keydown', onKey);
      el.classList.remove('show');
      setTimeout(() => {
        el.remove(); document.body.classList.remove('spl-open');
        cv.width = cv.height = 0; if (blur) { blur.width = blur.height = 0; blur = null; }   // Seitenbild (bis 4,2 MP) frei
      }, reduced ? 0 : 280);
      resolve();
    };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    addEventListener('keydown', onKey);
    $('[data-x]').onclick = () => { haptic(); close(); };

    load(Math.max(1, Math.min(pdf.numPages, pageNo)));
  });
}
