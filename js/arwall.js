// ================= AR-Wandvorschau (Poster & Pläne live an der Wand testen) =================
// Vollbild-Ansicht: Live-Bild der Rückkamera (oder – ohne Kamera – ein neutraler Wandhintergrund),
// darüber schwebt die PDF-Seite als „Ausdruck“ mit Wand-Schatten und optionalem Rahmen.
// Gesten: Ziehen = verschieben · Zwei Finger = Abstand (Zoom) & Drehen · Regler = Perspektive-Neigung.
// Papierformat A4…A1 oder Originalgröße: Größen werden in mm geführt (1 Einheit = 1 mm), die Anzeige
// skaliert per Transform. Annahme für den Maßstab: Bildbreite ≈ 1,1 m Wand (Zoom = Abstand zur Wand).
// Das Foto wird ohne Bibliothek gerechnet: Perspektiv-Verzerrung per Dreiecks-Raster aus derselben
// Matrix (DOMMatrix) wie die Bildschirmansicht.
//
// arWall({ pdf, page, name }) → Promise (wird beim Schließen erfüllt)

import { icon } from './icons.js';
import { haptic, toast } from './ui.js';

const MM = 25.4 / 72;
const FORMATS = [['a4', 'A4', 210, 297], ['a3', 'A3', 297, 420], ['a2', 'A2', 420, 594], ['a1', 'A1', 594, 841], ['orig', 'Original', 0, 0]];
const FRAMES = {
  none: { label: 'Ohne' },
  black: { label: 'Schwarz', c: '#15161a', c2: '#2c2e35' },
  white: { label: 'Weiß', c: '#f4f2ee', c2: '#cfccc5' },
  oak: { label: 'Eiche', c: '#b98a58', c2: '#8d6538' },
};
const WALL_MM = 1100;   // angenommene Bildbreite an der Wand bei Zoom 1

// Neutraler Wohnzimmer-/Wandhintergrund (Fallback ohne Kamera, auch für das Foto)
export function paintRoom(g, W, H) {
  const wall = g.createLinearGradient(0, 0, W * 0.3, H);
  wall.addColorStop(0, '#e6e1d9'); wall.addColorStop(1, '#d3cdc3');
  g.fillStyle = wall; g.fillRect(0, 0, W, H);
  const light = g.createRadialGradient(W * 0.3, H * 0.18, 0, W * 0.3, H * 0.18, Math.max(W, H) * 0.8);
  light.addColorStop(0, 'rgba(255,255,255,.55)'); light.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = light; g.fillRect(0, 0, W, H);
  const fy = H * 0.84;
  // Boden (Holzdielen) + Sockelleiste
  const fl = g.createLinearGradient(0, fy, 0, H); fl.addColorStop(0, '#9b7a58'); fl.addColorStop(1, '#6e5238');
  g.fillStyle = fl; g.fillRect(0, fy, W, H - fy);
  g.strokeStyle = 'rgba(0,0,0,.14)'; g.lineWidth = 1;
  for (let i = 1; i < 6; i++) { const x = (W / 6) * i; g.beginPath(); g.moveTo(W / 2 + (x - W / 2) * 0.55, fy); g.lineTo(W / 2 + (x - W / 2) * 1.5, H); g.stroke(); }
  g.fillStyle = '#f1eee8'; g.fillRect(0, fy - H * 0.022, W, H * 0.022);
  g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(0, fy, W, 3);
  // Sideboard + Pflanze als ruhige Silhouetten
  const sw = W * 0.52, sx = W * 0.24, sh = H * 0.1, sy = fy - sh - H * 0.015;
  g.fillStyle = '#7d5f43'; g.beginPath(); g.roundRect(sx, sy, sw, sh, 4); g.fill();
  g.fillStyle = 'rgba(255,255,255,.09)'; g.fillRect(sx, sy, sw, 3);
  g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(sx + sw / 2 - 1, sy + 6, 2, sh - 12);
  g.fillStyle = '#4c3a29'; g.fillRect(sx + 10, sy + sh, 6, H * 0.015); g.fillRect(sx + sw - 16, sy + sh, 6, H * 0.015);
  const px = sx + sw * 0.86, py = sy;
  g.fillStyle = '#e7e2d8'; g.beginPath(); g.roundRect(px - 13, py - 26, 26, 26, 4); g.fill();
  g.fillStyle = '#6f8f5a';
  [[0, -62, 11, 38, 0], [-16, -50, 9, 30, -.5], [16, -50, 9, 30, .5], [-7, -70, 8, 28, -.2], [8, -68, 8, 26, .25]].forEach(([dx, dy, rx, ry, r]) => { g.beginPath(); g.ellipse(px + dx, py + dy, rx, ry, r, 0, 7); g.fill(); });
  const v = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.8);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.22)');
  g.fillStyle = v; g.fillRect(0, 0, W, H);
}

