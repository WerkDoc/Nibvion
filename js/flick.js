// ================= Schnips-Sortieren (Flick-to-Folder) =================
// Dokumentkarten mit Wurf- und Feder-Physik in Ordner oder Farb-Tags schnipsen.
//  • Am unteren Rand dockt ein halbrunder Fächer an: außen die Ordner, innen die Farb-Tags.
//  • Ziehen: Karte folgt dem Finger, kippt mit der Geschwindigkeit. Loslassen über einem Fach
//    oder Schnipsen in seine Richtung (Geschwindigkeit + Winkel) → die Karte fliegt mit ihrem
//    Schwung los und wird von einer Feder ins Fach gezogen (requestAnimationFrame, nur transform).
//  • Treffer: Fach leuchtet korallfarben auf, haptic(), Dokument wird in IndexedDB verschoben
//    bzw. getaggt, kurze „Rückgängig“-Einblendung.
//  • prefers-reduced-motion: kein Flug – die Karte blendet direkt ins Fach.
// Touch-Events statt Pointer-Events, weil Safari Pointer in Scroll-Bereichen abbricht.
//
// flickSort({ docs, folders, tags, exclude, onDone })      – Vollbild-Modus mit Kartenstapel
// flickDrag(row, doc, startTouch, opts)                    – aus der Dateiliste (Gedrückthalten & Ziehen)

import { db } from './db.js';
import { icon } from './icons.js';
import { haptic, esc, fmtDate, reducedMotion } from './ui.js';
import { moveToTrash, restoreFromTrash } from './trash.js';

// ---------------------------------------------------------------------------------
// Physik
// ---------------------------------------------------------------------------------
const FLY = { k: 150, c: 21 };       // weich ins Fach gezogen
const BACK = { k: 300, c: 27 };      // Kartenstapel (Vollbild)
const GLIDE = { k: 170, c: 24 };     // Loslassen ohne Ziel: ruhig zurückgleiten
// Folgen beim Ziehen (Feder je Achse, wie beim Magnet-Ordner): k = Steifigkeit, z = Dämpfungsgrad
const FOLLOW = { k: 300, z: 0.8 }, TURN = { k: 170, z: 0.62 }, SIZE = { k: 260, z: 0.6 };
const fstep = (p, v, to, { k, z }, dt) => { const c = 2 * Math.sqrt(k) * z; v += (k * (to - p) - c * v) * dt; return [p + v * dt, v]; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Geschwindigkeit aus den letzten ~90 ms (px/s) */
function tracker() {
  const pts = [];
  return {
    add(x, y) { const t = performance.now(); pts.push({ x, y, t }); while (pts.length > 2 && t - pts[0].t > 90) pts.shift(); },
    v() {
      if (pts.length < 2) return { x: 0, y: 0 };
      const a = pts[0], b = pts[pts.length - 1], dt = Math.max(16, b.t - a.t) / 1000;
      if (performance.now() - b.t > 80) return { x: 0, y: 0 };            // Finger stand zuletzt still
      return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt };
    },
  };
}

