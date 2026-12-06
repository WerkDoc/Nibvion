// ================= Leuchttisch (Fotografen-Lightbox) =================
// Große, hinterleuchtete Arbeitsfläche: Seiten eines oder mehrerer PDFs als frei bewegliche
// Papierkarten. Pinch-Zoom/Verschieben, Karten ziehen, antippen = Reihenfolge-Nummer,
// Auto-Anordnen, Vergleichen (2 Seiten auf Bildschirmbreite), als neues PDF sammeln.
//
// Flüssig: Kamera = ein transform auf der Welt-Ebene; Karten = je ein transform.
// Das Raster läuft während einer Geste per transform mit und wird erst danach neu gezeichnet.
// Seitenbilder: erst klein, beim Hineinzoomen werden sichtbare Karten scharf nachgeladen.
//
// lightbox({ sources: [{ name, bytes, pdf?, pages?: [{ i, rot }] }], ctx })
//   ctx: { docBytes(d), pickDoc(), saveNewDoc(bytes, name) → id, openDoc(id) }
// lightboxTool(doc, ctx) – Einstieg aus „Werkzeuge“

import { loadPdf, closePdf } from './pdfcore.js';
import { icon } from './icons.js';
import { haptic, toast, busy, reducedMotion, easeInOut } from './ui.js';

const LONG = 200;          // längere Kartenseite in Welt-Einheiten
const GAP = 28;            // Abstand im Raster
const CELL = 24;           // Rastergröße der Tischfläche (Welt-Einheiten)
const ZMIN = 0.15, ZMAX = 5;

export async function lightboxTool(d, ctx) {
  if (!d) return;
  busy(true, 'Leuchttisch wird vorbereitet …');
  let bytes;
  try { bytes = await ctx.docBytes(d); } catch (e) { console.error(e); busy(false); return toast('PDF konnte nicht geladen werden', true); }
  busy(false);
  return lightbox({ sources: [{ name: d.name, bytes }], ctx });
}

