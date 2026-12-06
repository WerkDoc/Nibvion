// ================= Magische Lupe (OCR & Übersetzen) =================
// Runde Glaslinse über dem PDF: zeigt den Ausschnitt darunter leicht vergrößert.
// Beim Loslassen wird der Text unter dem Glas gelesen – digitaler PDF-Text über pdf.js
// (getTextContent, Koordinaten-Abgleich), bei gescannten Stellen lokal per Tesseract –
// und mit der Logik aus translate.js übersetzt (DeepL oder Offline-Wörterbuch).
// Während des Ziehens läuft nur ein drawImage pro Frame → bleibt flüssig.
// Zweiter Modus „Rechteck“: Bereich auf der Seite aufziehen → derselbe Lese-/Übersetzungsweg,
// Ergebnis in einer Karte direkt unter der Markierung.
import { icon } from './icons.js';
import { toast, esc, haptic } from './ui.js';
import { settings } from './settings.js';

const ZOOM = 1.6;                 // Vergrößerung im Glas
const MIN_D = 140, MAX_D = 340;   // Linsendurchmesser (CSS-Pixel)
const DEBOUNCE = 260;             // Pause nach dem Loslassen, bevor gelesen wird (ms)
const TAP = 6;                    // Bewegung unter 6 px = Tippen (Button), darüber = Leiste ziehen
const EDGE = 8;                   // Mindestabstand der Modus-Leiste zum Bildschirmrand

// Position der verschobenen Modus-Leiste (Viewport, oben links) – bleibt für die Sitzung erhalten
let modePos = null;
try { modePos = JSON.parse(sessionStorage.getItem('nibvion-ml-mode')) || null; } catch {}

/**
 * ctx: {
 *   host: Element, in das die Linse kommt (Editor),
 *   scroller: Scroll-Container der Seiten,
 *   pages: () => [{ el, canvas, rs }], infos: () => [{ w, h }],
 *   loadText: i => Promise<[{ str, x, top, w, h, base, size }]> (PDF-Einheiten, oben links),
 *   pdfPage: i => Promise<pdf.js-Seite>,
 *   onClose: () => void,
 * }
 */
