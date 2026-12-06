// ================= 3D-Ebenen-Explosion (Exploded View) =================
// Zerlegt eine PDF-Seite lokal in bis zu 5 Ebenen und fächert sie als schwebende Glas-Ebenen
// in einer isometrischen 3D-Ansicht auf (CSS preserve-3d, nur transform/opacity → GPU).
//
// Ebenen-Trennung: Jede Ebene ist ein eigener pdf.js-Durchgang. Dafür werden die Zeichen-Methoden
// von pdf.js (CanvasGraphics) einmalig umhüllt: In einem Durchgang zeichnet nur die eigene Art –
//   Bilder  = paintImageXObject & Co.      Text = showText (inkl. Type3-Glyphen darin)
//   Vektoren = constructPath/shadingFill    Hintergrund = seitenfüllende Flächen
//   Stempel & Signatur = PDF-Anmerkungen/Formularfelder + Nibvion-Objekte (SVG)
// Andere Darstellungen (Editor, Vorschau) sind unberührt: Die Weiche greift nur, wenn die
// Ziel-Leinwand eine Ebene trägt (canvas._nibPass).
//
// explodeView({ pdf, pageNo, info: { w, h }, name, objectsSvg: () => SVGElement|null, objectCount })

import { pdfjsLib } from './pdfcore.js';
import { icon } from './icons.js';
import { haptic, reducedMotion, easeInOut } from './ui.js';

const LAYERS = [
  { id: 'bg', name: 'Hintergrund', icon: 'file', c: '#c9ced8' },
  { id: 'image', name: 'Bilder', icon: 'image', c: '#4fb3ff' },
  { id: 'text', name: 'Text', icon: 'text', c: '#ffb347' },
  { id: 'vector', name: 'Vektoren', icon: 'vector', c: '#7ee0a1' },
  { id: 'annot', name: 'Stempel & Signatur', short: 'Stempel', icon: 'stamp', c: '#ff7a6b' },
];
const ISO = { rx: 56, rz: -38 };

// ---------- pdf.js-Weiche (einmalig) ----------
let gfxProto = null, patchTried = false;
async function ensurePatch(page) {
  if (gfxProto || patchTried) return !!gfxProto;
  patchTried = true;
  try {
    // Mini-Durchgang, um an die CanvasGraphics-Klasse von pdf.js zu kommen
    const c = document.createElement('canvas'); c.width = c.height = 4;
    const v = page.getViewport({ scale: 1 });
    const task = page.render({ canvasContext: c.getContext('2d'), viewport: page.getViewport({ scale: 4 / Math.max(v.width, v.height) }) });
    try { await task.promise; } finally { c.width = c.height = 0; }
    const gfx = task._internalRenderTask?.gfx;
    const proto = gfx && Object.getPrototypeOf(gfx);
    if (!proto || typeof proto.constructPath !== 'function' || typeof proto.showText !== 'function') return false;
    patch(proto);
    gfxProto = proto;
    return true;
  } catch { return false; }
}

