// ================= Präzisions-Radierer =================
// Wie Apple Markup: Striche werden genau unter der Radiererspitze aufgetrennt (Vektor bleibt Vektor →
// das PDF bekommt beim Speichern exakt die Reststücke). Unterschriften (Bilder) werden pixelgenau
// mit destination-out radiert. Dazu rieseln kleine Radierkrümel nach unten.
import { reducedMotion } from './ui.js';

/** Radius der Radiererspitze in Bildschirm-Pixeln */
export const ERASER_SIZES = { s: 7, m: 13, l: 24 };
export const ERASER_NAMES = { s: 'Klein', m: 'Mittel', l: 'Groß' };

// ---------- Striche geometrisch auftrennen ----------
const boxCache = new WeakMap();
function box(P) {
  let b = boxCache.get(P);
  if (!b) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of P) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    boxCache.set(P, b = [x0, y0, x1, y1]);
  }
  return b;
}

/**
 * Schneidet aus einem Polygonzug alles heraus, was im Kreis (cx, cy, R) liegt.
 * → null (nichts berührt) oder Liste der übrig gebliebenen Stücke (kann leer sein).
 */
export function cutStroke(P, cx, cy, R, minLen = 0) {
  const [x0, y0, x1, y1] = box(P);
  if (cx < x0 - R || cx > x1 + R || cy < y0 - R || cy > y1 + R) return null;
  const R2 = R * R;
  if (P.length === 1) return (P[0][0] - cx) ** 2 + (P[0][1] - cy) ** 2 <= R2 ? [] : null;
  const pieces = [];
  let cur = [], cut = false, firstOpen = true;
  const lastIn = (P[0][0] - cx) ** 2 + (P[0][1] - cy) ** 2 <= R2;
  if (!lastIn) cur.push(P[0]); else { cut = true; firstOpen = false; }
  for (let k = 1; k < P.length; k++) {
    const A = P[k - 1], B = P[k];
    const dx = B[0] - A[0], dy = B[1] - A[1], fx = A[0] - cx, fy = A[1] - cy;
    const a = dx * dx + dy * dy, b = 2 * (fx * dx + fy * dy), c = fx * fx + fy * fy - R2;
    let s = 1, e = 0;                                   // Abschnitt [s, e] des Segments liegt im Kreis
    if (a < 1e-12) { if (c <= 0) { s = 0; e = 1; } }
    else {
      const disc = b * b - 4 * a * c;
      if (disc > 0) {
        const q = Math.sqrt(disc);
        s = Math.max(0, (-b - q) / (2 * a)); e = Math.min(1, (-b + q) / (2 * a));
      }
    }
    if (s < e) {
      cut = true;
      if (s > 0) { if (!cur.length) cur.push(A); cur.push([A[0] + dx * s, A[1] + dy * s]); }
      if (cur.length) pieces.push(cur);
      cur = e < 1 ? [[A[0] + dx * e, A[1] + dy * e], B] : [];
    } else {
      if (!cur.length) cur.push(A);
      cur.push(B);
    }
  }
  if (!cut) return null;
  if (cur.length) pieces.push(cur);
  // Geschlossene Form (Kreis, Rechteck): Ende und Anfang wieder zu einem Stück verbinden
  const L = P[P.length - 1];
  if (firstOpen && pieces.length > 1 && cur.length && Math.hypot(L[0] - P[0][0], L[1] - P[0][1]) < 1e-3) {
    const head = pieces.shift(), tail = pieces.pop();
    pieces.push(tail.concat(head.slice(1)));
  }
  return pieces.filter(p => p.length > 1 && strokeLen(p) > minLen);
}
export function strokeLen(P) {
  let l = 0;
  for (let k = 1; k < P.length; k++) l += Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]);
  return l;
}

