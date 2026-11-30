// ================= Präzisionslupe über dem Daumen (iOS-Touch-Loupe) =================
// Nur bei Touch-Eingaben: Während Markieren, Zeichnen, Radieren oder Anpassen schwebt ein rundes
// <canvas> ca. 75 px über der Fingerspitze und zeigt den Bereich unter dem Finger 2,2× vergrößert.
//
// 60 FPS: kein toDataURL() – pro Frame (requestAnimationFrame) wird der Ausschnitt direkt per
// drawImage() aus dem gerenderten PDF-Canvas kopiert (Quell-Pixel = CSS-Pixel × Canvas-Auflösung,
// damit sind devicePixelRatio und Zoom automatisch berücksichtigt). Die SVG-Annotationen werden nur
// als kleiner Ausschnitt um den Finger asynchron gerastert (gedrosselt, nie mehrere gleichzeitig);
// der laufende Strich bzw. Radierer wird live in die Lupe gezeichnet.
//
// api.frame(cx, cy) → { pages: [{ rect, canvas }], layer: { svg, w, h, skip, hidden } | null,
//                       live(g, map, k) }   – rect = Bildschirm-Box der Seite, map(clientX, clientY) → Lupen-Pixel,
//                                             k = Lupen-Pixel je CSS-Pixel

const D = 116, Z = 2.2, LIFT = 75, SIDE = 46, EDGE = 8;
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const LAYER_CSS = '.tsel rect{fill:rgba(64,150,255,.28)}.tsel-h line{stroke:#2f80ff;stroke-width:1.6px;vector-effect:non-scaling-stroke}' +
  '.tsel-h circle{fill:#2f80ff}.tsel-h .tsel-hit{fill:none}.draft{fill:rgba(255,106,91,.12);stroke:#ff6a5b;stroke-width:1px;stroke-dasharray:4 3;vector-effect:non-scaling-stroke}';

// Safe-Area oben (env() lässt sich nur über ein Element messen)
let safeTop = null;
function readSafeTop() {
  const p = document.createElement('div');
  p.style.cssText = 'position:fixed;top:0;left:0;height:0;visibility:hidden;padding-top:env(safe-area-inset-top,0px)';
  document.body.appendChild(p); safeTop = parseFloat(getComputedStyle(p).paddingTop) || 0; p.remove();
}
addEventListener('resize', () => { safeTop = null; });

// drawImage mit auf die Quelle begrenztem Rechteck (Safari zeichnet sonst bei Überstand nichts)
function blit(g, src, SW, SH, sx, sy, sw, sh, W) {
  const x0 = Math.max(0, sx), y0 = Math.max(0, sy), x1 = Math.min(SW, sx + sw), y1 = Math.min(SH, sy + sh);
  if (x1 <= x0 || y1 <= y0) return;
  const fx = W / sw, fy = W / sh;
  try { g.drawImage(src, x0, y0, x1 - x0, y1 - y0, (x0 - sx) * fx, (y0 - sy) * fy, (x1 - x0) * fx, (y1 - y0) * fy); } catch {}
}