function patch(P) {
  const O = pdfjsLib.OPS;
  const set = (name, fn) => { P[name] = fn; if (O[name] != null) P[O[name]] = fn; };
  const kindOf = (g, base) => g._nibAnnot > 0 ? 'annot' : g._nibText > 0 ? 'text' : base;
  // Bedeckt das Rechteck [x0,y0,x1,y1] (Nutzerraum) fast die ganze Leinwand?
  const coverage = (g, b) => {
    try {
      const m = g.ctx.getTransform(), cv = g.ctx.canvas;
      const xs = [], ys = [];
      for (const [x, y] of [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]]) { xs.push(m.a * x + m.c * y + m.e); ys.push(m.b * x + m.d * y + m.f); }
      const w = Math.min(cv.width, Math.max(...xs)) - Math.max(0, Math.min(...xs));
      const h = Math.min(cv.height, Math.max(...ys)) - Math.max(0, Math.min(...ys));
      return w > 0 && h > 0 ? (w * h) / (cv.width * cv.height) : 0;
    } catch { return 0; }
  };
  const unitCoverage = g => coverage(g, [0, 0, 1, 1]);

  const begin = P.beginDrawing;
  set('beginDrawing', function (...a) {
    const cv = this.ctx?.canvas;
    this._nibPass = cv?._nibPass || null; this._nibStats = cv?._nibStats || null;
    this._nibText = 0; this._nibAnnot = 0; this._nibForce = 0; this._nibImg = 0;
    return begin.apply(this, a);
  });
  for (const n of ['beginAnnotation', 'endAnnotation']) {
    const orig = P[n]; if (typeof orig !== 'function') continue;
    const d = n === 'beginAnnotation' ? 1 : -1;
    set(n, function (...a) {
      if (this._nibPass) {
        if (d > 0) { this._nibAnnot++; if (this._nibPass === 'annot') this._nibStats.annot++; }
        else this._nibAnnot = Math.max(0, this._nibAnnot - 1);
      }
      return orig.apply(this, a);
    });
  }
  // Text
  const showText = P.showText;
  set('showText', function (...a) {
    if (!this._nibPass) return showText.apply(this, a);
    if (kindOf(this, 'text') !== this._nibPass) return;
    if (this._nibPass === 'text' && !this._nibText) {
      if (((this.current?.textRenderingMode || 0) & 3) === 3) this._nibStats.invis++; else this._nibStats.text++;
    }
    this._nibText++;
    try { return showText.apply(this, a); } finally { this._nibText--; }
  });
  // Bilder
  for (const n of ['paintImageXObject', 'paintImageXObjectRepeat', 'paintInlineImageXObject', 'paintInlineImageXObjectGroup',
    'paintImageMaskXObject', 'paintImageMaskXObjectGroup', 'paintImageMaskXObjectRepeat', 'paintSolidColorImageMask']) {
    const orig = P[n]; if (typeof orig !== 'function') continue;
    set(n, function (...a) {
      if (!this._nibPass || this._nibForce) return orig.apply(this, a);
      const k = kindOf(this, 'image');
      if (k !== this._nibPass) return;
      if (k === 'image' && !this._nibImg) { const s = this._nibStats; s.image++; s.imgCover = Math.max(s.imgCover, unitCoverage(this)); }
      this._nibImg++;
      try { return orig.apply(this, a); } finally { this._nibImg--; }
    });
  }
  // Pfade: nicht erlaubte Flächen/Linien werden zu endPath (Beschneidung bleibt erhalten)
  const FILLS = new Set([O.fill, O.eoFill, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke]);
  const cp = P.constructPath;
  set('constructPath', function (t, op, args, minMax) {
    if (!this._nibPass || this._nibForce) return cp.call(this, t, op, args, minMax);
    let k = kindOf(this, 'vector');
    if (op === O.endPath) return cp.call(this, t, op, args, minMax);
    if (k === 'vector' && minMax && FILLS.has(op) && coverage(this, minMax) > 0.8) k = 'bg';
    if (k !== this._nibPass) return cp.call(this, t, O.endPath, args, minMax);
    if (k === 'vector' || k === 'bg') this._nibStats[k]++;
    this._nibForce++;
    try { return cp.call(this, t, op, args, minMax); } finally { this._nibForce--; }
  });
  for (const n of ['fill', 'eoFill', 'stroke', 'fillStroke', 'eoFillStroke', 'closeStroke', 'closeFillStroke', 'closeEOFillStroke']) {
    const orig = P[n]; if (typeof orig !== 'function') continue;
    set(n, function (t, path, ...rest) {
      if (!this._nibPass || this._nibForce) return orig.call(this, t, path, ...rest);
      const k = kindOf(this, 'vector');
      if (k === this._nibPass) return orig.call(this, t, path, ...rest);
      return P.endPath.call(this, t, path);
    });
  }
  const shading = P.shadingFill;
  if (typeof shading === 'function') set('shadingFill', function (...a) {
    if (!this._nibPass || this._nibForce) return shading.apply(this, a);
    const k = kindOf(this, 'vector'); if (k !== this._nibPass) return;
    if (k === 'vector') this._nibStats.vector++;
    return shading.apply(this, a);
  });
}