// ---------- Bilder (Unterschriften) pixelgenau radieren ----------
/** o: Bild-Objekt (x, y, w, h in PDF-Einheiten). Koordinaten für hit/cut: lokal (0..w, 0..h). */
export function imgEraser(o) {
  const st = { dirty: false, cv: null, ctx: null, pending: [], k: 1 };
  st.ready = new Promise(res => {
    const im = new Image();
    im.onload = () => {
      const W = Math.round(Math.min(2400, Math.max(im.naturalWidth || 1, o.w * 4)));
      const H = Math.max(1, Math.round(W * o.h / o.w));
      st.cv = document.createElement('canvas'); st.cv.width = W; st.cv.height = H;
      st.ctx = st.cv.getContext('2d', { willReadFrequently: true });
      st.ctx.drawImage(im, 0, 0, W, H);
      st.k = W / o.w;
      st.pending.forEach(([x, y, r]) => punch(x, y, r)); st.pending = [];
      res(true);
    };
    im.onerror = () => res(false);
    im.src = o.src;
  });
  const punch = (x, y, r) => {
    const g = st.ctx; g.globalCompositeOperation = 'destination-out';
    g.beginPath(); g.arc(x * st.k, y * st.k, r * st.k, 0, Math.PI * 2); g.fill();
    g.globalCompositeOperation = 'source-over';
  };
  /** Tinte unter der Spitze? → Farbe (für die Krümel) oder null */
  st.hit = (x, y, r) => {
    if (x < -r || y < -r || x > o.w + r || y > o.h + r) return null;
    if (!st.cv) return '#3a3d44';                       // noch nicht geladen: Rahmen genügt
    const k = st.k, X0 = Math.max(0, Math.floor((x - r) * k)), Y0 = Math.max(0, Math.floor((y - r) * k));
    const X1 = Math.min(st.cv.width, Math.ceil((x + r) * k)), Y1 = Math.min(st.cv.height, Math.ceil((y + r) * k));
    if (X1 <= X0 || Y1 <= Y0) return null;
    const d = st.ctx.getImageData(X0, Y0, X1 - X0, Y1 - Y0).data, w = X1 - X0, rk2 = (r * k) ** 2;
    const step = Math.max(1, Math.floor(Math.min(w, Y1 - Y0) / 10));
    let n = 0, R = 0, G = 0, B = 0;
    for (let yy = 0; yy < Y1 - Y0; yy += step) for (let xx = 0; xx < w; xx += step) {
      const px = X0 + xx - x * k, py = Y0 + yy - y * k;
      if (px * px + py * py > rk2) continue;
      const o4 = (yy * w + xx) * 4;
      if (d[o4 + 3] > 40) { n++; R += d[o4]; G += d[o4 + 1]; B += d[o4 + 2]; }
    }
    return n ? `rgb(${R / n | 0},${G / n | 0},${B / n | 0})` : null;
  };
  st.cut = (x, y, r) => { st.dirty = true; if (st.cv) punch(x, y, r); else st.pending.push([x, y, r]); };
  /** → neue PNG-Daten-URL, null (alles wegradiert) oder undefined (nichts geändert) */
  st.bake = async () => {
    if (!st.dirty || !(await st.ready)) return undefined;
    const d = st.ctx.getImageData(0, 0, st.cv.width, st.cv.height).data;
    let left = 0;
    for (let i = 3; i < d.length; i += 16) if (d[i] > 20 && ++left > 6) break;
    if (left <= 6) return null;
    const u = st.cv.toDataURL('image/png');
    st.cv.width = st.cv.height = 0;
    return u;
  };
  return st;
}

// ---------- Mikropuls ----------
let lastPulse = 0;
export function erasePulse() {
  const t = performance.now();
  if (t - lastPulse < 75) return;
  lastPulse = t;
  try { navigator.vibrate && navigator.vibrate(3); } catch {}
}