export function magicLens(ctx) {
  const st = {
    d: Math.min(MAX_D, Math.max(MIN_D, +settings.get('lensSize') || 210)),
    x: innerWidth / 2, y: innerHeight * 0.42,     // Mittelpunkt (Viewport-Koordinaten)
    view: settings.get('lensView') === 'orig' ? 'orig' : 'tr',
    target: settings.get('trTarget') || 'DE',
    orig: '', tr: {}, src: '', lang: '', offline: false, gen: 0, busy: false, peek: false,
    mode: 'lens',             // 'lens' (runde Linse) | 'rect' (Bereich aufziehen)
    rect: null,               // Markierung in PDF-Einheiten: { i, x0, y0, x1, y1 }
    done: false,              // Lesen der Markierung abgeschlossen (auch ohne Treffer)
  };
  const el = document.createElement('div');
  el.className = 'mlens';
  el.innerHTML = `
    <div class="ml-glass" data-drag>
      <canvas class="ml-zoom"></canvas>
      <div class="ml-text" hidden><div class="ml-text-in"></div></div>
      <div class="ml-shine"></div>
      <div class="ml-load" hidden><i></i><i></i><i></i></div>
    </div>
    <button class="ml-x" aria-label="Lupe schließen">✕</button>
    <div class="ml-grip" aria-label="Größe ändern"></div>
    <div class="ml-bar">
      <div class="ml-seg"><button data-v="orig">Original</button><button data-v="tr">Übersetzung</button></div>
      <label class="ml-lang" aria-label="Zielsprache"><span></span><select></select></label>
      <button class="ml-copy" aria-label="Text kopieren">${icon('copy')}</button>
    </div>`;
  ctx.host.appendChild(el);

  // Modus-Umschalter (kompaktes Pill-Toggle oben über der Seite)
  const mode = document.createElement('div');
  mode.className = 'ml-mode';
  mode.innerHTML = `
    <span class="mm-grip" aria-hidden="true">⋮⋮</span>
    <div class="mm-seg" role="tablist" aria-label="Modus der Lupe">
      <button data-m="lens" role="tab">${icon('search')}<span>Lupe</span></button>
      <button data-m="rect" role="tab"><i class="mm-rect"></i><span>Rechteck</span></button>
    </div>
    <button class="mm-x" aria-label="Lupe schließen">✕</button>`;
  ctx.host.appendChild(mode);

  // Rechteck-Modus: Fläche über dem Seitenbereich zum Aufziehen, Rahmen + Ergebnis-Karte
  const ov = document.createElement('div');
  ov.className = 'mrect';
  ov.hidden = true;
  ov.innerHTML = `
    <div class="mr-hint">Mit dem Finger einen Bereich aufziehen<small>Zwei Finger: Seite scrollen</small></div>
    <div class="mr-box" hidden></div>
    <div class="mr-card" hidden>
      <div class="mr-head">
        <div class="ml-seg"><button data-v="orig">Original</button><button data-v="tr">Übersetzung</button></div>
        <label class="ml-lang" aria-label="Zielsprache"><span></span><select></select></label>
        <button class="ml-copy" aria-label="Text kopieren">${icon('copy')}</button>
        <button class="mr-x" aria-label="Ergebnis schließen">✕</button>
      </div>
      <div class="mr-out"></div>
      <div class="ml-load" hidden><i></i><i></i><i></i></div>
      <button class="mr-new">Neue Markierung</button>
    </div>`;
  ctx.host.appendChild(ov);
  const box = ov.querySelector('.mr-box'), card = ov.querySelector('.mr-card'), out = ov.querySelector('.mr-out');
  const hint = ov.querySelector('.mr-hint'), cardLoad = card.querySelector('.ml-load');
  const all = q => [...el.querySelectorAll(q), ...ov.querySelectorAll(q)];
  const glass = el.querySelector('.ml-glass'), cv = el.querySelector('.ml-zoom'), cx = cv.getContext('2d');
  const txt = el.querySelector('.ml-text'), txtIn = txt.firstElementChild, load = el.querySelector('.ml-load');
  const sels = all('select'), langLbls = all('.ml-lang span');

  // Sprachen erst bei Bedarf aus translate.js (zieht keine Scanner-Module beim Editor-Start)
  let T = null, M = null;
  const tmod = () => T ??= import('./translate.js').then(m => (M = m));
  tmod().then(m => {
    const opts = m.LANGS.map(l => `<option value="${l[0]}"${l[0] === st.target ? ' selected' : ''}>${esc(l[1])}</option>`).join('');
    sels.forEach(s => s.innerHTML = opts);
    syncBar();
  });

  // ---------- Darstellung ----------
  const place = () => {
    // Glas bleibt ganz im Seitenbereich (nicht unter Kopfleiste/Rändern – sonst ist ✕ verdeckt)
    const b = ctx.scroller.getBoundingClientRect(), H = innerHeight;
    const fit = (v, lo, hi) => hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v));
    st.d = Math.min(st.d, Math.max(MIN_D, Math.min(b.width, b.height) - 16));
    const r = st.d / 2;
    st.x = fit(st.x, b.left + r + 4, b.right - r - 4);
    st.y = fit(st.y, b.top + r + 6, b.bottom - r - 6);
    el.style.setProperty('--d', st.d + 'px');
    el.style.transform = `translate3d(${st.x - r}px, ${st.y - r}px, 0)`;
    // Leiste unter die Linse, am unteren Rand lieber darüber
    el.classList.toggle('bar-up', st.y + r + 64 > H - 20);
  };
  const dpr = () => Math.min(2, devicePixelRatio || 1);
  const sizeCanvas = () => { const n = Math.round(st.d * dpr()); if (cv.width !== n) { cv.width = cv.height = n; } };

  // Seite unter dem Mittelpunkt
  const pageAt = () => {
    const ps = ctx.pages();
    for (let i = 0; i < ps.length; i++) {
      const r = ps[i].el.getBoundingClientRect();
      if (st.x >= r.left && st.x <= r.right && st.y >= r.top && st.y <= r.bottom) return { i, p: ps[i], r };
    }
    return null;
  };

  let raf = 0;
  const draw = () => {
    raf = 0; sizeCanvas();
    const n = cv.width, k = dpr();
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.fillStyle = getComputedStyle(ctx.scroller).backgroundColor || '#2a2d33';
    cx.fillRect(0, 0, n, n);
    // Alle Seiten, die das Glas berühren (auch zwischen zwei Seiten)
    const half = st.d / 2 / ZOOM;
    for (const p of ctx.pages()) {
      const r = p.el.getBoundingClientRect();
      if (r.right < st.x - half || r.left > st.x + half || r.bottom < st.y - half || r.top > st.y + half) continue;
      const c = p.canvas;
      // Rechteck der Seite im Glas (CSS-Pixel des Glases × dpr)
      const gx = (r.left - (st.x - half)) * ZOOM * k, gy = (r.top - (st.y - half)) * ZOOM * k;
      const gw = r.width * ZOOM * k, gh = r.height * ZOOM * k;
      cx.fillStyle = '#fff'; cx.fillRect(gx, gy, gw, gh);
      if (c && c.width && p.rs) {
        // nur den sichtbaren Teil kopieren (schnell, auch bei großen Seiten)
        const sx = c.width / r.width, sy = c.height / r.height;
        const x0 = Math.max(0, (st.x - half - r.left)), y0 = Math.max(0, (st.y - half - r.top));
        const x1 = Math.min(r.width, st.x + half - r.left), y1 = Math.min(r.height, st.y + half - r.top);
        if (x1 > x0 && y1 > y0) cx.drawImage(c, x0 * sx, y0 * sy, (x1 - x0) * sx, (y1 - y0) * sy,
          gx + x0 * ZOOM * k, gy + y0 * ZOOM * k, (x1 - x0) * ZOOM * k, (y1 - y0) * ZOOM * k);
      }
      // Anmerkungen/Zeichnungen (SVG-Ebene) zeichnen wir nicht nach – das Glas zeigt die Seite selbst
    }
  };
  const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };

  // ---------- Text unter dem Glas ----------
  // Bereich, den das Glas zeigt (in PDF-Einheiten der Seite)
  // Jede Region liefert: span(t) → [links, rechts] auf Höhe des Textstücks (oder null),
  // read = Lesebereich für OCR, inside(x, y) = Wortmitte zählt, k = Render-Maßstab für OCR.
  const regionOf = hit => {
    const info = ctx.infos()[hit.i], s = info.w / hit.r.width;
    const cx = (st.x - hit.r.left) * s, cy = (st.y - hit.r.top) * s, R = st.d / 2 / ZOOM * s;
    return {
      info,
      span: t => {
        const dy = Math.abs(t.top + t.h / 2 - cy);
        if (dy > R + t.h * 0.2) return null;
        const half = Math.sqrt(Math.max(0, R * R - Math.min(dy, R) ** 2));       // halbe Sehnenlänge auf Zeilenhöhe
        return [cx - half, cx + half];
      },
      // Breiter lesen als das Glas (ganze Wörter am Rand), danach nur Wörter mit Mitte im Kreis behalten
      read: { x0: cx - R * 1.9, y0: cy - R * 1.15, x1: cx + R * 1.9, y1: cy + R * 1.15 },
      inside: (x, y) => Math.hypot(x - cx, y - cy) <= R,
      k: Math.min(6, Math.max(1, 1000 / (R * 2))),                              // Glas ≈ 1000 px → gut lesbar für Tesseract
    };
  };
  const rectRegion = q => {
    const info = ctx.infos()[q.i], w = q.x1 - q.x0, h = q.y1 - q.y0;
    return {
      info,
      span: t => { const my = t.top + t.h / 2; return my < q.y0 - t.h * 0.2 || my > q.y1 + t.h * 0.2 ? null : [q.x0, q.x1]; },
      read: { x0: q.x0 - 28, y0: q.y0 - 4, x1: q.x1 + 28, y1: q.y1 + 4 },
      inside: (x, y) => x >= q.x0 && x <= q.x1 && y >= q.y0 && y <= q.y1,
      // groß genug für gute Erkennung, aber nie riesige Canvas-Flächen (iOS-Speicher)
      k: Math.min(6, Math.max(1.5, 1400 / Math.max(w, h)), Math.sqrt(12e6 / Math.max(1, (w + 56) * (h + 8)))),
    };
  };

  // Digitaler Text: Textstücke, die die Region schneiden; pro Zeile nur der Teil in der Region (auf Wortgrenzen)
  function digitalText(items, g) {
    const rows = [];
    for (const t of items) {
      const sp = g.span(t); if (!sp) continue;
      const a = Math.max(t.x, sp[0]), b = Math.min(t.x + t.w, sp[1]);
      if (b - a < Math.min(t.w, t.size) * 0.35) continue;
      let s = t.str;
      if (a > t.x + 0.5 || b < t.x + t.w - 0.5) {
        const n = s.length, i0 = Math.floor((a - t.x) / t.w * n), i1 = Math.ceil((b - t.x) / t.w * n);
        // auf ganze Wörter erweitern
        let p = i0; while (p > 0 && /\S/.test(s[p - 1])) p--;
        let q = i1; while (q < n && /\S/.test(s[q])) q++;
        s = s.slice(p, q);
      }
      s = s.replace(/\s+/g, ' ').trim(); if (!s) continue;
      let row = rows.find(r => Math.abs(r.base - t.base) < t.size * 0.45);
      if (!row) rows.push(row = { base: t.base, size: t.size, parts: [] });
      row.parts.push({ x: t.x, s });
    }
    rows.sort((p, q) => p.base - q.base);
    let out = '', prev = null;
    for (const r of rows) {
      const line = r.parts.sort((p, q) => p.x - q.x).map(p => p.s).join(' ').replace(/\s{2,}/g, ' ');
      if (!out) out = line;
      else if (/\p{L}[-‐]$/u.test(out) && /^\p{Ll}/u.test(line)) out = out.slice(0, -1) + line;     // Silbentrennung
      else out += (prev && r.base - prev.base > prev.size * 2.1 ? '\n\n' : /[.!?:]$/.test(out) ? '\n' : ' ') + line;
      prev = r;
    }
    return out.trim();
  }

  // Gescannte Stelle: Ausschnitt scharf neu rendern (pdf.js) – sonst aus dem Seiten-Canvas schneiden
  async function ocrText(hit, g) {
    const x0 = Math.max(0, g.read.x0), y0 = Math.max(0, g.read.y0);
    const w = Math.min(g.info.w, g.read.x1) - x0, h = Math.min(g.info.h, g.read.y1) - y0;
    if (w < 4 || h < 4) return '';
    const k = g.k;
    const c = document.createElement('canvas'); c.width = Math.ceil(w * k); c.height = Math.ceil(h * k);
    const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    let done = false;
    try {
      // Ausschnitt scharf neu rendern (pdf.js) – nicht den unscharfen Bildschirm-Canvas hochskalieren
      const page = await ctx.pdfPage(hit.i);
      const vp = page.getViewport({ scale: k, offsetX: -x0 * k, offsetY: -y0 * k });
      await page.render({ canvasContext: x, viewport: vp }).promise;
      try { page.cleanup(); } catch {}                         // dekodierte Bilder freigeben (große Scans)
      done = true;
    } catch (e) { console.warn('Lupe: Ausschnitt rendern', e); }
    if (!done && hit.p.canvas?.width) {
      const sx = hit.p.canvas.width / g.info.w;
      x.drawImage(hit.p.canvas, x0 * sx, y0 * sx, w * sx, h * sx, 0, 0, c.width, c.height);
    }
    let words;
    try { const { lensWords } = await import('./ocr.js'); words = await lensWords(c); }
    finally { c.width = c.height = 0; }                        // auch bei OCR-Fehler freigeben
    const lines = new Map();
    for (const wd of words) {
      const mx = (wd.b[0] + wd.b[2]) / 2, my = (wd.b[1] + wd.b[3]) / 2;
      if (!g.inside(x0 + mx / k, y0 + my / k)) continue;
      if (!lines.has(wd.line)) lines.set(wd.line, []);
      lines.get(wd.line).push(wd);
    }
    let out = '';
    [...lines.values()].sort((a, b) => a[0].b[1] - b[0].b[1]).forEach(ws => {
      const t = ws.sort((a, b) => a.b[0] - b.b[0]).map(v => v.t).join(' ');
      if (!out) out = t;
      else if (/\p{L}[-‐]$/u.test(out) && /^\p{Ll}/u.test(t)) out = out.slice(0, -1) + t;
      else out += (/[.!?:]$/.test(out) ? '\n' : ' ') + t;
    });
    return out.trim();
  }

  let deb = 0;
  const schedule = (ms = DEBOUNCE) => { clearTimeout(deb); deb = setTimeout(read, ms); };
  const invalidate = () => { st.gen++; clearTimeout(deb); st.orig = ''; st.tr = {}; st.src = ''; st.done = false; setBusy(false); showText(); };

  // Seite der Markierung (aktuelle Bildschirmlage)
  const rectHit = () => {
    const q = st.rect, p = q && ctx.pages()[q.i];
    return p ? { i: q.i, p, r: p.el.getBoundingClientRect() } : null;
  };

  async function read() {
    const my = ++st.gen;
    const rect = st.mode === 'rect';
    const hit = rect ? rectHit() : pageAt();
    if (!hit) { st.orig = ''; st.tr = {}; showText(); return; }
    setBusy(true);
    try {
      const g = rect ? rectRegion(st.rect) : regionOf(hit);
      let text = '', src = 'pdf';
      try { text = digitalText(await ctx.loadText(hit.i), g); } catch (e) { console.warn(e); }
      if (my !== st.gen) return;
      if ((text.match(/[\p{L}\p{N}]/gu) || []).length < 2) {
        src = 'ocr'; text = await ocrText(hit, g);
        if (my !== st.gen) return;
      }
      st.orig = text; st.src = src; st.tr = {}; st.done = true;
      if (!text) { setBusy(false); showText(); return; }
      if (st.view === 'tr') await translate(my); else { setBusy(false); showText(); }
    } catch (e) {
      console.warn(e);
      if (my === st.gen) { st.done = true; setBusy(false); toast(e.message || 'Text konnte nicht gelesen werden', true); showText(); }
    }
  }
  async function translate(my = st.gen) {
    const key = st.target;
    if (!st.orig || st.tr[key] != null) { setBusy(false); showText(); return; }
    setBusy(true); st.err = '';
    try {
      const m = await tmod();
      const [r] = await m.translateTexts([st.orig], st.target);
      if (my !== st.gen || key !== st.target) return;
      st.tr[key] = r?.text || '';
      st.lang = r?.lang || ''; st.offline = !!r?.offline; st.same = !!r?.same;
    } catch (e) {
      if (my !== st.gen) return;
      st.tr[key] = ''; st.err = e.message;
    }
    setBusy(false); showText();
  }

  function setBusy(on) { st.busy = on; load.hidden = !on; cardLoad.hidden = !on; }
  function shownText() { return st.view === 'tr' ? (st.tr[st.target] || '') : st.orig; }
  function showText() {
    const t = shownText();
    let note = '';
    if (st.view === 'tr' && st.orig && st.tr[st.target] != null) {
      if (!st.tr[st.target]) note = st.err || 'Keine Übersetzung';
      else if (st.same) note = 'schon in dieser Sprache';
      else if (st.offline) note = 'Offline-Wörterbuch · Wort für Wort';
      else if (st.lang && M) note = `DeepL · aus dem ${M.langName(st.lang)}en`;
    } else if (st.view === 'orig' && st.orig) note = st.src === 'ocr' ? 'Texterkennung (Scan)' : 'PDF-Text';
    if (st.mode === 'rect') { showCard(t, note); syncBar(); return; }
    const has = !!(t || note) && !st.drag && !st.peek;
    txt.hidden = !has;
    if (has) {
      txtIn.innerHTML = `${t ? `<div class="ml-t">${esc(t).replace(/\n/g, '<br>')}</div>` : ''}${note ? `<div class="ml-note">${esc(note)}</div>` : ''}`;
      // Schrift an die Textmenge anpassen
      const n = t.length, d = st.d;
      const fs = Math.max(11, Math.min(20, Math.sqrt((d * d * 0.42) / Math.max(1, n)) * 0.95));
      txtIn.style.fontSize = fs.toFixed(1) + 'px';
      txtIn.scrollTop = 0;
    }
    syncBar();
  }
  function syncBar() {
    all('.ml-seg button').forEach(b => b.classList.toggle('on', b.dataset.v === st.view));
    mode.querySelectorAll('.mm-seg button').forEach(b => { const on = b.dataset.m === st.mode; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    mode.classList.toggle('rect', st.mode === 'rect');
    for (const s of sels) if (s.options.length && s.value !== st.target) s.value = st.target;
    langLbls.forEach(l => l.textContent = st.target.split('-')[0]);
    all('.ml-copy').forEach(b => b.disabled = !shownText());
  }

  // ---------- Rechteck-Modus ----------
  const ovBox = () => ov.getBoundingClientRect();
  // Fläche, Umschalter und Markierung an den Seitenbereich anpassen
  function layout() {
    const h = ctx.host.getBoundingClientRect(), b = ctx.scroller.getBoundingClientRect();
    Object.assign(ov.style, { left: b.left - h.left + 'px', top: b.top - h.top + 'px', width: b.width + 'px', height: b.height + 'px' });
    if (modePos) placeMode();
    else { mode.style.left = (b.left - h.left + b.width / 2) + 'px'; mode.style.top = (b.top - h.top + 10) + 'px'; }
    placeRect();
  }
  // Frei verschobene Modus-Leiste: innerhalb des sichtbaren Bildschirms halten
  function placeMode() {
    if (!modePos) return;
    mode.classList.add('moved');
    const h = ctx.host.getBoundingClientRect(), vv = window.visualViewport;
    const vx = vv ? vv.offsetLeft : 0, vy = vv ? vv.offsetTop : 0;
    const vw = vv ? vv.width : innerWidth, vh = vv ? vv.height : innerHeight;
    const w = mode.offsetWidth, hh = mode.offsetHeight;
    const x = Math.min(Math.max(vx + EDGE, modePos.x), Math.max(vx + EDGE, vx + vw - w - EDGE));
    const y = Math.min(Math.max(vy + EDGE, modePos.y), Math.max(vy + EDGE, vy + vh - hh - EDGE));
    mode.style.left = (x - h.left) + 'px';
    mode.style.top = (y - h.top) + 'px';
    return { x, y };
  }
  // Markierung (PDF-Einheiten) → Bildschirmrahmen relativ zur Fläche
  function rectScreen() {
    const hit = rectHit(); if (!hit) return null;
    const o = ovBox(), info = ctx.infos()[hit.i], s = hit.r.width / info.w, q = st.rect;
    return { l: hit.r.left - o.left + q.x0 * s, t: hit.r.top - o.top + q.y0 * s, w: (q.x1 - q.x0) * s, h: (q.y1 - q.y0) * s, W: o.width, H: o.height };
  }
  const setBox = (l, t, w, h) => Object.assign(box.style, { transform: `translate3d(${l}px, ${t}px, 0)`, width: w + 'px', height: h + 'px' });
  function placeRect() {
    if (st.mode !== 'rect' || d0) return;
    const R = st.rect && rectScreen();
    box.hidden = !R; hint.hidden = !!st.rect;
    if (!R) { card.hidden = true; return; }
    setBox(R.l, R.t, R.w, R.h);
    if (card.hidden) return;
    // Karte unter die Markierung, sonst darüber, notfalls unten im Bild
    const cw = Math.min(340, R.W - 16);
    card.style.width = cw + 'px';
    const ch = card.offsetHeight;
    const left = Math.min(Math.max(8, R.l + R.w / 2 - cw / 2), R.W - cw - 8);
    let top = R.t + R.h + 10;
    if (top + ch > R.H - 8) top = R.t - 10 - ch >= 8 ? R.t - 10 - ch : R.H - 8 - ch;
    card.style.transform = `translate3d(${left}px, ${Math.max(8, top)}px, 0)`;
  }
  function showCard(t, note) {
    if (!st.rect || d0) { card.hidden = true; return; }
    const msg = st.busy ? 'Text wird gelesen …' : !st.done ? '' : !st.orig ? 'Kein Text in der Markierung gefunden' : '';
    out.innerHTML = `${t ? `<div class="ml-t">${esc(t).replace(/\n/g, '<br>')}</div>` : ''}${msg ? `<div class="mr-msg">${esc(msg)}</div>` : ''}${note && !st.busy ? `<div class="ml-note">${esc(note)}</div>` : ''}`;
    out.scrollTop = 0;
    const was = card.hidden;
    card.hidden = false;
    if (was) { card.classList.remove('pop'); void card.offsetWidth; card.classList.add('pop'); }
    placeRect();
  }
  function clearRect() {
    invalidate(); st.rect = null; card.hidden = true; box.hidden = true; hint.hidden = false;
  }
  function setMode(m) {
    if (st.mode === m) return;
    st.mode = m; haptic();
    clearRect(); st.peek = false;
    el.classList.toggle('off', m === 'rect');
    ov.hidden = m !== 'rect';
    if (m === 'lens') { place(); redraw(); schedule(200); }
    else layout();
    syncBar();
  }

  // Aufziehen: ein Finger zieht den Rahmen, zwei Finger scrollen die Seite
  const ptrs = new Map();
  let d0 = null, pan = null;
  const ovXY = e => { const o = ovBox(); return { x: Math.min(o.width, Math.max(0, e.clientX - o.left)), y: Math.min(o.height, Math.max(0, e.clientY - o.top)) }; };
  const mid = () => { const v = [...ptrs.values()]; return { x: (v[0].x + v[1].x) / 2, y: (v[0].y + v[1].y) / 2 }; };
  ov.addEventListener('pointerdown', e => {
    if (e.button > 0 || card.contains(e.target)) return;
    e.preventDefault();
    try { ov.setPointerCapture(e.pointerId); } catch {}
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) {
      d0 = { id: e.pointerId, a: ovXY(e), moved: false };
    } else if (ptrs.size === 2) {
      // zweiter Finger → Aufziehen abbrechen, stattdessen scrollen
      const had = d0?.moved; d0 = null; pan = mid();
      ov.classList.remove('drawing');
      if (had) placeRect();
    }
  });
  ov.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pan && ptrs.size >= 2) {
      const m = mid(); ctx.scroller.scrollBy(pan.x - m.x, pan.y - m.y); pan = m; return;
    }
    if (!d0 || e.pointerId !== d0.id) return;
    const b = ovXY(e);
    if (!d0.moved) {
      if (Math.hypot(b.x - d0.a.x, b.y - d0.a.y) < 6) return;
      d0.moved = true; invalidate(); card.hidden = true; hint.hidden = true; box.hidden = false;
      ov.classList.add('drawing');
    }
    d0.b = b;
    setBox(Math.min(d0.a.x, b.x), Math.min(d0.a.y, b.y), Math.abs(b.x - d0.a.x), Math.abs(b.y - d0.a.y));
  });
  const ovUp = e => {
    if (!ptrs.delete(e.pointerId)) return;
    try { ov.releasePointerCapture(e.pointerId); } catch {}
    if (ptrs.size < 2) pan = null;
    if (!d0 || e.pointerId !== d0.id) return;
    const g = d0; d0 = null;
    ov.classList.remove('drawing');
    if (e.type === 'pointercancel') { placeRect(); return; }
    if (!g.moved) { if (st.rect) { haptic(); clearRect(); } return; }      // Tipp daneben: Markierung verwerfen
    finishRect(g.a, g.b || g.a);
  };
  ov.addEventListener('pointerup', ovUp);
  ov.addEventListener('pointercancel', ovUp);
  ov.addEventListener('touchmove', e => { if (!out.contains(e.target)) e.preventDefault(); }, { passive: false });
  ov.addEventListener('wheel', e => { if (out.contains(e.target)) return; e.preventDefault(); ctx.scroller.scrollBy(e.deltaX, e.deltaY); }, { passive: false });
  card.addEventListener('pointerdown', e => e.stopPropagation());

  // Rahmen (Flächen-Koordinaten) → Seite mit der größten Überdeckung, auf sie zugeschnitten
  function finishRect(a, b) {
    const o = ovBox();
    const L = o.left + Math.min(a.x, b.x), T = o.top + Math.min(a.y, b.y), Rr = o.left + Math.max(a.x, b.x), B = o.top + Math.max(a.y, b.y);
    let best = null, area = 0;
    ctx.pages().forEach((p, i) => {
      const r = p.el.getBoundingClientRect();
      const w = Math.min(Rr, r.right) - Math.max(L, r.left), h = Math.min(B, r.bottom) - Math.max(T, r.top);
      if (w > 0 && h > 0 && w * h > area) { area = w * h; best = { i, r }; }
    });
    if (!best || Math.min(Rr, best.r.right) - Math.max(L, best.r.left) < 12 || Math.min(B, best.r.bottom) - Math.max(T, best.r.top) < 10) {
      clearRect(); toast('Bitte einen größeren Bereich auf der Seite aufziehen'); return;
    }
    const r = best.r, s = ctx.infos()[best.i].w / r.width;
    st.rect = {
      i: best.i,
      x0: (Math.max(L, r.left) - r.left) * s, y0: (Math.max(T, r.top) - r.top) * s,
      x1: (Math.min(Rr, r.right) - r.left) * s, y1: (Math.min(B, r.bottom) - r.top) * s,
    };
    haptic(); placeRect();
    setBusy(true); showText();
    read();
  }

  // ---------- Gesten ----------
  // Ziehen am Glas verschiebt, Griff ändert die Größe, kurzer Tipp blendet den Text kurz aus
  let g0 = null;
  const down = (e, kind) => {
    if (e.button > 0) return;
    e.preventDefault(); e.stopPropagation();
    const t = e.currentTarget; try { t.setPointerCapture(e.pointerId); } catch {}
    g0 = { kind, id: e.pointerId, sx: e.clientX, sy: e.clientY, x: st.x, y: st.y, d: st.d, moved: false, t };
    if (kind === 'move') { st.drag = true; invalidate(); el.classList.add('drag'); }
  };
  const move = e => {
    if (!g0 || e.pointerId !== g0.id) return;
    const dx = e.clientX - g0.sx, dy = e.clientY - g0.sy;
    if (!g0.moved && Math.hypot(dx, dy) < 6) return;
    g0.moved = true;
    if (g0.kind === 'move') { st.x = g0.x + dx; st.y = g0.y + dy; }
    else {
      // Abstand zum Mittelpunkt → Durchmesser
      const r = Math.hypot(e.clientX - st.x, e.clientY - st.y);
      st.d = Math.round(Math.min(MAX_D, Math.max(MIN_D, r * 2)));
      if (!st.drag) { st.drag = true; invalidate(); el.classList.add('drag'); }
    }
    place(); redraw();
  };
  const up = e => {
    if (!g0 || e.pointerId !== g0.id) return;
    const g = g0; g0 = null;
    try { g.t.releasePointerCapture(e.pointerId); } catch {}
    el.classList.remove('drag');
    if (!g.moved) {
      if (g.kind === 'move') { st.drag = false; if (st.orig || st.busy) { st.peek = !st.peek; showText(); } else schedule(0); }
      return;
    }
    st.drag = false; st.peek = false;
    if (g.kind === 'size') settings.set('lensSize', st.d);
    haptic(); schedule();
  };
  glass.addEventListener('pointerdown', e => down(e, 'move'));
  el.querySelector('.ml-grip').addEventListener('pointerdown', e => down(e, 'size'));
  for (const t of [glass, el.querySelector('.ml-grip')]) {
    t.addEventListener('pointermove', move);
    t.addEventListener('pointerup', up);
    t.addEventListener('pointercancel', up);
  }
  // Ältere iOS-Versionen: Seite darf beim Ziehen nicht mitscrollen
  el.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
  // Text im Glas (lang) darf gescrollt werden, ohne die Linse zu ziehen
  txt.addEventListener('pointerdown', e => { if (txtIn.scrollHeight > txtIn.clientHeight + 2) e.stopPropagation(); });
  txt.addEventListener('touchmove', e => { if (txtIn.scrollHeight > txtIn.clientHeight + 2) e.stopPropagation(); }, { passive: true });

  mode.querySelectorAll('.mm-seg button').forEach(b => b.onclick = () => setMode(b.dataset.m));
  // Modus-Leiste verschieben: Tippen (< 6 px) bleibt ein Button-Klick, mehr Bewegung zieht die Leiste
  // Bewegung/Loslassen am Fenster abhören (kein Pointer-Capture) – so geht die Geste nicht verloren,
  // wenn Finger/Maus die Leiste vor der 6-px-Schwelle verlässt, und Klicks landen weiter am Button
  let mp = null, mDragged = false;
  const moveMode = e => {
    if (!mp || e.pointerId !== mp.id) return;
    const dx = e.clientX - mp.sx, dy = e.clientY - mp.sy;
    if (!mp.drag) {
      if (Math.hypot(dx, dy) < TAP) return;
      mp.drag = true; mode.classList.add('drag');
    }
    e.preventDefault();
    modePos = { x: mp.ox + dx, y: mp.oy + dy };
    placeMode();
  };
  const endMode = e => {
    if (!mp || e.pointerId !== mp.id) return;
    removeEventListener('pointermove', moveMode);
    removeEventListener('pointerup', endMode);
    removeEventListener('pointercancel', endMode);
    if (mp.drag) {
      mDragged = true; mode.classList.remove('drag');
      const p = placeMode(); if (p) modePos = p;          // geklemmte Position merken
      try { sessionStorage.setItem('nibvion-ml-mode', JSON.stringify(modePos)); } catch {}
      setTimeout(() => { mDragged = false; }, 350);       // falls kein Klick folgt
    }
    mp = null;
  };
  mode.addEventListener('pointerdown', e => {
    e.stopPropagation();
    if (e.button > 0 || mp) return;
    const r = mode.getBoundingClientRect();
    mp = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, drag: false };
    mDragged = false;
    addEventListener('pointermove', moveMode);
    addEventListener('pointerup', endMode);
    addEventListener('pointercancel', endMode);
  });
  // Klick direkt nach dem Ziehen schlucken (kein versehentlicher Moduswechsel/Schließen)
  mode.addEventListener('click', e => { if (mDragged) { mDragged = false; e.stopPropagation(); e.preventDefault(); } }, true);
  mode.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
  // ✕ blendet im Rechteck-Modus ein → Leiste wird breiter, danach wieder in den Bildschirm holen
  mode.addEventListener('transitionend', e => { if (e.propertyName === 'width') placeMode(); });
  mode.querySelector('.mm-x').onclick = () => { haptic(); close(); };
  card.querySelector('.mr-x').onclick = () => { haptic(); clearRect(); };
  card.querySelector('.mr-new').onclick = () => { haptic(); clearRect(); };

  all('.ml-seg button').forEach(b => b.onclick = () => {
    if (st.view === b.dataset.v) return;
    st.view = b.dataset.v; settings.set('lensView', st.view); haptic(); st.peek = false;
    if (st.view === 'tr' && st.orig) translate(); else showText();
  });
  sels.forEach(sel => sel.onchange = () => {
    st.target = sel.value; settings.set('trTarget', st.target); haptic(); st.peek = false;
    if (st.view !== 'tr') { st.view = 'tr'; settings.set('lensView', 'tr'); }
    if (st.orig) translate(); else showText();
  });
  all('.ml-copy').forEach(b => b.onclick = async () => {
    const t = shownText(); if (!t) return;
    try { await navigator.clipboard.writeText(t); haptic(); toast('Text kopiert'); } catch { toast('Kopieren nicht möglich', true); }
  });
  el.querySelector('.ml-x').onclick = () => { haptic(); close(); };
  // Bar-Bedienung darf die Seite darunter nicht bewegen
  el.querySelector('.ml-bar').addEventListener('pointerdown', e => e.stopPropagation());

  // Seite unter der Linse bewegt sich (Scrollen, Zoomen) → Glas nachführen, danach neu lesen
  // Im Rechteck-Modus wandert die Markierung einfach mit der Seite mit (kein neues Lesen)
  const onScroll = () => {
    if (st.mode === 'rect') { placeRect(); return; }
    redraw(); if (!st.drag) { if (st.orig || st.busy) invalidate(); schedule(450); }
  };
  ctx.scroller.addEventListener('scroll', onScroll, { passive: true });
  const onResize = () => { layout(); if (st.mode === 'lens') { place(); redraw(); } };
  addEventListener('resize', onResize);
  // Seiten werden nach dem Zoomen schärfer neu gerendert → ab und zu nachzeichnen (nur wenn sichtbar)
  const tick = setInterval(() => {
    if (document.hidden) return;
    if (st.mode === 'rect') placeRect(); else if (!st.drag) redraw();
  }, 700);

  let closed = false;
  function close() {
    if (closed) return; closed = true;
    st.gen++; clearTimeout(deb); clearInterval(tick); cancelAnimationFrame(raf);
    ctx.scroller.removeEventListener('scroll', onScroll);
    removeEventListener('resize', onResize);
    removeEventListener('pointermove', moveMode); removeEventListener('pointerup', endMode); removeEventListener('pointercancel', endMode);
    el.classList.add('out'); mode.classList.add('out'); ov.classList.add('out');
    setTimeout(() => { el.remove(); mode.remove(); ov.remove(); cv.width = cv.height = 0; }, 220);
    ctx.onClose?.();
  }

  layout(); place(); draw(); showText();
  requestAnimationFrame(() => { el.classList.add('in'); mode.classList.add('in'); });
  schedule(380);
  return { close, el };
}