/** Bewegliche Karte (position: fixed, nur transform) */
function body(el, x, y) {
  const S = { x, y, vx: 0, vy: 0, rot: 0, s: 1, o: 1, raf: 0, dead: false };
  S.paint = () => { el.style.transform = `translate3d(${(S.x).toFixed(1)}px,${(S.y).toFixed(1)}px,0) translate(-50%,-50%) rotate(${S.rot.toFixed(2)}deg) scale(${S.s.toFixed(3)})`; el.style.opacity = S.o; };
  // Feder zu (tx, ty); onStep(dist0-Anteil) für Skalierung; fertig, wenn ruhig
  // eps: ab diesem Restabstand gilt die Karte als angekommen (beim Ausblenden früher → kein Nachzittern)
  S.springTo = (tx, ty, P, { endScale = 1, fade = false, eps = 1.5, onStep } = {}) => new Promise(res => {
    cancelAnimationFrame(S.raf);
    const d0 = Math.max(1, Math.hypot(tx - S.x, ty - S.y)), s0 = S.s;
    let last = performance.now();
    const step = now => {
      if (S.dead) return res();
      const dt = Math.min(0.032, (now - last) / 1000); last = now;
      // halbimplizites Euler – stabil auch bei Bildaussetzern
      S.vx += (P.k * (tx - S.x) - P.c * S.vx) * dt; S.vy += (P.k * (ty - S.y) - P.c * S.vy) * dt;
      S.x += S.vx * dt; S.y += S.vy * dt;
      const d = Math.hypot(tx - S.x, ty - S.y), f = Math.min(1, d / d0);
      S.s = endScale + (s0 - endScale) * f;
      S.rot += (Math.max(-24, Math.min(24, S.vx * 0.006)) - S.rot) * Math.min(1, dt * 10);   // kippt mit dem Flug
      if (fade) S.o = Math.min(1, f / (fade === true ? 0.6 : fade));
      S.paint();
      onStep?.(f);
      if (fade && d < eps) return res();
      if (d < eps && Math.hypot(S.vx, S.vy) < 40) { S.x = tx; S.y = ty; S.paint(); return res(); }
      S.raf = requestAnimationFrame(step);
    };
    S.raf = requestAnimationFrame(step);
  });
  // Wegwerfen: freier Flug mit Schwung + etwas Schwerkraft, bis außerhalb des Bildschirms
  S.throwOut = (vx, vy) => new Promise(res => {
    cancelAnimationFrame(S.raf); S.vx = vx; S.vy = vy;
    let last = performance.now();
    const step = now => {
      if (S.dead) return res();
      const dt = Math.min(0.032, (now - last) / 1000); last = now;
      S.vy += 1400 * dt; S.x += S.vx * dt; S.y += S.vy * dt; S.rot += S.vx * 0.02 * dt;
      S.paint();
      if (S.y < -260 || S.y > innerHeight + 260 || S.x < -260 || S.x > innerWidth + 260) return res();
      S.raf = requestAnimationFrame(step);
    };
    S.raf = requestAnimationFrame(step);
  });
  S.stop = () => { S.dead = true; cancelAnimationFrame(S.raf); };
  S.paint();
  return S;
}