// ---------- Ebenen einer Seite rendern ----------
async function renderLayers(pdf, pageNo, width) {
  const page = await pdf.getPage(pageNo);
  const v1 = page.getViewport({ scale: 1 });
  let s = width / v1.width;
  const maxPx = 1.8e6; if (v1.width * v1.height * s * s > maxPx) s = Math.sqrt(maxPx / (v1.width * v1.height));
  const vp = page.getViewport({ scale: s });
  const stats = { bg: 0, image: 0, text: 0, invis: 0, vector: 0, annot: 0, imgCover: 0 };
  const out = {};
  const ok = await ensurePatch(page);
  const made = [];                                   // alle Ebenen-Leinwände – bei Fehler sofort wieder frei
  const mk = () => { const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height); made.push(c); return c; };
  try {
    const AM = pdfjsLib.AnnotationMode || {};
    if (!ok) {
      // Ohne Weiche: ganze Seite als eine Ebene (Text/Bilder können nicht getrennt werden)
      const c = mk();
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp, annotationMode: AM.ENABLE_STORAGE ?? 3, annotationStorage: pdf.annotationStorage }).promise;
      out.bg = c; out.split = false;
    } else {
      for (const pass of ['bg', 'image', 'text', 'vector', 'annot']) {
        const c = mk(); c._nibPass = pass; c._nibStats = stats;
        await page.render({
          canvasContext: c.getContext('2d'), viewport: vp,
          background: pass === 'bg' ? '#ffffff' : 'rgba(0,0,0,0)',
          annotationMode: pass === 'annot' ? (AM.ENABLE_STORAGE ?? 3) : (AM.DISABLE ?? 0),
          annotationStorage: pdf.annotationStorage,
        }).promise;
        c._nibPass = null;
        out[pass] = c;
      }
      out.split = true;
      // Unsichtbarer Text (OCR über einem Scan): sichtbar machen, damit man ihn als Ebene sieht
      if (stats.invis > 0 && stats.text < stats.invis * 0.25) {
        try {
          const tc = await page.getTextContent(), ctx = out.text.getContext('2d');
          ctx.fillStyle = 'rgba(47,128,255,.85)'; ctx.textBaseline = 'alphabetic';
          for (const it of tc.items) {
            if (!it.str?.trim()) continue;
            const m = pdfjsLib.Util.transform(vp.transform, it.transform);
            const fs = Math.hypot(m[2], m[3]); if (fs < 2) continue;
            ctx.save(); ctx.font = `${fs.toFixed(1)}px -apple-system, system-ui, sans-serif`;
            const w = ctx.measureText(it.str).width, tw = it.width * s;
            ctx.translate(m[4], m[5]); if (w > 0 && tw > 0) ctx.scale(tw / w, 1);
            ctx.fillText(it.str, 0, 0); ctx.restore();
          }
          out.ocr = true;
        } catch {}
      }
    }
  } catch (e) { made.forEach(c => { c.width = c.height = 0; }); throw e; }
  finally { page.cleanup?.(); }
  return { ...out, stats, w: vp.width, h: vp.height };
}