// ---------- Radierkrümel ----------
let cv = null, ctx = null, parts = [], raf = 0, last = 0, dpr = 1;
const MAX_PARTS = 240;
function resize() {
  if (!cv) return;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(innerWidth * dpr); cv.height = Math.round(innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
function ensure() {
  if (cv) return;
  cv = document.createElement('canvas'); cv.className = 'crumbs';
  ctx = cv.getContext('2d');
  document.body.appendChild(cv);
  resize();
  addEventListener('resize', resize);
}
const parseCol = c => {
  if (!c) return [70, 72, 80];
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (m) { let h = m[1]; if (h.length === 3) h = [...h].map(x => x + x).join(''); const n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
  return m ? [+m[1], +m[2], +m[3]] : [70, 72, 80];
};

/** Krümel an der Kontaktstelle (Bildschirm-Koordinaten). tint = Tintenfarbe, n = Anzahl, vx/vy = Radierer-Bewegung (px/s) */
export function crumbs(x, y, tint, n = 2, vx = 0, vy = 0) {
  if (reducedMotion()) return;
  ensure();
  const tc = parseCol(tint), R = Math.random;
  for (let k = 0; k < n && parts.length < MAX_PARTS; k++) {
    const light = R() < 0.6;
    const base = light ? [196 + R() * 30, 196 + R() * 28, 200 + R() * 26] : [52 + R() * 20, 55 + R() * 20, 62 + R() * 20];
    const mix = 0.18 + R() * 0.17;
    const col = base.map((v, j) => Math.round(v * (1 - mix) + tc[j] * mix));
    const sz = 0.9 + R() * R() * 2.6;
    const nv = 5 + (R() * 3 | 0), shape = [];
    for (let j = 0; j < nv; j++) { const a = j / nv * Math.PI * 2 + R() * 0.5, rr = sz * (0.55 + R() * 0.6); shape.push([Math.cos(a) * rr, Math.sin(a) * rr]); }
    parts.push({
      x: x + (R() - 0.5) * 8, y: y + (R() - 0.5) * 6,
      vx: (R() - 0.5) * 70 - vx * 0.12, vy: -25 - R() * 55 - Math.max(0, vy) * 0.05,
      rot: R() * 6.28, vr: (R() - 0.5) * 10, shape, col: `rgb(${col[0]},${col[1]},${col[2]})`,
      life: 0, max: 0.85 + R() * 0.75, ph: R() * 6.28, drift: 8 + R() * 16, wob: 5 + R() * 4,
    });
  }
  if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); }
}
function step(t) {
  const dt = Math.min(0.034, Math.max(0, (t - last) / 1000)); last = t;
  ctx.clearRect(0, 0, cv.width / dpr, cv.height / dpr);
  const H = innerHeight + 20;
  let j = 0;
  for (const p of parts) {
    p.life += dt;
    if (p.life >= p.max || p.y > H) continue;
    parts[j++] = p;
    p.vy = Math.min(420, p.vy + 760 * dt);              // Schwerkraft mit Endgeschwindigkeit
    p.vx *= 1 - 1.6 * dt;                               // Luftwiderstand
    p.x += (p.vx + Math.sin(p.ph + p.life * p.wob) * p.drift) * dt;
    p.y += p.vy * dt;
    p.rot += p.vr * dt;
    const f = p.life / p.max;
    ctx.globalAlpha = f < 0.06 ? f / 0.06 : f > 0.55 ? Math.max(0, 1 - (f - 0.55) / 0.45) : 1;
    ctx.fillStyle = p.col;
    const c = Math.cos(p.rot), s = Math.sin(p.rot), sh = p.shape;
    ctx.beginPath();
    ctx.moveTo(p.x + sh[0][0] * c - sh[0][1] * s, p.y + sh[0][0] * s + sh[0][1] * c);
    for (let k = 1; k < sh.length; k++) ctx.lineTo(p.x + sh[k][0] * c - sh[k][1] * s, p.y + sh[k][0] * s + sh[k][1] * c);
    ctx.fill();
  }
  parts.length = j;
  ctx.globalAlpha = 1;
  raf = parts.length ? requestAnimationFrame(step) : 0;
  if (!raf) release();
}
// Vollbild-Leinwand (iPhone ~12 MB) nach dem letzten Krümel wieder abbauen – ensure() legt sie bei Bedarf neu an
function release() {
  if (!cv) return;
  removeEventListener('resize', resize);
  cv.remove(); cv.width = cv.height = 0;
  cv = ctx = null;
}