// ---------------------------------------------------------------------------------
// Ziel-Fächer (Dock)
// ---------------------------------------------------------------------------------
function buildDock(host, { folders, tags, trash = false }) {
  const el = document.createElement('div');
  el.className = 'fk-dock';
  el.innerHTML = `<div class="fk-fan"></div>
    ${folders.map(f => `<button class="fk-t fk-f" data-k="f:${f.id}" style="${f.c ? `--fc:${f.c}` : ''}"><span class="fk-ic">${icon(f.icon || 'folder')}${f.locked ? `<i class="fk-lk">${icon('lock')}</i>` : ''}</span><small>${esc(f.name)}</small></button>`).join('')}
    ${tags.map(t => `<button class="fk-t fk-tag" data-k="t:${t.id}" style="--tc:${t.c}" aria-label="Farb-Tag ${esc(t.label)}"><i></i></button>`).join('')}
    ${trash ? `<button class="fk-t fk-del" data-k="x:trash" aria-label="Löschen"><b><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg></b></button>` : ''}`;
  host.appendChild(el);
  const items = [...el.querySelectorAll('.fk-t')].map(n => {
    const [kind, id] = n.dataset.k.split(':');
    return { n, kind, id, ref: kind === 'f' ? folders.find(f => f.id === id) : kind === 't' ? tags.find(t => t.id === id) : { label: 'Löschen' }, x: 0, y: 0, r: 30 };
  });
  // Halbkreis: Mittelpunkt knapp unter dem unteren Rand; außen Ordner, innen Tags
  const layout = () => {
    const W = innerWidth, H = innerHeight;
    const R1 = Math.min(W * 0.47, 230), R2 = R1 * 0.56, cx = W / 2, cy = H + 6;
    el.style.setProperty('--R', R1 + 'px');
    const place = (list, R, a0, a1) => list.forEach((it, i) => {
      const a = list.length === 1 ? (a0 + a1) / 2 : a0 + (a1 - a0) * (i / (list.length - 1));
      it.x = cx + Math.cos(a) * R; it.y = cy - Math.sin(a) * R;
      it.n.style.transform = `translate3d(${it.x.toFixed(1)}px,${it.y.toFixed(1)}px,0) translate(-50%,-50%)`;
      it.n.style.setProperty('--d', `${Math.round(i * 22)}ms`);
    });
    const fs = items.filter(i => i.kind === 'f'), ts = items.filter(i => i.kind === 't');
    // Ordner gleichmäßig von 168° bis 12°; bei vielen Ordnern kleinere Kacheln
    const spread = Math.PI * (fs.length > 6 ? 0.9 : 0.78);
    place(fs, R1 - 34, Math.PI / 2 + spread / 2, Math.PI / 2 - spread / 2);
    place(ts, R2 - 26, Math.PI * 0.84, Math.PI * 0.16);
    const tile = fs.length > 8 ? 44 : 52;
    el.style.setProperty('--tile', tile + 'px');
    fs.forEach(i => i.r = tile * 0.72); ts.forEach(i => i.r = 24);
    // Rotes „×“ in der Nabe des Fächers (unter dem Farb-Ring)
    const xs = items.filter(i => i.kind === 'x');
    xs.forEach(it => {
      it.x = cx; it.y = cy - Math.max(36, R2 * 0.36); it.r = 26;
      it.n.style.transform = `translate3d(${it.x.toFixed(1)}px,${it.y.toFixed(1)}px,0) translate(-50%,-50%)`;
      it.n.style.setProperty('--d', `${ts.length * 22 + 60}ms`);
    });
  };
  layout();
  addEventListener('resize', layout);
  requestAnimationFrame(() => el.classList.add('show'));
  let hot = null;
  return {
    el, items,
    /** Fach unter dem Punkt (großzügiger Fangradius) */
    at(x, y) {
      let best = null, bd = Infinity;
      for (const it of items) { const d = Math.hypot(it.x - x, it.y - y); if (d < it.r + 22 && d < bd) { bd = d; best = it; } }
      return best;
    },
    /** Sog-Feld: nächstes Fach + Stärke 0…1 (weich ansteigend ab ~70 px Abstand, voll im Fach) */
    field(x, y) {
      let best = null, bd = Infinity;
      for (const it of items) { const d = Math.hypot(it.x - x, it.y - y); if (d < it.r + 70 && d < bd) { bd = d; best = it; } }
      if (!best) return null;
      const a = best.r + 70, b = best.r * 0.5, u = clamp((a - bd) / (a - b), 0, 1);
      return { it: best, k: u * u * (3 - 2 * u) };
    },
    /** Fach in Wurfrichtung: kleinster Winkel zwischen Geschwindigkeit und Richtung zum Fach */
    aim(x, y, v) {
      const sp = Math.hypot(v.x, v.y); if (sp < 520 || v.y < 120) return null;
      let best = null, ba = Infinity;
      for (const it of items) {
        if (it.kind === 'x') continue;                 // Löschen nur durch gezieltes Ablegen, nie durch Schnipsen
        const dx = it.x - x, dy = it.y - y, d = Math.hypot(dx, dy) || 1;
        const cos = (dx * v.x + dy * v.y) / (d * sp), ang = Math.acos(Math.max(-1, Math.min(1, cos)));
        // nahe Fächer dürfen etwas schräger getroffen werden
        const tol = 0.42 + Math.min(0.25, 60 / d);
        if (ang < tol && ang < ba) { ba = ang; best = it; }
      }
      return best;
    },
    hover(it) {
      if (it === hot) return;
      hot?.n.classList.remove('hot'); hot = it; it?.n.classList.add('hot');
      el.parentNode?.querySelector('.fk-card.drag')?.classList.toggle('del', it?.kind === 'x');
      if (it?.kind === 'x') { try { navigator.vibrate && navigator.vibrate(12); } catch {} }
      else if (it) haptic();
    },
    hit(it) {
      it.n.classList.remove('hit'); void it.n.offsetWidth; it.n.classList.add('hit');
      setTimeout(() => it.n.classList.remove('hit'), 900);
    },
    close() { removeEventListener('resize', layout); el.classList.remove('show'); setTimeout(() => el.remove(), reducedMotion() ? 0 : 360); },
  };
}

// ---------------------------------------------------------------------------------
// Ablegen + Rückgängig
// ---------------------------------------------------------------------------------
async function commit(doc, target) {
  if (target.kind === 'x') {                       // Papierkorb (30 Tage wiederherstellbar)
    await moveToTrash(doc.id);
    return async () => { await restoreFromTrash(doc.id); };
  }
  const before = { folder: doc.folder, idCat: doc.idCat, tags: doc.tags ? [...doc.tags] : undefined };
  if (target.kind === 'f') { if (target.id) doc.folder = target.id; else delete doc.folder; delete doc.idCat; }
  else {
    const set = new Set(doc.tags || []); set.add(target.id);
    doc.tags = TAG_ORDER().filter(t => set.has(t));
  }
  await db.put('docs', doc);
  return async () => {
    for (const k of ['folder', 'idCat', 'tags']) { if (before[k] === undefined) delete doc[k]; else doc[k] = before[k]; }
    await db.put('docs', doc);
  };
}
let TAG_ORDER = () => [];