export async function lightbox({ sources: src0 = [], ctx = {} }) {
  const reduced = reducedMotion();
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const el = document.createElement('div');
  el.className = 'lt';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Leuchttisch');
  el.innerHTML = `
    <div class="lt-top">
      <button class="lt-round" data-x aria-label="Schließen">${icon('x')}</button>
      <div class="lt-title"><b>Leuchttisch</b><span data-sub></span></div>
      ${ctx.pickDoc ? `<button class="lt-add" data-add>${icon('plus')}<span>PDF</span></button>` : ''}
    </div>
    <div class="lt-view">
      <div class="lt-grid"></div>
      <div class="lt-world"></div>
      <div class="lt-glow"></div>
    </div>
    <div class="lt-bar">
      <div class="lt-hint" data-hint></div>
      <div class="lt-zoom"><button data-zo aria-label="Verkleinern">${icon('minus')}</button><input type="range" min="0" max="1000" value="500" data-z aria-label="Zoom"><button data-zi aria-label="Vergrößern">${icon('plus')}</button><span data-zp>100 %</span></div>
      <div class="lt-acts">
        <button data-a="arrange">${icon('grid')}<span>Anordnen</span></button>
        <button data-a="compare">${icon('compare')}<span>Vergleichen</span></button>
        <button data-a="clear">${icon('eraser')}<span>Nummern weg</span></button>
        <button data-a="collect" class="pri">${icon('merge')}<span>PDF sammeln</span></button>
      </div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('lt-open');      // Auswahlfenster (+ PDF) über dem Leuchttisch
  const view = el.querySelector('.lt-view'), world = el.querySelector('.lt-world'), grid = el.querySelector('.lt-grid');
  const zIn = el.querySelector('[data-z]'), zLbl = el.querySelector('[data-zp]'), hint = el.querySelector('[data-hint]'), subEl = el.querySelector('[data-sub]');
  requestAnimationFrame(() => el.classList.add('show'));

  // ---------- Zustand ----------
  const sources = [];         // { name, bytes, pdf, own, lib }
  const cards = [];           // { id, s, i, rot, w, h, x, y, a, el, img, badge, res, url }
  let pins = [];              // Karten-IDs in Tipp-Reihenfolge
  const cam = { x: 0, y: 0, z: 1 };
  let gc = { x: 0, y: 0, z: 1 };     // Stand, mit dem das Raster zuletzt gezeichnet wurde
  // Layout-Zoom L: In Ruhe liegen die Karten in echter Bildschirmgröße (Position/Größe × L, Welt
  // ohne scale) – so zeigt der Browser die Seitenbilder pixelgenau statt eine hochskalierte Ebene.
  // Nur während einer Geste skaliert die Welt per transform um cam.z / L (flüssig, kurz unscharf).
  let L = 1;
  let VW = 360, VH = 600, dead = false, zTop = 10, cid = 0;

  // ---------- Kamera ----------
  let raf = 0;
  // Karten in der aktuellen Zoomstufe neu auslegen (Welt danach ohne scale)
  const relayout = () => { L = cam.z; for (const c of cards) { size(c); place(c); } };
  const apply = () => {
    // Speicher (iOS): Die Welt nie stark verkleinert/vergrößert zeichnen. Beim Herauszoomen aus
    // großer Zoomstufe (z. B. Regler ganz rein → ganz raus) müsste WebKit sonst die riesige Ebene
    // aller Karten in voller Auflösung rastern – der Speicher läuft über und die App stürzt ab.
    const r = cam.z / L, gliding = cards.some(c => c.el.classList.contains('glide'));
    if (gliding ? r < 0.2 || r > 5 : r < 0.5 || r > 2) relayout();
    const kz = cam.z / L;
    world.style.transform = `translate3d(${cam.x.toFixed(2)}px,${cam.y.toFixed(2)}px,0)${Math.abs(kz - 1) > 1e-4 ? ` scale(${kz.toFixed(4)})` : ''}`;
    const k = cam.z / gc.z;
    grid.style.transform = `translate3d(${(cam.x - gc.x * k).toFixed(2)}px,${(cam.y - gc.y * k).toFixed(2)}px,0) scale(${k.toFixed(4)})`;
    zIn.value = Math.round(Math.log(cam.z / ZMIN) / Math.log(ZMAX / ZMIN) * 1000);
    zLbl.textContent = Math.round(cam.z * 100) + ' %';
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (!dead) apply(); }); };
  // Nach einer Geste: Raster neu zeichnen, Karten scharf rastern, Bilder nachladen
  let commitT = 0;
  const commit = () => {
    clearTimeout(commitT);
    commitT = setTimeout(() => {
      if (dead) return;
      gc = { ...cam };
      const c = CELL * gc.z, big = c * 5;
      grid.style.backgroundSize = `${big}px ${big}px, ${big}px ${big}px, ${c}px ${c}px, ${c}px ${c}px`;
      // Rasterelement liegt bei −VW/2, −VH/2 (inset: −50 %)
      const px = ((gc.x + VW / 2) % big + big) % big, py = ((gc.y + VH / 2) % big + big) % big;
      const sx = ((gc.x + VW / 2) % c + c) % c, sy = ((gc.y + VH / 2) % c + c) % c;
      grid.style.backgroundPosition = `${px}px ${py}px, ${px}px ${py}px, ${sx}px ${sy}px, ${sx}px ${sy}px`;
      // Karten in der neuen Zoomstufe neu auslegen (nicht während einer Gleit-Animation)
      if (Math.abs(L - cam.z) > 1e-4) {
        if (cards.some(c => c.el.classList.contains('glide'))) { commit(); return; }
        relayout();
      }
      apply();
      upgradeVisible();
    }, 120);
  };
  const zoomAt = (z, sx, sy) => {
    z = Math.max(ZMIN, Math.min(ZMAX, z));
    const wx = (sx - cam.x) / cam.z, wy = (sy - cam.y) / cam.z;
    cam.z = z; cam.x = sx - wx * z; cam.y = sy - wy * z;
  };
  let tw = null;
  const flyTo = (to, ms = 650) => {
    if (reduced) { Object.assign(cam, to); apply(); commit(); return; }
    tw = { a: { ...cam }, b: to, t0: performance.now(), ms };
    const step = now => {
      if (!tw || dead) return;
      const t = Math.min(1, (now - tw.t0) / tw.ms), e = easeInOut(t);
      cam.x = tw.a.x + (tw.b.x - tw.a.x) * e; cam.y = tw.a.y + (tw.b.y - tw.a.y) * e;
      cam.z = Math.exp(Math.log(tw.a.z) + (Math.log(tw.b.z) - Math.log(tw.a.z)) * e);
      apply();
      if (t < 1) requestAnimationFrame(step); else { tw = null; commit(); }
    };
    requestAnimationFrame(step);
  };
  const bboxOf = list => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of list) { x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x + c.w); y1 = Math.max(y1, c.y + c.h); }
    return { x0, y0, x1, y1 };
  };
  const fitTo = (list, pad = 28, maxZ = 2.2) => {
    if (!list.length) return { ...cam };
    const b = bboxOf(list), bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    const z = Math.max(ZMIN, Math.min(maxZ, (VW - pad * 2) / bw, (VH - pad * 2) / bh));
    return { z, x: VW / 2 - (b.x0 + bw / 2) * z, y: VH / 2 - (b.y0 + bh / 2) * z };
  };

  // ---------- Karten ----------
  const place = (c, anim) => {
    c.el.classList.toggle('glide', !!anim && !reduced);
    c.el.style.transform = `translate3d(${(c.x * L).toFixed(2)}px,${(c.y * L).toFixed(2)}px,0) rotate(${c.a.toFixed(2)}deg)`;
  };
  const size = c => { c.el.style.width = (c.w * L).toFixed(2) + 'px'; c.el.style.height = (c.h * L).toFixed(2) + 'px'; };
  const makeCard = (s, i, rot, w, h) => {
    const c = { id: ++cid, s, i, rot, w, h, x: 0, y: 0, a: 0, res: 0, url: '' };
    c.el = document.createElement('div'); c.el.className = 'lt-card';
    size(c);
    c.el.dataset.id = c.id;
    c.el.innerHTML = `<img alt="" draggable="false"><span class="lt-pin"></span><span class="lt-pg">${sources.length > 1 ? (s + 1) + '·' : ''}${i + 1}</span>`;
    c.img = c.el.firstChild; c.badge = c.el.children[1];
    world.appendChild(c.el);
    return c;
  };
  const byId = id => cards.find(c => c.id === id);
  const updPins = () => {
    for (const c of cards) {
      const k = pins.indexOf(c.id);
      c.el.classList.toggle('pinned', k >= 0);
      if (k >= 0) c.badge.textContent = k + 1;
    }
    const n = cards.length, p = pins.length;
    hint.textContent = p ? `${p} nummeriert · „PDF sammeln“ nimmt diese Reihenfolge`
      : 'Ziehen · Antippen = Nummer · Zwei Finger = Zoom';
    subEl.textContent = `${n} ${n === 1 ? 'Seite' : 'Seiten'}${sources.length > 1 ? ` aus ${sources.length} PDFs` : ''}`;
  };

  // Raster-Anordnung (Reihenfolge: PDF, dann Seite)
  const arrange = (list, anim, y0 = 0) => {
    const cw = Math.max(...list.map(c => c.w)), ch = Math.max(...list.map(c => c.h));
    const n = list.length, ratio = VW / Math.max(1, VH - 40);
    const cols = Math.max(1, Math.min(n, Math.ceil(Math.sqrt(n * ratio * (ch + GAP) / (cw + GAP))) || 1));
    list.forEach((c, k) => {
      const col = k % cols, row = Math.floor(k / cols);
      c.x = col * (cw + GAP) + (cw - c.w) / 2; c.y = y0 + row * (ch + GAP) + (ch - c.h) / 2;
      c.a = anim === 'tidy' ? 0 : (Math.random() - 0.5) * 2.2;
      if (anim) c.el.style.transitionDelay = Math.min(320, k * 14) + 'ms';
      place(c, !!anim);
    });
    if (anim) setTimeout(() => list.forEach(c => { c.el.classList.remove('glide'); c.el.style.transitionDelay = ''; }), 1100);
  };

  // ---------- Seitenbilder (nacheinander; scharfe Versionen haben Vorrang) ----------
  const queue = [];
  let working = false;
  const want = (c, width, prio) => {
    if (c.res >= width * 0.9) return;
    const q = queue.find(j => j.c === c);
    if (q) { q.width = Math.max(q.width, width); if (prio) { queue.splice(queue.indexOf(q), 1); queue.unshift(q); } return; }
    prio ? queue.unshift({ c, width }) : queue.push({ c, width });
    pump();
  };
  const pump = async () => {
    if (working || dead) return;
    working = true;
    while (queue.length && !dead) {
      const { c, width } = queue.shift();
      if (!cards.includes(c) || c.res >= width * 0.9) continue;
      let page = null, cv = null;
      try {
        const S = sources[c.s]; page = await S.pdf.getPage(c.i + 1);
        const rot = (page.rotate + c.rot) % 360;
        const v1 = page.getViewport({ scale: 1, rotation: rot });
        let sc = width / v1.width;
        const maxPx = 4.5e6; if (v1.width * v1.height * sc * sc > maxPx) sc = Math.sqrt(maxPx / (v1.width * v1.height));
        const vp = page.getViewport({ scale: sc, rotation: rot });
        cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
        const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: cx, viewport: vp }).promise;
        try { page.cleanup(); } catch {}                       // dekodierte Bilder der Seite sofort frei
        const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.92));
        cv.width = cv.height = 0; cv = null;
        if (dead || !blob) break;
        const url = URL.createObjectURL(blob);
        const im = new Image(); im.src = url; try { await im.decode(); } catch {}
        if (dead) { URL.revokeObjectURL(url); break; }
        // erstes (kleines) Bild bleibt als Rückfall erhalten, scharfe Versionen werden ersetzt
        const old = c.url; c.url = url; c.res = vp.width; c.img.src = url; c.el.classList.add('ready');
        if (!c.low) { c.low = url; c.lowRes = vp.width; }
        else if (old && old !== c.low) setTimeout(() => URL.revokeObjectURL(old), 400);
        if (c.url !== c.low) { hiRes.delete(c); hiRes.add(c); trim(); }
      } catch (e) { console.warn(e); c.res = 1e9; if (cv) cv.width = cv.height = 0; try { page?.cleanup(); } catch {} }
    }
    working = false;
  };
  // Speicher (iOS): höchstens 6 scharfe Bilder, die ältesten unsichtbaren fallen aufs kleine Bild zurück
  const hiRes = new Set();
  const trim = keep => {
    for (const c of hiRes) {
      if (hiRes.size <= 6) break;
      if (keep?.has(c)) continue;
      hiRes.delete(c);
      if (!cards.includes(c) || !c.low || c.url === c.low) continue;
      const hi = c.url; c.url = c.low; c.res = c.lowRes; c.img.src = c.low;
      setTimeout(() => URL.revokeObjectURL(hi), 400);
    }
  };
  const upgradeVisible = () => {
    const x0 = -cam.x / cam.z, y0 = -cam.y / cam.z, x1 = x0 + VW / cam.z, y1 = y0 + VH / cam.z;
    const vis = cards.filter(c => c.x < x1 && c.x + c.w > x0 && c.y < y1 && c.y + c.h > y0);
    if (vis.length > 40) return;                                    // weit herausgezoomt: kleine Bilder reichen
    // Bildbreite = Bildschirm-Pixel der Karte (bis 3× Retina), große Zooms nur für wenige Karten
    const cap = vis.length <= 4 ? 3000 : vis.length <= 12 ? 2000 : 1400;
    vis.forEach(c => { if (hiRes.has(c)) { hiRes.delete(c); hiRes.add(c); } });   // zuletzt gesehen = zuletzt verdrängt
    trim(new Set(vis));
    vis.forEach(c => want(c, Math.min(cap, Math.round(c.w * cam.z * dpr)), true));
  };

  // ---------- PDFs laden ----------
  const addSource = async (S, below) => {
    if (!S.pdf) { S.pdf = await loadPdf(S.bytes); S.own = true; }
    if (dead) { if (S.own) closePdf(S.pdf); return; }
    const s = sources.push(S) - 1;
    const pages = S.pages || Array.from({ length: S.pdf.numPages }, (_, i) => ({ i, rot: 0 }));
    const fresh = [];
    for (const p of pages) {
      const page = await S.pdf.getPage(p.i + 1);
      const v = page.getViewport({ scale: 1, rotation: (page.rotate + (p.rot || 0)) % 360 });
      const k = LONG / Math.max(v.width, v.height);
      const c = makeCard(s, p.i, p.rot || 0, Math.round(v.width * k), Math.round(v.height * k));
      cards.push(c); fresh.push(c);
    }
    const y0 = below && cards.length > fresh.length ? bboxOf(cards.filter(c => !fresh.includes(c))).y1 + GAP * 2.5 : 0;
    arrange(fresh, false, y0);
    if (below) { const b = bboxOf(cards.filter(c => !fresh.includes(c))); fresh.forEach(c => { c.x += b.x0; place(c); }); }
    fresh.forEach(c => want(c, Math.round(c.w * Math.min(2, dpr) * 1.1)));
    updPins();
    return fresh;
  };

  // ---------- Schließen ----------
  let resolve; const result = new Promise(r => { resolve = r; });
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('.sheet.show')) { e.preventDefault(); close(); } };
  addEventListener('keydown', onKey);
  async function close() {
    if (dead) return;
    dead = true; removeEventListener('keydown', onKey); ro.disconnect(); clearTimeout(commitT);
    el.classList.remove('show');
    await new Promise(r => setTimeout(r, reduced ? 0 : 260));
    el.remove(); document.body.classList.remove('lt-open');
    cards.forEach(c => { if (c.url) URL.revokeObjectURL(c.url); if (c.low && c.low !== c.url) URL.revokeObjectURL(c.low); });
    sources.forEach(S => S.own && closePdf(S.pdf));
    resolve();
  }
  el.querySelector('[data-x]').onclick = () => { haptic(); close(); };
  const measure = () => { const r = view.getBoundingClientRect(); VW = r.width || 360; VH = r.height || 600; };
  measure();
  const ro = new ResizeObserver(() => { measure(); commit(); }); ro.observe(view);
  try {
    for (const S of src0) await addSource(S, false);
  } catch (e) { console.error(e); toast('Seiten konnten nicht geladen werden', true); }
  if (dead) return result;
  Object.assign(cam, fitTo(cards)); gc = { ...cam }; apply(); commit();
  el.classList.add('ready');

  // ---------- Gesten ----------
  const P = new Map();      // aktive Finger
  let g = null;             // laufende Geste
  let lastTap = 0;
  const mid = () => { const a = [...P.values()]; return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) }; };
  const local = e => { const r = view.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const startPinch = () => { const m = mid(); g = { type: 'pinch', m0: m, cam0: { ...cam } }; };
  const drop = c => {
    c.el.classList.remove('lifted');
    c.a = (Math.random() - 0.5) * 4;        // fällt mit leichtem, natürlichem Winkel
    place(c, true);
    setTimeout(() => c.el.classList.remove('glide'), 450);
  };
  view.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    tw = null;
    const p = local(e); P.set(e.pointerId, p);
    try { view.setPointerCapture(e.pointerId); } catch {}
    if (P.size === 2) {
      if (g?.type === 'card' && g.moved) drop(g.c);
      startPinch(); return;
    }
    if (P.size > 2) return;
    const cel = e.target.closest?.('.lt-card'), c = cel && byId(+cel.dataset.id);
    g = c ? { type: 'card', c, s: p, x0: c.x, y0: c.y, moved: false, t: performance.now(), vx: 0, lx: p.x, lt: performance.now() }
      : { type: 'pan', s: p, cam0: { ...cam }, moved: false, t: performance.now() };
  });
  view.addEventListener('pointermove', e => {
    if (!P.has(e.pointerId)) return;
    const p = local(e); P.set(e.pointerId, p);
    if (!g) return;
    if (g.type === 'pinch' && P.size >= 2) {
      const m = mid(), k = m.d / Math.max(1, g.m0.d);
      const z = Math.max(ZMIN, Math.min(ZMAX, g.cam0.z * k));
      const wx = (g.m0.x - g.cam0.x) / g.cam0.z, wy = (g.m0.y - g.cam0.y) / g.cam0.z;
      cam.z = z; cam.x = m.x - wx * z; cam.y = m.y - wy * z;
      schedule(); return;
    }
    const dx = p.x - g.s.x, dy = p.y - g.s.y;
    if (!g.moved && Math.hypot(dx, dy) > 6) {
      g.moved = true;
      if (g.type === 'card') {
        haptic();
        g.c.el.style.zIndex = ++zTop; g.c.el.classList.add('lifted'); g.c.el.classList.remove('glide');
        g.a0 = g.c.a;
      }
    }
    if (!g.moved) return;
    if (g.type === 'pan') { cam.x = g.cam0.x + dx; cam.y = g.cam0.y + dy; schedule(); }
    else if (g.type === 'card') {
      const now = performance.now(), dt = Math.max(1, now - g.lt);
      g.vx = g.vx * 0.7 + ((p.x - g.lx) / dt) * 0.3; g.lx = p.x; g.lt = now;
      const c = g.c;
      c.x = g.x0 + dx / cam.z; c.y = g.y0 + dy / cam.z;
      c.a = g.a0 * 0.6 + Math.max(-7, Math.min(7, g.vx * 9));    // Karte kippt leicht in Zugrichtung
      if (!c._raf) c._raf = requestAnimationFrame(() => { c._raf = 0; place(c); });
    }
  });
  const up = e => {
    if (!P.has(e.pointerId)) return;
    P.delete(e.pointerId);
    if (!g) return;
    if (g.type === 'pinch') {
      if (P.size === 1) { const [p] = P.values(); g = { type: 'pan', s: p, cam0: { ...cam }, moved: true, t: 0 }; }
      else if (!P.size) { g = null; commit(); }
      return;
    }
    if (P.size) return;
    const d = g; g = null;
    if (d.type === 'card') {
      if (d.moved) { drop(d.c); return; }
      if (e.type === 'pointercancel') return;
      // Antippen: Nummer setzen oder wieder entfernen
      const k = pins.indexOf(d.c.id);
      if (k >= 0) pins.splice(k, 1); else pins.push(d.c.id);
      haptic(); updPins();
      d.c.el.classList.remove('bump'); void d.c.el.offsetWidth; d.c.el.classList.add('bump');
      return;
    }
    if (d.type === 'pan') {
      if (d.moved) return commit();
      const now = performance.now();
      if (now - lastTap < 320) { lastTap = 0; haptic(); flyTo(fitTo(cards)); }      // Doppeltipp: alles zeigen
      else lastTap = now;
    }
  };
  view.addEventListener('pointerup', up); view.addEventListener('pointercancel', up);
  view.addEventListener('wheel', e => {
    e.preventDefault(); tw = null;
    const p = local(e);
    if (e.ctrlKey || e.metaKey) zoomAt(cam.z * Math.exp(-e.deltaY * 0.01), p.x, p.y);
    else { cam.x -= e.deltaX; cam.y -= e.deltaY; }
    schedule(); commit();
  }, { passive: false });
  // Safari-Trackpad-Gesten am Mac nicht als Seitenzoom
  view.addEventListener('gesturestart', e => e.preventDefault());

  // ---------- Zoom-Regler ----------
  const zFromSlider = v => ZMIN * Math.pow(ZMAX / ZMIN, v / 1000);
  zIn.addEventListener('input', () => { tw = null; zoomAt(zFromSlider(+zIn.value), VW / 2, VH / 2); schedule(); commit(); });
  el.querySelector('[data-zo]').onclick = () => { haptic(); const t = { ...cam }; const z = Math.max(ZMIN, cam.z / 1.5); flyTo({ z, x: VW / 2 - (VW / 2 - t.x) / t.z * z, y: VH / 2 - (VH / 2 - t.y) / t.z * z }, 320); };
  el.querySelector('[data-zi]').onclick = () => { haptic(); const t = { ...cam }; const z = Math.min(ZMAX, cam.z * 1.5); flyTo({ z, x: VW / 2 - (VW / 2 - t.x) / t.z * z, y: VH / 2 - (VH / 2 - t.y) / t.z * z }, 320); };

  // ---------- Aktionen ----------
  const readingOrder = () => {
    // Zeilen von oben nach unten, darin von links nach rechts
    const list = [...cards].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
    const rows = [];
    for (const c of list) {
      const cy = c.y + c.h / 2, r = rows.find(r => Math.abs(r.cy - cy) < r.h * 0.5);
      if (r) r.items.push(c); else rows.push({ cy, h: c.h, items: [c] });
    }
    return rows.flatMap(r => r.items.sort((a, b) => a.x - b.x));
  };
  const act = {
    arrange() {
      const list = [...cards].sort((a, b) => a.s - b.s || a.i - b.i || a.id - b.id);
      arrange(list, 'tidy');
      flyTo(fitTo(list), 700);
    },
    compare() {
      const two = pins.slice(0, 2).map(byId).filter(Boolean);
      if (two.length < 2) return toast('Tippe zuerst zwei Seiten an (Nummer 1 und 2)');
      const [a, b] = two;
      b.x = a.x + a.w + 16; b.y = a.y + (a.h - b.h) / 2; a.a = 0; b.a = 0;
      // Platz schaffen: Karten, die im Weg liegen, rücken nach unten
      const box = { x0: a.x - 10, x1: b.x + b.w + 10, y0: Math.min(a.y, b.y) - 10, y1: Math.max(a.y + a.h, b.y + b.h) + 10 };
      cards.forEach(c => {
        if (c === a || c === b) return;
        if (c.x < box.x1 && c.x + c.w > box.x0 && c.y < box.y1 && c.y + c.h > box.y0) { c.y = box.y1 + GAP; place(c, true); }
      });
      a.el.style.zIndex = ++zTop; b.el.style.zIndex = ++zTop;
      place(a, true); place(b, true);
      setTimeout(() => [a, b].forEach(c => c.el.classList.remove('glide')), 700);
      flyTo(fitTo([a, b], 10, ZMAX), 750);
    },
    clear() { if (!pins.length) return toast('Keine Nummern gesetzt'); pins = []; updPins(); },
    async collect() {
      const L = window.PDFLib; if (!L) return toast('PDF-Bibliothek fehlt', true);
      const list = pins.length ? pins.map(byId).filter(Boolean) : readingOrder();
      if (!list.length) return;
      busy(true, 'PDF wird zusammengestellt …');
      try {
        const out = await L.PDFDocument.create();
        for (const c of list) {
          const S = sources[c.s];
          S.lib ||= await L.PDFDocument.load(S.bytes, { ignoreEncryption: true });
          const [pg] = await out.copyPages(S.lib, [c.i]);
          if (c.rot) pg.setRotation(L.degrees(((pg.getRotation().angle || 0) + c.rot) % 360));
          out.addPage(pg);
        }
        const bytes = await out.save();
        const d = new Date(), name = `Leuchttisch ${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}.pdf`;
        const id = await ctx.saveNewDoc(bytes, name);
        busy(false);
        toast(`${list.length} ${list.length === 1 ? 'Seite' : 'Seiten'} als neues PDF gespeichert`);
        await close();
        ctx.openDoc?.(id);
      } catch (e) { console.error(e); busy(false); toast('PDF konnte nicht erstellt werden', true); }
    },
  };
  el.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { haptic(); act[b.dataset.a](); });
  el.querySelector('[data-add]')?.addEventListener('click', async () => {
    haptic();
    const d = await ctx.pickDoc?.(); if (!d || dead) return;
    busy(true, 'PDF wird hinzugefügt …');
    try {
      const fresh = await addSource({ name: d.name, bytes: await ctx.docBytes(d) }, true);
      busy(false);
      if (fresh?.length) { toast(`${fresh.length} ${fresh.length === 1 ? 'Seite' : 'Seiten'} aus „${d.name.replace(/\.pdf$/i, '')}“`); flyTo(fitTo(cards)); }
    } catch (e) { console.error(e); busy(false); toast('PDF konnte nicht hinzugefügt werden', true); }
  });

  return result;
}