// ---------- Ansicht ----------
export async function explodeView({ pdf, pageNo, info, name = '', objectsSvg, objectCount = 0 }) {
  const reduced = reducedMotion();
  const el = document.createElement('div');
  el.className = 'xpl';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '3D-Ebenen-Explosion');
  el.innerHTML = `
    <div class="xpl-top">
      <button class="xpl-x" data-x aria-label="Schließen">${icon('x')}</button>
      <div class="xpl-title"><b>3D-Ebenen</b><span>Seite ${pageNo}${name ? ' · ' + name.replace(/[<>&"]/g, '') : ''}</span></div>
    </div>
    <div class="xpl-stage">
      <div class="xpl-world">
        <div class="xpl-floor"></div>
        ${LAYERS.map((l, i) => `<div class="xpl-pl" data-l="${l.id}" style="--i:${i};--lc:${l.c}">
          <div class="xpl-sheet${l.id === 'bg' ? ' paper' : ''}"></div>
          <div class="xpl-lbl"><i></i><span>${l.name}</span><small data-n="${l.id}"></small></div>
        </div>`).join('')}
      </div>
      <div class="xpl-load"><span class="xpl-spin"></span>Ebenen werden getrennt …</div>
    </div>
    <div class="xpl-panel">
      <div class="xpl-verdict" data-verdict>&nbsp;</div>
      <label class="xpl-sl"><span>Ebenen-Abstand</span><input type="range" min="0" max="100" value="55" data-gap aria-label="Ebenen-Abstand"></label>
      <label class="xpl-sl"><span>Drehung</span><input type="range" min="-180" max="180" value="${ISO.rz}" data-rot aria-label="Drehung"></label>
      <div class="xpl-chips">${LAYERS.map(l => `<button class="xpl-chip on" data-t="${l.id}" aria-pressed="true" style="--lc:${l.c}">${icon(l.icon)}<span>${l.short || l.name}</span><small data-c="${l.id}"></small></button>`).join('')}</div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('xpl-open');
  const stage = el.querySelector('.xpl-stage'), world = el.querySelector('.xpl-world');
  const gapIn = el.querySelector('[data-gap]'), rotIn = el.querySelector('[data-rot]');
  const planes = Object.fromEntries(LAYERS.map(l => [l.id, el.querySelector(`.xpl-pl[data-l="${l.id}"]`)]));
  requestAnimationFrame(() => el.classList.add('show'));

  // ---- Zustand ----
  let rx = 0, rz = 0, gapK = 0, PW = 240, PH = 340, dead = false;
  const gapPx = () => gapK * PH * 0.34;
  const apply = () => {
    world.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateZ(${rz.toFixed(2)}deg)`;
    world.style.setProperty('--rx', rx.toFixed(2) + 'deg');
    world.style.setProperty('--rz', rz.toFixed(2) + 'deg');
    world.style.setProperty('--gap', gapPx().toFixed(1) + 'px');
  };
  const size = () => {
    const r = stage.getBoundingClientRect(), a = info.w / info.h;
    PW = Math.min(r.width * 0.5, r.height * 0.44 * a, 380); PH = PW / a;
    world.style.width = PW + 'px'; world.style.height = PH + 'px';
    world.style.marginLeft = -PW / 2 + 'px'; world.style.marginTop = -PH / 2 + 'px';
    apply();
  };
  size();
  const ro = new ResizeObserver(size); ro.observe(stage);

  // ---- Animation (rAF, nur transform) ----
  let raf = 0, tween = null, vel = null;
  const loop = now => {
    raf = 0; if (dead) return;
    if (tween) {
      const t = Math.min(1, (now - tween.t0) / tween.ms), e = easeInOut(t);
      rx = tween.a.rx + (tween.b.rx - tween.a.rx) * e; rz = tween.a.rz + (tween.b.rz - tween.a.rz) * e; gapK = tween.a.g + (tween.b.g - tween.a.g) * e;
      if (t >= 1) { const done = tween.done; tween = null; done?.(); }
    } else if (vel) {
      const dt = Math.min(48, now - vel.t); vel.t = now;
      rz += vel.z * dt; rx = Math.max(0, Math.min(85, rx + vel.x * dt));
      const f = Math.pow(0.94, dt / 16.7); vel.z *= f; vel.x *= f;
      if (Math.abs(vel.z) < 0.002 && Math.abs(vel.x) < 0.002) vel = null;
      syncRot();
    }
    apply();
    if (tween || vel) raf = requestAnimationFrame(loop);
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };
  const tweenTo = (b, ms, done) => {
    if (reduced) { rx = b.rx; rz = b.rz; gapK = b.g; apply(); syncRot(); done?.(); return; }
    vel = null; tween = { a: { rx, rz, g: gapK }, b, ms, t0: performance.now(), done }; kick();
  };
  const norm = d => ((d + 180) % 360 + 360) % 360 - 180;
  const syncRot = () => { rotIn.value = Math.round(norm(rz)); };

  // ---- Schließen (geht auch, während die Ebenen noch laden) ----
  let resolve; const result = new Promise(r => { resolve = r; });
  let closing = false;
  const finish = () => {
    dead = true; ro.disconnect(); cancelAnimationFrame(raf); el.remove(); document.body.classList.remove('xpl-open');
    el.querySelectorAll('canvas').forEach(c => { c.width = c.height = 0; });   // Ebenen-Leinwände (bis 5 × ~7 MB)
    resolve();
  };
  const close = () => {
    if (closing) return; closing = true;
    haptic();
    removeEventListener('keydown', onKey);
    const out = () => { el.classList.remove('show'); setTimeout(finish, reduced ? 0 : 280); };
    if (!el.classList.contains('ready')) return out();
    tweenTo({ rx: 0, rz: Math.round(rz / 360) * 360, g: 0 }, 420, out);
  };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  addEventListener('keydown', onKey);
  el.querySelector('[data-x]').onclick = close;

  // ---- Ebenen laden ----
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  let L;
  try { L = await renderLayers(pdf, pageNo, Math.max(320, PW * dpr * 1.15)); }
  catch (e) { console.error(e); L = null; }
  if (closing) { for (const k of ['bg', 'image', 'text', 'vector', 'annot']) if (L?.[k]) L[k].width = L[k].height = 0; return result; }
  el.querySelector('.xpl-load').classList.add('done');
  if (!L) { el.querySelector('[data-verdict]').textContent = 'Diese Seite konnte nicht zerlegt werden.'; }
  else {
    const put = (id, node) => { node && planes[id].querySelector('.xpl-sheet').appendChild(node); };
    put('bg', L.bg);
    if (L.split) { put('image', L.image); put('text', L.text); put('vector', L.vector); put('annot', L.annot); }
    try { const svg = objectsSvg?.(); if (svg) put('annot', svg); } catch {}
    const S = L.stats;
    const counts = { bg: L.split ? (S.bg ? `${S.bg} Fläche${S.bg > 1 ? 'n' : ''}` : 'Papier') : 'ganze Seite', image: S.image, text: L.ocr ? 'OCR' : S.text, vector: S.vector, annot: S.annot + objectCount };
    for (const l of LAYERS) {
      const v = counts[l.id], empty = v === 0;
      el.querySelector(`[data-n="${l.id}"]`).textContent = empty ? 'leer' : v;
      el.querySelector(`[data-c="${l.id}"]`).textContent = empty ? '' : (typeof v === 'number' ? v : '');
      planes[l.id].classList.toggle('empty', empty && l.id !== 'bg');
      el.querySelector(`[data-t="${l.id}"]`).classList.toggle('empty', empty && l.id !== 'bg');
    }
    if (L.ocr) planes.text.querySelector('.xpl-lbl span').textContent = 'Text (unsichtbar · OCR)';
    // Einschätzung: echter Text oder nur Scan-Bild?
    const big = S.imgCover > 0.6;
    let v, cls = '';
    if (!L.split) v = 'Ebenen-Trennung hier nicht möglich – ganze Seite als eine Ebene.';
    else if (S.text > 0) v = big ? 'Echter Text über einem Bild – durchsuchbar und kopierbar.' : 'Echter Text – durchsuchbar und kopierbar.', cls = 'good';
    else if (L.ocr) v = 'Scan mit unsichtbarer Texterkennung (OCR) – blau eingefärbt.', cls = 'mid';
    else if (big || S.image) v = 'Kein echter Text – die Seite ist nur ein Bild (vermutlich ein Scan).', cls = 'warn';
    else if (S.vector) v = 'Nur Vektorgrafik – kein echter Text.', cls = 'mid';
    else v = 'Leere Seite.';
    const vd = el.querySelector('[data-verdict]'); vd.textContent = v; vd.className = 'xpl-verdict ' + cls;
  }
  el.classList.add('ready');
  // Auftritt: Seite kippt in die isometrische Ansicht und fährt auseinander
  tweenTo({ rx: ISO.rx, rz: ISO.rz, g: gapIn.value / 100 }, 1100);

  // ---- Bedienung ----
  gapIn.addEventListener('input', () => { tween = null; gapK = gapIn.value / 100; apply(); });
  rotIn.addEventListener('input', () => { tween = null; vel = null; rz = +rotIn.value; apply(); });
  el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
    const on = !b.classList.contains('on'); haptic();
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    planes[b.dataset.t].classList.toggle('off', !on);
  });
  // Wischen dreht/kippt den Stapel (mit Trägheit)
  let drag = null;
  stage.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    tween = null; vel = null;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), vz: 0, vx: 0 };
    try { stage.setPointerCapture(e.pointerId); } catch {}
  });
  stage.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const now = performance.now(), dt = Math.max(1, now - drag.t);
    const dz = (e.clientX - drag.x) * 0.4, dx = -(e.clientY - drag.y) * 0.3;
    rz += dz; rx = Math.max(0, Math.min(85, rx + dx));
    drag.vz = drag.vz * 0.6 + (dz / dt) * 0.4; drag.vx = drag.vx * 0.6 + (dx / dt) * 0.4;
    drag.x = e.clientX; drag.y = e.clientY; drag.t = now;
    syncRot();
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; apply(); });
  });
  const up = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (reduced || performance.now() - d.t > 90) return;
    vel = { z: d.vz, x: d.vx, t: performance.now() }; kick();
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('dblclick', () => { haptic(); tweenTo({ rx: ISO.rx, rz: ISO.rz, g: gapIn.value / 100 }, 700); });

  return result;
}
