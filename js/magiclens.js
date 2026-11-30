// ================= Magische Lupe (OCR & Übersetzen) =================
// Runde Glaslinse über dem PDF: zeigt den Ausschnitt darunter leicht vergrößert.
// Beim Loslassen wird der Text unter dem Glas gelesen – digitaler PDF-Text über pdf.js
// (getTextContent, Koordinaten-Abgleich), bei gescannten Stellen lokal per Tesseract –
// und mit der Logik aus translate.js übersetzt (DeepL oder Offline-Wörterbuch).
// Während des Ziehens läuft nur ein drawImage pro Frame → bleibt flüssig.
import { icon } from './icons.js';
import { toast, esc, haptic } from './ui.js';
import { settings } from './settings.js';

const ZOOM = 1.6;                 // Vergrößerung im Glas
const MIN_D = 140, MAX_D = 340;   // Linsendurchmesser (CSS-Pixel)
const DEBOUNCE = 260;             // Pause nach dem Loslassen, bevor gelesen wird (ms)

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
  const glass = el.querySelector('.ml-glass'), cv = el.querySelector('.ml-zoom'), cx = cv.getContext('2d');
  const txt = el.querySelector('.ml-text'), txtIn = txt.firstElementChild, load = el.querySelector('.ml-load');
  const sel = el.querySelector('select'), langLbl = el.querySelector('.ml-lang span');

  // Sprachen erst bei Bedarf aus translate.js (zieht keine Scanner-Module beim Editor-Start)
  let T = null, M = null;
  const tmod = () => T ??= import('./translate.js').then(m => (M = m));
  tmod().then(m => {
    sel.innerHTML = m.LANGS.map(l => `<option value="${l[0]}"${l[0] === st.target ? ' selected' : ''}>${esc(l[1])}</option>`).join('');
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
  const regionOf = hit => {
    const info = ctx.infos()[hit.i], s = info.w / hit.r.width;
    const R = st.d / 2 / ZOOM;
    return { cx: (st.x - hit.r.left) * s, cy: (st.y - hit.r.top) * s, R: R * s, s, info };
  };

  // Digitaler Text: Textstücke, die den Kreis schneiden; pro Zeile nur der Teil im Kreis (auf Wortgrenzen)
  function digitalText(items, g) {
    const rows = [];
    for (const t of items) {
      const my = t.top + t.h / 2, dy = Math.abs(my - g.cy);
      if (dy > g.R + t.h * 0.2) continue;
      const half = Math.sqrt(Math.max(0, g.R * g.R - Math.min(dy, g.R) ** 2));   // halbe Sehnenlänge auf Zeilenhöhe
      const a = Math.max(t.x, g.cx - half), b = Math.min(t.x + t.w, g.cx + half);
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
    // Breiter lesen als das Glas (ganze Wörter am Rand), danach nur Wörter mit Mitte im Kreis behalten
    const x0 = Math.max(0, g.cx - g.R * 1.9), y0 = Math.max(0, g.cy - g.R * 1.15);
    const w = Math.min(g.info.w, g.cx + g.R * 1.9) - x0, h = Math.min(g.info.h, g.cy + g.R * 1.15) - y0;
    if (w < 4 || h < 4) return '';
    const k = Math.min(6, Math.max(1, 1000 / (g.R * 2)));            // Glas ≈ 1000 px → Schrift gut lesbar für Tesseract
    const c = document.createElement('canvas'); c.width = Math.ceil(w * k); c.height = Math.ceil(h * k);
    const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    let done = false;
    try {
      // Ausschnitt scharf neu rendern (pdf.js) – nicht den unscharfen Bildschirm-Canvas hochskalieren
      const page = await ctx.pdfPage(hit.i);
      const vp = page.getViewport({ scale: k, offsetX: -x0 * k, offsetY: -y0 * k });
      await page.render({ canvasContext: x, viewport: vp }).promise;
      done = true;
    } catch (e) { console.warn('Lupe: Ausschnitt rendern', e); }
    if (!done && hit.p.canvas?.width) {
      const sx = hit.p.canvas.width / g.info.w;
      x.drawImage(hit.p.canvas, x0 * sx, y0 * sx, w * sx, h * sx, 0, 0, c.width, c.height);
    }
    const { lensWords } = await import('./ocr.js');
    const words = await lensWords(c);
    c.width = c.height = 0;
    const ccx = (g.cx - x0) * k, ccy = (g.cy - y0) * k, R = g.R * k;
    const lines = new Map();
    for (const wd of words) {
      const mx = (wd.b[0] + wd.b[2]) / 2, my = (wd.b[1] + wd.b[3]) / 2;
      if (Math.hypot(mx - ccx, my - ccy) > R) continue;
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
  const invalidate = () => { st.gen++; clearTimeout(deb); st.orig = ''; st.tr = {}; st.src = ''; setBusy(false); showText(); };

  async function read() {
    const my = ++st.gen;
    const hit = pageAt();
    if (!hit) { st.orig = ''; st.tr = {}; showText(); return; }
    setBusy(true);
    try {
      const g = regionOf(hit);
      let text = '', src = 'pdf';
      try { text = digitalText(await ctx.loadText(hit.i), g); } catch (e) { console.warn(e); }
      if (my !== st.gen) return;
      if ((text.match(/[\p{L}\p{N}]/gu) || []).length < 2) {
        src = 'ocr'; text = await ocrText(hit, g);
        if (my !== st.gen) return;
      }
      st.orig = text; st.src = src; st.tr = {};
      if (!text) { setBusy(false); showText(); return; }
      if (st.view === 'tr') await translate(my); else { setBusy(false); showText(); }
    } catch (e) {
      console.warn(e);
      if (my === st.gen) { setBusy(false); toast(e.message || 'Text konnte nicht gelesen werden', true); showText(); }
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

  function setBusy(on) { st.busy = on; load.hidden = !on; }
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
    el.querySelectorAll('.ml-seg button').forEach(b => b.classList.toggle('on', b.dataset.v === st.view));
    const o = sel.selectedOptions?.[0];
    langLbl.textContent = st.target.split('-')[0];
    if (o && o.value !== st.target) sel.value = st.target;
    el.querySelector('.ml-copy').disabled = !shownText();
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

  el.querySelectorAll('.ml-seg button').forEach(b => b.onclick = () => {
    if (st.view === b.dataset.v) return;
    st.view = b.dataset.v; settings.set('lensView', st.view); haptic(); st.peek = false;
    if (st.view === 'tr' && st.orig) translate(); else showText();
  });
  sel.onchange = () => {
    st.target = sel.value; settings.set('trTarget', st.target); haptic(); st.peek = false;
    if (st.view !== 'tr') { st.view = 'tr'; settings.set('lensView', 'tr'); }
    if (st.orig) translate(); else showText();
  };
  el.querySelector('.ml-copy').onclick = async () => {
    const t = shownText(); if (!t) return;
    try { await navigator.clipboard.writeText(t); haptic(); toast('Text kopiert'); } catch { toast('Kopieren nicht möglich', true); }
  };
  el.querySelector('.ml-x').onclick = () => { haptic(); close(); };
  // Bar-Bedienung darf die Seite darunter nicht bewegen
  el.querySelector('.ml-bar').addEventListener('pointerdown', e => e.stopPropagation());

  // Seite unter der Linse bewegt sich (Scrollen, Zoomen) → Glas nachführen, danach neu lesen
  const onScroll = () => { redraw(); if (!st.drag) { if (st.orig || st.busy) invalidate(); schedule(450); } };
  ctx.scroller.addEventListener('scroll', onScroll, { passive: true });
  const onResize = () => { place(); redraw(); };
  addEventListener('resize', onResize);
  // Seiten werden nach dem Zoomen schärfer neu gerendert → ab und zu nachzeichnen (nur wenn sichtbar)
  const tick = setInterval(() => { if (!document.hidden && !st.drag) redraw(); }, 700);

  let closed = false;
  function close() {
    if (closed) return; closed = true;
    st.gen++; clearTimeout(deb); clearInterval(tick); cancelAnimationFrame(raf);
    ctx.scroller.removeEventListener('scroll', onScroll);
    removeEventListener('resize', onResize);
    el.classList.add('out');
    setTimeout(() => { el.remove(); cv.width = cv.height = 0; }, 220);
    ctx.onClose?.();
  }

  place(); draw(); showText();
  requestAnimationFrame(() => el.classList.add('in'));
  schedule(380);
  return { close, el };
}