export function createTouchLoupe(api) {
  const wrap = document.createElement('div');
  wrap.className = 'tl-loupe';
  wrap.innerHTML = '<div class="tl-lens"><canvas></canvas></div>';
  document.body.appendChild(wrap);
  const cv = wrap.querySelector('canvas'), g = cv.getContext('2d', { alpha: false });
  let dpr = 0, W = 0;
  const fit = () => { const d = Math.min(3, devicePixelRatio || 1); if (d !== dpr) { dpr = d; W = cv.width = cv.height = Math.round(D * dpr); } };

  let on = false, raf = 0, fx = 0, fy = 0;
  let off = null;                     // aktueller Versatz der Lupe zum Finger (weich zum Ziel)
  // Annotations-Ausschnitt: { img, x, y, w, h (viewBox-Einheiten), svg }
  let snap = null, busy = false, dirty = true, lastSnap = 0, later = 0;

  async function raster(L, cxv, cyv, Rv) {
    busy = true; dirty = false; lastSnap = performance.now();
    const r = Rv * 2.6, x = cxv - r, y = cyv - r, s = 2 * r, px = Math.min(900, Math.round(W * 2.6));
    try {
      const c = L.svg.cloneNode(false);
      c.removeAttribute('class'); c.removeAttribute('style');
      c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      c.setAttribute('viewBox', `${x} ${y} ${s} ${s}`);
      c.setAttribute('width', px); c.setAttribute('height', px);
      const st = document.createElementNS('http://www.w3.org/2000/svg', 'style'); st.textContent = LAYER_CSS; c.appendChild(st);
      for (const n of L.svg.children) {
        const cl = n.classList;
        if (cl.contains('obj')) { if (n.dataset.id === L.skip || L.hidden?.has(n.dataset.layer)) continue; }
        else if (!cl.contains('tsel') && !cl.contains('draft')) continue;
        c.appendChild(n.cloneNode(true));
      }
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(c)], { type: 'image/svg+xml' }));
      const img = new Image();
      try { img.src = url; await img.decode(); } finally { URL.revokeObjectURL(url); }
      if (on) snap = { img, x, y, w: s, h: s, svg: L.svg, px };
    } catch { /* Ausschnitt fehlt nur in der Lupe – PDF bleibt sichtbar */ }
    busy = false;
    if (on && !raf) raf = requestAnimationFrame(draw);      // neuen Ausschnitt zeigen, auch wenn der Finger ruht
  }

  function place(cx, cy) {
    if (safeTop == null) readSafeTop();
    const top = safeTop + EDGE, vw = innerWidth, h = D / 2;
    // Ziel: mittig über dem Finger. Zu nah am oberen Rand → seitlich und leicht nach unten ausweichen
    let tx = 0, ty = -(LIFT + h);
    if (cy + ty - h < top) {
      tx = (cx > vw / 2 ? -1 : 1) * (h + SIDE);
      ty = Math.max(top + h - cy, -h * 0.35);
    }
    if (!off || reduce()) off = { x: tx, y: ty };
    else { off.x += (tx - off.x) * 0.3; off.y += (ty - off.y) * 0.3; }
    const x = Math.max(EDGE, Math.min(vw - D - EDGE, cx + off.x - h));
    const y = Math.max(top, cy + off.y - h);
    wrap.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
    return Math.abs(tx - off.x) + Math.abs(ty - off.y) > 0.5;      // Ausweichbewegung noch unterwegs
  }

  function draw() {
    raf = 0; if (!on) return;
    fit();
    const F = api.frame(fx, fy) || {}, R = D / 2 / Z, k = W / (2 * R), ox = fx - R, oy = fy - R;
    const map = (x, y) => [(x - ox) * k, (y - oy) * k];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = F.bg || '#d9dbe0'; g.fillRect(0, 0, W, W);
    // 1) PDF-Seiten: Papier weiß, dann der gerenderte Canvas
    for (const p of F.pages || []) {
      const r = p.rect; if (!r || r.right < ox || r.left > ox + 2 * R || r.bottom < oy || r.top > oy + 2 * R) continue;
      const [ax, ay] = map(r.left, r.top);
      g.fillStyle = '#fff'; g.fillRect(ax, ay, r.width * k, r.height * k);
      const c = p.canvas;
      if (c && c.width && r.width) { const q = c.width / r.width; blit(g, c, c.width, c.height, (ox - r.left) * q, (oy - r.top) * q, 2 * R * q, 2 * R * q, W); }
    }
    // 2) Annotationen (gerasterter Ausschnitt, an aktueller Seitenlage ausgerichtet)
    const L = F.layer;
    if (L?.svg) {
      const sr = L.rect || L.svg.getBoundingClientRect(), u = L.w / sr.width;    // viewBox-Einheiten je CSS-Pixel
      const cxv = (fx - sr.left) * u, cyv = (fy - sr.top) * u, Rv = R * u;
      if (snap && snap.svg === L.svg) {
        const q = snap.px / snap.w;
        blit(g, snap.img, snap.px, snap.px, (cxv - Rv - snap.x) * q, (cyv - Rv - snap.y) * q, 2 * Rv * q, 2 * Rv * q, W);
      }
      const drift = !snap || snap.svg !== L.svg || Math.abs(cxv - (snap.x + snap.w / 2)) > Rv * 1.2 || Math.abs(cyv - (snap.y + snap.h / 2)) > Rv * 1.2;
      const wait = 70 - (performance.now() - lastSnap);
      if (!busy && (drift || (dirty && wait <= 0))) raster(L, cxv, cyv, Rv);
      else if (dirty && !busy && !later) later = setTimeout(() => { later = 0; if (on && !raf) raf = requestAnimationFrame(draw); }, wait);
    }
    // 3) Live-Inhalt (laufender Strich, Radierer)
    if (F.live) { g.save(); try { F.live(g, map, k); } catch {} g.restore(); }
    // 4) Dezentes Fadenkreuz
    const m = W / 2, a = 4 * dpr, b = 13 * dpr;
    g.lineCap = 'round';
    for (const [col, lw] of [['rgba(255,255,255,.85)', 3 * dpr], ['rgba(255,106,91,.9)', 1.2 * dpr]]) {
      g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
      g.moveTo(m, m - b); g.lineTo(m, m - a); g.moveTo(m, m + a); g.lineTo(m, m + b);
      g.moveTo(m - b, m); g.lineTo(m - a, m); g.moveTo(m + a, m); g.lineTo(m + b, m); g.stroke();
    }
    if (place(fx, fy)) raf = requestAnimationFrame(draw);
  }

  return {
    /** Fingerposition (Bildschirm) – zeichnet im nächsten Frame */
    track(cx, cy) {
      fx = cx; fy = cy;
      if (!on) { on = true; off = null; snap = null; dirty = true; draw(); requestAnimationFrame(() => on && wrap.classList.add('on')); return; }
      if (!raf) raf = requestAnimationFrame(draw);
    },
    /** Annotationen haben sich geändert → Ausschnitt neu rastern (gedrosselt) */
    invalidate() { dirty = true; },
    /** Inhalt hat sich ohne Fingerbewegung geändert (z. B. Form rastet ein) */
    refresh() { if (on) { dirty = true; if (!raf) raf = requestAnimationFrame(draw); } },
    get on() { return on; },
    hide() {
      if (!on) return;
      on = false; cancelAnimationFrame(raf); raf = 0; snap = null; clearTimeout(later); later = 0;
      wrap.classList.remove('on');
    },
  };
}