// Bild per Dreiecks-Raster perspektivisch auf ein Viereck legen (Foto-Export)
function drawWarped(g, img, M, rect, N = 14) {
  const pt = (x, y) => { const p = M.transformPoint(new DOMPoint(x, y, 0, 1)); return [p.x / p.w, p.y / p.w]; };
  const sw = img.width, sh = img.height;
  const tri = (s0, s1, s2, d0, d1, d2) => {
    const cx = (d0[0] + d1[0] + d2[0]) / 3, cy = (d0[1] + d1[1] + d2[1]) / 3;
    const ex = p => { const dx = p[0] - cx, dy = p[1] - cy, l = Math.hypot(dx, dy) || 1; return [p[0] + dx / l * 0.8, p[1] + dy / l * 0.8]; };
    const [a0, a1, a2] = [ex(d0), ex(d1), ex(d2)];
    g.save(); g.beginPath(); g.moveTo(a0[0], a0[1]); g.lineTo(a1[0], a1[1]); g.lineTo(a2[0], a2[1]); g.closePath(); g.clip();
    const det = (s1[0] - s0[0]) * (s2[1] - s0[1]) - (s2[0] - s0[0]) * (s1[1] - s0[1]);
    if (Math.abs(det) > 1e-9) {
      const a = ((d1[0] - d0[0]) * (s2[1] - s0[1]) - (d2[0] - d0[0]) * (s1[1] - s0[1])) / det;
      const c = ((s1[0] - s0[0]) * (d2[0] - d0[0]) - (s2[0] - s0[0]) * (d1[0] - d0[0])) / det;
      const b = ((d1[1] - d0[1]) * (s2[1] - s0[1]) - (d2[1] - d0[1]) * (s1[1] - s0[1])) / det;
      const d = ((s1[0] - s0[0]) * (d2[1] - d0[1]) - (s2[0] - s0[0]) * (d1[1] - d0[1])) / det;
      g.transform(a, b, c, d, d0[0] - a * s0[0] - c * s0[1], d0[1] - b * s0[0] - d * s0[1]);
      g.drawImage(img, 0, 0);
    }
    g.restore();
  };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const sx0 = sw * i / N, sx1 = sw * (i + 1) / N, sy0 = sh * j / N, sy1 = sh * (j + 1) / N;
    const x0 = rect.x + rect.w * i / N, x1 = rect.x + rect.w * (i + 1) / N, y0 = rect.y + rect.h * j / N, y1 = rect.y + rect.h * (j + 1) / N;
    const A = pt(x0, y0), B = pt(x1, y0), C = pt(x1, y1), D = pt(x0, y1);
    tri([sx0, sy0], [sx1, sy0], [sx1, sy1], A, B, C);
    tri([sx0, sy0], [sx1, sy1], [sx0, sy1], A, C, D);
  }
}