let undoEl = null, undoTimer = 0;
function undoToast(text, undo, after) {
  clearTimeout(undoTimer);
  undoEl?.remove();
  const el = undoEl = document.createElement('div');
  el.className = 'fk-undo';
  el.innerHTML = `<span class="fk-u-ic">${icon('check')}</span><span class="fk-u-t">${esc(text)}</span><button data-u>Rückgängig</button>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const hide = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 400); if (undoEl === el) undoEl = null; };
  el.querySelector('[data-u]').onclick = async () => { clearTimeout(undoTimer); haptic(); hide(); await undo(); after?.(); };
  undoTimer = setTimeout(hide, 4200);
}
export { undoToast };
/** Dokument in Ordner verschieben (id '' = ohne Ordner); gibt die Rückgängig-Funktion zurück */
export const commitMove = (doc, id) => commit(doc, { kind: 'f', id });
const label = t => t.kind === 'x' ? 'Dokument gelöscht' : t.kind === 'f' ? (t.id ? `In „${t.ref.name}“ verschoben` : 'Aus dem Ordner genommen') : `Farb-Tag ${t.ref.label}`;

function cardHtml(d) {
  return `<div class="fk-in"><div class="fk-th" style="background-image:url('${d.thumb || ''}')"></div>
    <div class="fk-nm">${esc(d.name.replace(/\.pdf$/i, ''))}</div>
    <div class="fk-mt">${fmtDate(d.updated)} · ${d.pages || 1} S.</div></div>`;
}

/** Karte loslassen: Fach treffen, in Wurfrichtung fliegen oder zurückfedern */
async function release(S, card, dock, v, home, finger, beforeFly, { onMiss } = {}) {
  const reduced = reducedMotion();
  // Finger über einem Fach – oder die Karte hängt schon halb im Sog eines Fachs – sonst Wurfrichtung
  let t = (finger && dock.at(finger.x, finger.y)) || finger?.suck || dock.aim(S.x, S.y, v);
  dock.hover(null);
  if (!t) {
    if (reduced) { S.x = home.x; S.y = home.y; S.rot = 0; S.s = home.s ?? 1; S.o = 1; S.paint(); return null; }
    if (!home.fade) S.o = 1;
    S.vx = v.x * 0.5; S.vy = v.y * 0.5;
    // home.fade: Karte blendet beim Zurückgleiten aus (Liste) – sie „landet“ in der Zeile statt dort zu warten
    await S.springTo(home.x, home.y, home.fade ? GLIDE : BACK, { endScale: home.s ?? 1, fade: home.fade ? 0.45 : false, eps: home.fade ? 5 : 1.5, onStep: onMiss });
    S.rot = 0; S.paint();
    return null;
  }
  card.classList.add('fly');
  beforeFly?.(t);
  if (reduced) {
    S.x = t.x; S.y = t.y; S.s = 0.3; S.rot = 0; S.paint();
    card.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' });
  } else {
    // Schwung mitnehmen (gedeckelt), dann zieht die Feder die Karte ins Fach
    const sp = Math.hypot(v.x, v.y), cap = 2600 / Math.max(2600, sp);
    S.vx = v.x * cap * 0.7; S.vy = v.y * cap * 0.7;
    await S.springTo(t.x, t.y, FLY, { endScale: 0.16, fade: 0.55, eps: 7 });
  }
  haptic(); dock.hit(t);
  return t;
}

// ---------------------------------------------------------------------------------
// Ziehen (gemeinsam für Stapel und Liste)
// ---------------------------------------------------------------------------------
function dragLoop(S, card, dock, touch0, { onEnd, lift = 1.04 }) {
  const tr = tracker();
  const reduced = reducedMotion();
  // Abstand Finger ↔ Kartenmitte gleitet gegen 0: die Karte rutscht weich unter den Finger.
  // Position, Neigung und Größe hängen an Federn → die Karte zieht weich nach, nichts springt.
  let ox = S.x - touch0.clientX, oy = S.y - touch0.clientY, fx = touch0.clientX, fy = touch0.clientY;
  let raf = 0, last = 0, ended = false, vr = 0, vs = 0;
  // Sog: P (0…1) wächst langsam, solange der Finger auf/nahe einem Fach ist – die Karte driftet hinein und
  // schrumpft; weg vom Fach wird sie ebenso weich wieder herausgezogen. sk = Fach, das gerade saugt.
  let P = 0, sk = null;
  const SUCK_IN = 1.1, SUCK_OUT = 2.4, SUCK_MAX = 0.78, SUCK_S = 0.32;
  const t0 = performance.now();
  S.vx = 0; S.vy = 0;
  tr.add(fx, fy);
  const tick = now => {
    raf = 0; if (ended) return;
    const dt = clamp((now - (last || now - 16)) / 1000, 0.001, 0.034); last = now;
    const k = Math.pow(0.87, dt * 60); ox *= k; oy *= k;
    dock.hover(dock.at(fx, fy));                   // Leuchten folgt direkt dem Finger
    if (reduced) { S.x = fx + ox; S.y = fy + oy; S.rot = 0; S.s = lift; S.paint(); return; }
    const fd = dock.field(fx, fy);
    // anderes Fach in Reichweite: erst aus dem alten heraus, dann ins neue hinein
    let want = 0;
    if (fd && (fd.it === sk || !sk || P < 0.04)) { sk = fd.it; want = fd.k; }
    P += (want - P) * (1 - Math.exp(-(want > P ? SUCK_IN : SUCK_OUT) * dt));
    if (P < 0.002 && !want) { P = 0; sk = null; }
    const e = P * SUCK_MAX;
    let gx = fx + ox, gy = fy + oy;
    if (sk) { gx += (sk.x - gx) * e; gy += (sk.y - gy) * e; }
    const lean = sk ? clamp((sk.x - S.x) * 0.04, -8, 8) * P : 0;
    [S.x, S.vx] = fstep(S.x, S.vx, gx, FOLLOW, dt);
    [S.y, S.vy] = fstep(S.y, S.vy, gy, FOLLOW, dt);
    [S.rot, vr] = fstep(S.rot, vr, clamp(S.vx * 0.012, -14, 14) * (1 - P * 0.6) + lean, TURN, dt);   // kippt wie ein Blatt in der Hand
    const base = now - t0 < 260 ? lift * 1.05 : lift;
    [S.s, vs] = fstep(S.s, vs, base + (SUCK_S - base) * P, SIZE, dt);
    S.o = 1 - 0.12 * P;
    S.paint();
    raf = requestAnimationFrame(tick);
  };
  const run = () => { if (!raf && !ended) raf = requestAnimationFrame(tick); };
  const move = (x, y) => { fx = x; fy = y; tr.add(x, y); run(); };
  const id = touch0.identifier;
  const tm = e => { const t = [...e.changedTouches].find(t => t.identifier === id); if (!t) return; e.preventDefault(); move(t.clientX, t.clientY); };
  const te = e => { const t = [...e.changedTouches].find(t => t.identifier === id); if (!t) return; done(); };
  const pm = e => { if (e.pointerType !== 'mouse') return; move(e.clientX, e.clientY); };
  const pu = e => { if (e.pointerType !== 'mouse') return; done(); };
  const vis = () => { if (document.hidden) done(); };
  addEventListener('touchmove', tm, { passive: false });
  addEventListener('touchend', te); addEventListener('touchcancel', te);
  document.addEventListener('visibilitychange', vis);
  if (id === 'mouse') { addEventListener('pointermove', pm); addEventListener('pointerup', pu); }
  function done() {
    if (ended) return; ended = true;
    removeEventListener('touchmove', tm); removeEventListener('touchend', te); removeEventListener('touchcancel', te);
    removeEventListener('pointermove', pm); removeEventListener('pointerup', pu);
    document.removeEventListener('visibilitychange', vis);
    cancelAnimationFrame(raf); raf = 0; card.classList.remove('drag');
    onEnd(tr.v(), { x: fx, y: fy, suck: P > 0.4 ? sk : null });
  }
  card.classList.add('drag');
  run();
}
// Pointer-Maus als „Touch“ verpacken (Desktop)
const asTouch = e => e.changedTouches ? e.changedTouches[0] : { identifier: 'mouse', clientX: e.clientX, clientY: e.clientY };

// ---------------------------------------------------------------------------------
// 1) Vollbild: Schnips-Sortieren mit Kartenstapel
// ---------------------------------------------------------------------------------
export function flickSort({ docs, folders, tags, tagOrder, title = 'Schnips-Sortieren', onDone }) {
  TAG_ORDER = tagOrder || (() => tags.map(t => t.id));
  return new Promise(resolve => {
    const reduced = reducedMotion();
    const queue = [...docs];
    let sorted = 0;
    const el = document.createElement('div');
    el.className = 'fk';
    el.innerHTML = `<div class="fk-top">
        <button class="fk-x" data-x aria-label="Fertig">${icon('x')}</button>
        <div class="fk-title"><b>${esc(title)}</b><span data-n></span></div>
        <button class="fk-skip" data-skip>Überspringen</button>
      </div>
      <div class="fk-hint" data-hint>Karte zu einem Ordner oder Farb-Tag schnipsen · nach oben = später</div>
      <div class="fk-stack" data-stack></div>`;
    document.body.appendChild(el);
    document.body.classList.add('fk-open');
    requestAnimationFrame(() => el.classList.add('show'));
    const dock = buildDock(el, { folders, tags });
    const stack = el.querySelector('[data-stack]');
    const home = () => { const r = stack.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, s: 1 }; };

    let cards = [];       // [{ d, el, S }]
    const info = () => {
      el.querySelector('[data-n]').textContent = queue.length ? `${queue.length} ${queue.length === 1 ? 'Datei' : 'Dateien'} übrig${sorted ? ` · ${sorted} einsortiert` : ''}` : `${sorted} einsortiert`;
      el.querySelector('[data-skip]').disabled = queue.length < 2;
    };
    // Die obersten 3 Karten als Stapel (hintere kleiner und tiefer)
    const renderStack = () => {
      const h = home();
      const want = queue.slice(0, 3);
      cards = cards.filter(c => { if (want.includes(c.d)) return true; c.S.stop(); c.el.remove(); return false; });
      want.forEach((d, i) => {
        let c = cards.find(x => x.d === d);
        if (!c) {
          const n = document.createElement('div'); n.className = 'fk-card'; n.innerHTML = cardHtml(d);
          el.insertBefore(n, dock.el);
          c = { d, el: n, S: body(n, h.x, h.y + 40) }; c.S.s = 0.86; c.S.o = 0; c.S.paint();
          cards.push(c);
        }
        c.el.style.zIndex = 10 - i;
        c.el.classList.toggle('top', i === 0);
        const ty = h.y + i * 14, ts = 1 - i * 0.06;
        c.S.o = 1;
        if (reduced) { c.S.x = h.x; c.S.y = ty; c.S.s = ts; c.S.paint(); }
        else c.S.springTo(h.x, ty, BACK, { endScale: ts });
      });
      info();
      if (!queue.length) {
        el.querySelector('[data-hint]').textContent = 'Alles einsortiert 🎉';
        el.classList.add('empty');
      }
    };

    let busy = false;
    const onStart = e => {
      if (busy) return;
      const top = cards.find(c => c.d === queue[0]); if (!top || !e.target.closest('.fk-card.top')) return;
      if (e.pointerType && e.pointerType !== 'mouse') return;
      e.preventDefault();
      const t0 = asTouch(e);
      busy = true; top.S.stop(); top.S.dead = false;
      const h = home();
      dragLoop(top.S, top.el, dock, t0, {
        onEnd: async (v, f) => {
          // Nach oben geschnipst → ans Ende des Stapels (später entscheiden)
          if (v.y < -650 && Math.abs(v.y) > Math.abs(v.x) && top.S.y < h.y && queue.length > 1) {
            if (!reduced) await top.S.throwOut(v.x, Math.min(v.y, -1400));
            queue.push(queue.shift()); top.S.stop(); top.el.remove(); cards = cards.filter(c => c !== top);
            busy = false; renderStack(); return;
          }
          // Treffer: nächste Karte rückt schon nach, während die geworfene noch fliegt
          let d = null;
          const t = await release(top.S, top.el, dock, v, h, f, () => { d = queue.shift(); top.el.style.zIndex = 30; cards = cards.filter(c => c !== top); busy = false; renderStack(); });
          if (t) {
            top.S.stop(); top.el.remove();
            const undo = await commit(d, t);
            sorted++; info();
            undoToast(label(t), async () => { await undo(); sorted = Math.max(0, sorted - 1); queue.unshift(d); el.classList.remove('empty'); el.querySelector('[data-hint]').textContent = 'Wieder da – nochmal schnipsen'; renderStack(); });
          }
          busy = false;
        },
      });
    };
    el.addEventListener('touchstart', e => { if (!busy && e.target.closest('.fk-card.top')) onStart(e); }, { passive: false });
    el.addEventListener('pointerdown', onStart);

    el.querySelector('[data-skip]').onclick = () => {
      if (busy || queue.length < 2) return;
      haptic(); queue.push(queue.shift()); renderStack();
    };
    const close = () => {
      haptic();
      removeEventListener('keydown', onKey);
      cards.forEach(c => c.S.stop());
      dock.close(); el.classList.remove('show');
      setTimeout(() => { el.remove(); document.body.classList.remove('fk-open'); }, reduced ? 0 : 320);
      onDone?.(); resolve(sorted);
    };
    const onKey = e => { if (e.key === 'Escape') close(); };
    addEventListener('keydown', onKey);
    el.querySelector('[data-x]').onclick = close;
    requestAnimationFrame(renderStack);
  });
}

// ---------------------------------------------------------------------------------
// 2) Aus der Liste: Gedrückthalten & Ziehen einer Dokumentkarte
// ---------------------------------------------------------------------------------
/** Hebt die Zeile als Karte ab und startet sofort das Ziehen. Löst mit dem Ziel (oder null) auf. */
export function flickDrag(row, doc, touch, { folders, tags, tagOrder, onDone }) {
  TAG_ORDER = tagOrder || (() => tags.map(t => t.id));
  return new Promise(resolve => {
    const reduced = reducedMotion();
    const veil = document.createElement('div'); veil.className = 'fk-veil';
    document.body.appendChild(veil); document.body.classList.add('fk-open');
    const dock = buildDock(veil, { folders, tags, trash: true });
    requestAnimationFrame(() => veil.classList.add('show'));
    const th = row.querySelector('.doc-thumb')?.getBoundingClientRect() || row.getBoundingClientRect();
    const card = document.createElement('div'); card.className = 'fk-card mini'; card.innerHTML = cardHtml(doc);
    veil.appendChild(card);
    // Karte startet genau über dem Vorschaubild der Zeile und wächst per Feder auf Kartengröße
    const S = body(card, th.left + th.width / 2, th.top + th.height / 2);
    S.s = reduced ? 1 : 0.42; S.paint();
    row.classList.add('fk-lifted');
    const homeP = { x: S.x, y: S.y, s: 0.42, fade: true };
    let closed = false;
    const closeVeil = () => {
      if (closed) return; closed = true;
      dock.close(); veil.classList.remove('show');
    };
    dragLoop(S, card, dock, touch, {
      lift: 1,
      onEnd: async (v, f) => {
        const before = doc.folder || '';
        // Ohne Ziel: Schleier & Fächer blenden sofort aus, während die Karte zurückgleitet;
        // die Zeile wird auf halbem Weg wieder sichtbar → fließender Übergang ohne Halt
        const t = await release(S, card, dock, v, homeP, f, null, {
          onMiss: p => { closeVeil(); if (p < 0.6) row.classList.remove('fk-lifted'); },
        });
        let undo = null;
        if (t) undo = await commit(doc, t);
        S.stop();
        if (t) {
          // Treffer: Fach leuchtet kurz, dann schließt der Fächer; die Zeile klappt weich zu, wenn sie die Liste verlässt
          card.style.opacity = 0;
          const leaves = t.kind === 'x' || (t.kind === 'f' && (doc.folder || '') !== before);
          if (leaves && !reduced) { const mg = await import('./magnet.js'); mg.collapseRow(row, false); }
          else row.classList.remove('fk-lifted');
          setTimeout(closeVeil, reduced ? 0 : 240);
        } else { closeVeil(); row.classList.remove('fk-lifted'); }
        setTimeout(() => { veil.remove(); document.body.classList.remove('fk-open'); }, reduced ? 0 : 520);
        if (t) {
          const calm = async () => {
            const list = document.getElementById('files-list');
            list?.classList.add('mg-calm');
            try { await onDone?.(); } finally { setTimeout(() => list?.classList.remove('mg-calm'), 60); }
          };
          setTimeout(async () => { await calm(); undoToast(label(t), undo, calm); }, reduced ? 0 : 720);
        }
        resolve(t);
      },
    });
  });
}