export async function arWall({ pdf, page = 0, name = '' }) {
  const N = pdf.numPages;
  let pageNo = Math.max(0, Math.min(N - 1, page));
  let tex = null, pageMM = [210, 297];
  const loadTex = async () => {
    const p = await pdf.getPage(pageNo + 1);
    const v1 = p.getViewport({ scale: 1 });
    pageMM = [v1.width * MM, v1.height * MM];
    const vp = p.getViewport({ scale: Math.min(3, 1700 / Math.max(v1.width, v1.height)) });
    const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    try { await p.render({ canvasContext: g, viewport: vp }).promise; }
    catch (e) { c.width = c.height = 0; throw e; }
    finally { p.cleanup(); }
    if (tex) tex.width = tex.height = 0;               // alte Textur (bis ~11 MB) sofort frei
    tex = c;
  };
  try { await loadTex(); } catch (e) { console.error(e); toast('Seite konnte nicht gezeichnet werden', true); return; }

  const S = { x: 0, y: 0, k: 1, rot: 0, rx: 0, ry: 0, fmt: 'a2', frame: 'black' };
  const el = document.createElement('div');
  el.className = 'ar'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'AR-Wandvorschau');
  el.innerHTML = `
    <div class="ar-stage" data-stage>
      <video class="ar-vid" playsinline muted autoplay hidden></video>
      <canvas class="ar-room" data-room></canvas>
      <div class="ar-anchor" data-anchor>
        <div class="ar-frame" data-frame><div class="ar-paper" data-paper></div></div>
      </div>
      <div class="ar-flash" data-flash></div>
      <div class="ar-hint" data-hint>Ziehen = verschieben · Zwei Finger = Abstand &amp; Drehen</div>
    </div>
    <div class="ar-top">
      <button class="xpl-x" data-x aria-label="Schließen">${icon('x')}</button>
      <div class="xpl-title"><b>An der Wand testen</b><span data-info></span></div>
      <button class="xpl-x" data-cam aria-label="Kamera oder Wandhintergrund">${icon('camera')}</button>
    </div>
    <div class="ar-last" data-last hidden><img alt=""><button data-share>${icon('share')}</button><button data-save>${icon('download')}</button></div>
    <div class="ar-panel">
      <div class="ar-row no-swipe" data-fmts>${FORMATS.map(([k, l]) => `<button data-fmt="${k}">${l}</button>`).join('')}</div>
      <div class="ar-row no-swipe" data-frames>${Object.entries(FRAMES).map(([k, f]) => `<button data-frame-k="${k}">${f.c ? `<i style="background:${f.c}"></i>` : ''}${f.label}</button>`).join('')}</div>
      <div class="ar-sl"><span>Seitlich</span><input type="range" min="-50" max="50" step="1" value="0" data-ry aria-label="Neigung seitlich"><span>Hoch/Runter</span><input type="range" min="-40" max="40" step="1" value="0" data-rx aria-label="Neigung vertikal"></div>
      <div class="ar-btns">
        ${N > 1 ? `<button data-pg="-1" aria-label="Vorherige Seite">${icon('chevronLeft')}</button>` : ''}
        <button data-reset>${icon('rotate')}<span>Zurücksetzen</span></button>
        <button class="ar-shot" data-shot aria-label="Foto aufnehmen"><i></i></button>
        <span class="ar-pgl" data-pgl></span>
        ${N > 1 ? `<button data-pg="1" aria-label="Nächste Seite">${icon('chevronRight')}</button>` : ''}
      </div>
    </div>`;
  document.body.appendChild(el);
  const $ = s => el.querySelector(s);
  const stage = $('[data-stage]'), vid = $('video'), room = $('[data-room]'), anchor = $('[data-anchor]'), frameEl = $('[data-frame]'), paper = $('[data-paper]');
  let sw = 0, sh = 0, stream = null, camOn = false, lastBlob = null, closed = false;

  // ---------- Größen ----------
  const paperMM = () => {
    const [pw, ph] = pageMM;
    if (S.fmt === 'orig') return [pw, ph];
    const f = FORMATS.find(x => x[0] === S.fmt);
    const [fw, fh] = pw > ph ? [f[3], f[2]] : [f[2], f[3]];
    const s = Math.min(fw / pw, fh / ph);
    return [pw * s, ph * s];
  };
  const bw = (w, h) => S.frame === 'none' ? 0 : Math.max(8, Math.min(w, h) * 0.035);
  const ppm = () => sw / WALL_MM * S.k;                     // Pixel pro mm auf dem Bildschirm
  const persp = () => Math.max(sw, sh) * 1.1;
  const xform = (f = 1) => `translate(${S.x * f}px, ${S.y * f}px) perspective(${persp() * f}px) rotateX(${S.rx}deg) rotateY(${S.ry}deg) rotate(${S.rot}deg) scale(${ppm() * f})`;
  const cm = v => (v / 10).toLocaleString('de-DE', { maximumFractionDigits: 1 });

  const layout = () => {
    const [w, h] = paperMM(), b = bw(w, h), fc = FRAMES[S.frame];
    frameEl.style.cssText = `left:${-(w / 2 + b)}px;top:${-(h / 2 + b)}px;width:${w + 2 * b}px;height:${h + 2 * b}px;padding:${b}px;` +
      (fc.c ? `background:linear-gradient(135deg,${fc.c},${fc.c2});` : 'background:transparent;');
    frameEl.classList.toggle('nofr', !fc.c);
    paper.style.width = w + 'px'; paper.style.height = h + 'px'; paper.style.backgroundImage = `url(${texUrl})`;
    $('[data-info]').textContent = `${S.fmt === 'orig' ? 'Originalgröße' : FORMATS.find(f => f[0] === S.fmt)[1]} · ${cm(w)} × ${cm(h)} cm${b ? ' · mit Rahmen' : ''}`;
    el.querySelectorAll('[data-fmt]').forEach(x => x.classList.toggle('on', x.dataset.fmt === S.fmt));
    el.querySelectorAll('[data-frame-k]').forEach(x => x.classList.toggle('on', x.dataset.frameK === S.frame));
    if ($('[data-pgl]')) $('[data-pgl]').textContent = N > 1 ? `S. ${pageNo + 1}/${N}` : '';
    place();
  };
  const place = () => { anchor.style.transform = xform(); };
  let texUrl = '';
  const setTex = () => { texUrl = tex.toDataURL('image/jpeg', 0.88); };

  // ---------- Hintergrund: Kamera oder Raum ----------
  const drawRoom = () => {
    const dpr = Math.min(2, devicePixelRatio || 1);
    room.width = Math.round(sw * dpr); room.height = Math.round(sh * dpr);
    paintRoom(room.getContext('2d'), room.width, room.height);
  };
  const stopCam = () => { try { stream?.getTracks().forEach(t => t.stop()); } catch {} stream = null; vid.srcObject = null; vid.hidden = true; room.hidden = false; camOn = false; };
  const startCam = async (quiet) => {
    if (!navigator.mediaDevices?.getUserMedia) { if (!quiet) toast('Keine Kamera verfügbar – Wandhintergrund aktiv', true); return false; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (closed || !el.isConnected) { stopCam(); return false; }   // während der Freigabe-Abfrage geschlossen
      vid.srcObject = stream; try { await vid.play(); } catch {}
      vid.hidden = false; room.hidden = true; camOn = true; return true;
    } catch (e) {
      stopCam();
      if (!quiet) toast(e && e.name === 'NotAllowedError' ? 'Kamera nicht erlaubt – Wandhintergrund aktiv' : 'Keine Kamera verfügbar – Wandhintergrund aktiv', true);
      return false;
    }
  };
  $('[data-cam]').onclick = async () => { haptic(); if (camOn) { stopCam(); } else await startCam(); $('[data-cam]').classList.toggle('on', camOn); };

  // ---------- Größe der Bühne ----------
  const measure = () => {
    const r = stage.getBoundingClientRect(); const first = !sw;
    sw = r.width; sh = r.height; drawRoom();
    if (first) { S.x = sw / 2; S.y = sh * 0.42; }
    place();
  };
  window.addEventListener('resize', measure);

  // ---------- Gesten ----------
  const ptrs = new Map();
  let g0 = null, down = null;
  const snap = () => {
    const a = [...ptrs.values()];
    g0 = { x: S.x, y: S.y, k: S.k, rot: S.rot };
    if (a.length >= 2) { const [p, q] = a; g0.d = Math.hypot(q.x - p.x, q.y - p.y) || 1; g0.a = Math.atan2(q.y - p.y, q.x - p.x); g0.cx = (p.x + q.x) / 2; g0.cy = (p.y + q.y) / 2; }
    else if (a.length === 1) { g0.cx = a[0].x; g0.cy = a[0].y; }
  };
  stage.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    down = { x: e.clientX, y: e.clientY };
    stage.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); snap();
    $('[data-hint]').classList.add('off');
  });
  stage.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const a = [...ptrs.values()];
    if (a.length >= 2 && g0.d) {
      const [p, q] = a, d = Math.hypot(q.x - p.x, q.y - p.y) || 1, ang = Math.atan2(q.y - p.y, q.x - p.x);
      const cx = (p.x + q.x) / 2, cy = (p.y + q.y) / 2;
      S.k = Math.max(0.2, Math.min(8, g0.k * d / g0.d));
      S.rot = g0.rot + (ang - g0.a) * 180 / Math.PI;
      // Zoom um den Fingermittelpunkt (Papiermitte wandert mit)
      const r = S.k / g0.k;
      S.x = cx + (g0.x - g0.cx) * r; S.y = cy + (g0.y - g0.cy) * r;
    } else if (a.length === 1 && g0.d === undefined) {
      S.x = g0.x + a[0].x - g0.cx; S.y = g0.y + a[0].y - g0.cy;
    }
    place();
  });
  const up = e => { ptrs.delete(e.pointerId); snap(); if (ptrs.size === 1) g0.d = undefined; };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', e => { e.preventDefault(); S.k = Math.max(0.2, Math.min(8, S.k * (e.deltaY < 0 ? 1.08 : 1 / 1.08))); place(); }, { passive: false });
  // Doppeltippen: Neigung & Drehung zurück
  let lastTap = 0;
  stage.addEventListener('pointerup', e => { if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) { lastTap = 0; return; } const t = performance.now(); if (t - lastTap < 280) reset(); lastTap = t; });

  const reset = () => { S.x = sw / 2; S.y = sh * 0.42; S.k = 1; S.rot = 0; S.rx = 0; S.ry = 0; $('[data-rx]').value = 0; $('[data-ry]').value = 0; haptic(); place(); };
  $('[data-reset]').onclick = reset;
  $('[data-ry]').oninput = e => { S.ry = +e.target.value; place(); };
  $('[data-rx]').oninput = e => { S.rx = +e.target.value; place(); };
  el.querySelectorAll('[data-fmt]').forEach(b => b.onclick = () => { S.fmt = b.dataset.fmt; haptic(); layout(); });
  el.querySelectorAll('[data-frame-k]').forEach(b => b.onclick = () => { S.frame = b.dataset.frameK; haptic(); layout(); });
  el.querySelectorAll('[data-pg]').forEach(b => b.onclick = async () => {
    const n = pageNo + +b.dataset.pg; if (n < 0 || n >= N) return;
    pageNo = n; haptic();
    try { await loadTex(); setTex(); layout(); } catch (e) { console.error(e); }
  });

  // ---------- Foto ----------
  const shot = async () => {
    haptic();
    const f = Math.min(2, 1800 / Math.max(sw, sh), Math.max(1, devicePixelRatio || 1));
    const W = Math.round(sw * f), H = Math.round(sh * f);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    if (camOn && vid.videoWidth) {
      const k = Math.max(W / vid.videoWidth, H / vid.videoHeight), dw = vid.videoWidth * k, dh = vid.videoHeight * k;
      g.drawImage(vid, (W - dw) / 2, (H - dh) / 2, dw, dh);
    } else paintRoom(g, W, H);
    const M = new DOMMatrix(xform(f));
    const [w, h] = paperMM(), b = bw(w, h), fc = FRAMES[S.frame];
    const quad = (x, y, qw, qh) => [[x, y], [x + qw, y], [x + qw, y + qh], [x, y + qh]].map(([a, d]) => { const p = M.transformPoint(new DOMPoint(a, d, 0, 1)); return [p.x / p.w, p.y / p.w]; });
    const fill = (q, style) => { g.beginPath(); q.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); g.fillStyle = style; g.fill(); };
    const outer = quad(-w / 2 - b, -h / 2 - b, w + 2 * b, h + 2 * b);
    const s = ppm() * f;
    g.save(); g.shadowColor = 'rgba(0,0,0,.42)'; g.shadowBlur = 30 * s; g.shadowOffsetY = 14 * s; fill(outer, fc.c || '#fff'); g.restore();
    if (fc.c) {
      const grd = g.createLinearGradient(outer[0][0], outer[0][1], outer[2][0], outer[2][1]); grd.addColorStop(0, fc.c); grd.addColorStop(1, fc.c2);
      fill(outer, grd);
    }
    drawWarped(g, tex, M, { x: -w / 2, y: -h / 2, w, h });
    g.save(); g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = Math.max(1, s * 0.5);
    const q = quad(-w / 2, -h / 2, w, h); g.beginPath(); q.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); g.stroke(); g.restore();
    const fl = $('[data-flash]'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
    const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.9));
    c.width = c.height = 0;
    if (!blob) return toast('Foto konnte nicht gespeichert werden', true);
    lastBlob = blob;
    const box = $('[data-last]'); box.hidden = false; const im = box.querySelector('img'); if (im.src.startsWith('blob:')) URL.revokeObjectURL(im.src); im.src = URL.createObjectURL(blob);
  };
  $('[data-shot]').onclick = shot;
  const fileName = () => `${(name || 'Wandvorschau').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, ' ').trim()} – Wandvorschau.jpg`;
  $('[data-save]').onclick = () => {
    if (!lastBlob) return; const a = document.createElement('a'); a.href = URL.createObjectURL(lastBlob); a.download = fileName();
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); toast('Vorschaubild gesichert');
  };
  $('[data-share]').onclick = async () => {
    if (!lastBlob) return;
    const file = new File([lastBlob], fileName(), { type: 'image/jpeg' });
    try { if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], title: 'Wandvorschau' }); } catch (e) { if (e && e.name === 'AbortError') return; }
    $('[data-save]').click();
  };

  // ---------- Start & Ende ----------
  setTex(); measure(); layout();
  requestAnimationFrame(() => el.classList.add('in'));
  startCam(true).then(ok => { $('[data-cam]').classList.toggle('on', ok); if (!ok) toast('Keine Kamera – neutraler Wandhintergrund aktiv'); });

  // App im Hintergrund → Kamera sofort freigeben (Knopf zeigt danach „aus“, Wandhintergrund übernimmt)
  const onVis = () => { if (document.hidden && camOn) { stopCam(); $('[data-cam]').classList.remove('on'); } };
  document.addEventListener('visibilitychange', onVis);

  return new Promise(resolve => {
    const done = () => {
      if (closed) return; closed = true;
      window.removeEventListener('resize', measure); document.removeEventListener('visibilitychange', onVis); stopCam();
      const im = el.querySelector('.ar-last img'); if (im?.src.startsWith('blob:')) URL.revokeObjectURL(im.src);
      el.classList.remove('in');
      setTimeout(() => { el.remove(); room.width = room.height = 0; if (tex) tex.width = tex.height = 0; tex = null; }, 250);
      resolve();
    };
    $('[data-x]').onclick = done;
  });
}
