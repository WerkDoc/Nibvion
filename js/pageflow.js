// ================= Cover-Flow für „Seiten verwalten“ =================
// Mittlere Seite groß im Fokus, Nachbarn kippen per CSS-3D weg (nur transform/opacity → GPU).
// Wischen blättert (mit Schwung, rastet ein), Mittelseite nach oben schnippen = löschen,
// Tipp auf Nachbarseite springt dorthin. Darunter: Aktionen + Leiste mit Mini-Seiten.
//
// createPageFlow(host, {
//   list: () => order,                 // [{ i, rot, key }]
//   thumb: p => url,                   // kleines Vorschaubild (sofort da)
//   hi: p => Promise<url>,             // größeres Bild (wird für die Seiten in der Nähe nachgeladen)
//   size: p => ({ w, h }),             // Seitengröße ohne zusätzliche Drehung
//   onMove(k, dir), onRotate(k), onCopy(k), onDelete(k) → Promise<boolean>
// }) → { refresh(k), destroy(), get cur() }

import { icon } from './icons.js';
import { haptic } from './ui.js';
import { reducedMotion } from './fx.js';

const VIS = 4;   // so viele Seiten links/rechts werden gezeichnet

export function createPageFlow(host, o) {
  host.innerHTML = `
    <div class="pgf no-swipe" tabindex="0" aria-label="Seiten">
      <div class="pgf-stage"></div>
    </div>
    <div class="pgf-cap"><b data-cap></b><span data-sub></span></div>
    <div class="pgf-acts">
      <button data-a="l">${icon('chevronLeft')}<span>Nach vorn</span></button>
      <button data-a="r">${icon('rotate')}<span>Drehen</span></button>
      <button data-a="c">${icon('copy')}<span>Kopieren</span></button>
      <button data-a="d" class="del">${icon('trash')}<span>Löschen</span></button>
      <button data-a="n">${icon('chevronRight')}<span>Nach hinten</span></button>
    </div>
    <div class="pgf-strip no-swipe"></div>`;
  const root = host.querySelector('.pgf'), stage = host.querySelector('.pgf-stage'), strip = host.querySelector('.pgf-strip');
  const capEl = host.querySelector('[data-cap]'), subEl = host.querySelector('[data-sub]');
  const reduced = reducedMotion();
  const cards = new Map();       // key → { el, img, src }
  const hiCache = new Map();     // key der Quelle (Seite i) → url
  let pos = 0, target = 0, raf = 0, CH = 280, SP = 120, dead = false;

  // ---------- Maße ----------
  const measure = () => {
    CH = Math.max(150, root.clientHeight - 44);
    SP = CH * 0.44;
  };
  // Kartengröße passend zur Seite (gedreht → quer); Höhe = CH, Querformat höchstens 78 % der Breite
  const dims = p => {
    const s = o.size(p), q = (p.rot || 0) % 180 !== 0;
    const ar = q ? s.h / s.w : s.w / s.h;                     // Breite / Höhe der Karte
    let h = CH, w = h * ar;
    const maxW = Math.min(root.clientWidth * 0.78, CH * 1.15);
    if (w > maxW) { w = maxW; h = w / ar; }
    return { w: Math.round(w), h: Math.round(h), q };
  };

  // ---------- Karten ----------
  const cardFor = (p) => {
    let c = cards.get(p.key);
    if (!c) {
      const el = document.createElement('div'); el.className = 'pgf-card';
      el.innerHTML = `<img alt="" draggable="false"><span class="pgf-num"></span>`;
      stage.appendChild(el);
      c = { el, img: el.firstChild, num: el.lastChild, src: '' };
      cards.set(p.key, c);
    }
    return c;
  };
  const setImg = (c, url) => { if (url && c.src !== url) { c.src = url; c.img.src = url; } };
  const shape = (c, p) => {
    const { w, h, q } = dims(p);
    const top = Math.round((CH - h) / 2) + 16;
    c.el.style.width = w + 'px'; c.el.style.height = h + 'px'; c.el.style.marginLeft = -w / 2 + 'px'; c.el.style.top = top + 'px';
    // Bild ungedreht so groß wie die Karte (bei 90°/270° Breite/Höhe getauscht), dann gedreht
    c.img.style.width = (q ? h : w) + 'px'; c.img.style.height = (q ? w : h) + 'px';
    c.img.style.transform = `translate(-50%,-50%) rotate(${p.rot || 0}deg)`;
  };

  const loadHi = () => {
    const list = o.list(), k = Math.round(pos);
    for (let d = 0; d <= 2; d++) for (const j of d ? [k - d, k + d] : [k]) {
      const p = list[j]; if (!p) continue;
      const c = cards.get(p.key);
      if (hiCache.has(p.i)) { c && setImg(c, hiCache.get(p.i)); continue; }
      hiCache.set(p.i, null);
      o.hi(p).then(url => { hiCache.set(p.i, url); if (dead) return; o.list().forEach(q => { if (q.i === p.i) { const cc = cards.get(q.key); cc && setImg(cc, url); } }); }).catch(() => hiCache.delete(p.i));
    }
  };

  function layout() {
    const list = o.list(), n = list.length, cur = Math.round(pos);
    const keep = new Set();
    list.forEach((p, i) => {
      const d = i - pos, a = Math.abs(d);
      if (a > VIS + 0.5) return;
      keep.add(p.key);
      const c = cardFor(p);
      if (c.el.classList.contains('gone')) return;
      if (!c.src) setImg(c, (hiCache.get(p.i)) || o.thumb(p));
      if (c.rot !== p.rot || c.h !== CH) { shape(c, p); c.rot = p.rot; c.h = CH; }
      const sgn = Math.sign(d), t = Math.min(1, a);
      const x = d * SP * 0.5 + sgn * t * SP * 0.62;
      const ry = -sgn * t * 58, z = -t * 170 - Math.max(0, a - 1) * 30;
      c.el.style.transform = `translate3d(${x.toFixed(1)}px,0,${z.toFixed(1)}px) rotateY(${ry.toFixed(1)}deg)`;
      c.el.style.zIndex = 100 - Math.round(a * 10);
      c.el.style.opacity = a > VIS ? Math.max(0, VIS + 0.5 - a) * 2 : 1;
      c.el.style.setProperty('--shade', (t * 0.55).toFixed(2));
      c.el.classList.toggle('mid', i === cur && a < 0.5);
      c.num.textContent = i + 1;
    });
    for (const [key, c] of cards) if (!keep.has(key) && !c.el.classList.contains('gone')) { c.el.remove(); cards.delete(key); }
    const p = list[cur];
    capEl.textContent = n ? `Seite ${cur + 1} von ${n}` : 'Keine Seiten';
    if (p) { const s = o.size(p), q = (p.rot || 0) % 180 !== 0, land = q ? s.h > s.w : s.w > s.h; subEl.textContent = (land ? 'Querformat' : 'Hochformat') + (p.rot ? ` · ${p.rot}° gedreht` : '') + (p.i !== cur ? ` · vorher Seite ${p.i + 1}` : ''); }
    else subEl.textContent = '';
    host.querySelector('[data-a="l"]').disabled = cur <= 0;
    host.querySelector('[data-a="n"]').disabled = cur >= n - 1;
    strip.querySelectorAll('.pgf-th').forEach((b, i) => b.classList.toggle('on', i === cur));
  }

  const centerStrip = (smooth = true) => {
    const b = strip.children[Math.round(pos)];
    if (b) strip.scrollTo({ left: b.offsetLeft - strip.clientWidth / 2 + b.offsetWidth / 2, behavior: smooth && !reduced ? 'smooth' : 'auto' });
  };
  let lastCur = -1;
  const settle = () => { const c = Math.round(pos); if (c !== lastCur) { lastCur = c; centerStrip(); loadHi(); } };
  function animate() {
    cancelAnimationFrame(raf);
    if (reduced) { pos = target; layout(); settle(); return; }
    const step = () => {
      const d = target - pos;
      if (Math.abs(d) < 0.002) { pos = target; layout(); settle(); return; }
      const before = Math.round(pos);
      pos += d * 0.17; layout();
      if (Math.round(pos) !== before) haptic();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  const go = i => { const n = o.list().length; target = Math.max(0, Math.min(n - 1, i)); animate(); };

  const buildStrip = () => {
    strip.innerHTML = o.list().map((p, i) => `<button class="pgf-th" data-i="${i}" aria-label="Seite ${i + 1}"><img alt="" src="${o.thumb(p)}" style="transform:rotate(${p.rot || 0}deg)${(p.rot || 0) % 180 ? ' scale(.72)' : ''}"></button>`).join('');
    strip.querySelectorAll('.pgf-th').forEach(b => b.onclick = () => { haptic(); go(+b.dataset.i); });
  };

  // ---------- Gesten ----------
  let drag = null;
  root.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    cancelAnimationFrame(raf);
    pos = Math.max(0, Math.min(o.list().length - 1, pos));
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, p0: pos, vx: 0, vy: 0, lx: e.clientX, ly: e.clientY, lt: performance.now(), mode: null, dy: 0, dx: 0 };
    try { root.setPointerCapture(e.pointerId); } catch {}
  });
  root.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.mode && Math.hypot(dx, dy) > 8) drag.mode = dy < 0 && Math.abs(dy) > Math.abs(dx) * 1.3 ? 'up' : 'x';
    const now = performance.now(), dt = Math.max(1, now - drag.lt);
    drag.vx = (e.clientX - drag.lx) / dt; drag.vy = (e.clientY - drag.ly) / dt; drag.lx = e.clientX; drag.ly = e.clientY; drag.lt = now;
    if (drag.mode === 'x') {
      const n = o.list().length;
      let p = drag.p0 - dx / SP;
      if (p < 0) p = p * 0.3; if (p > n - 1) p = n - 1 + (p - n + 1) * 0.3;   // am Rand federnd
      const before = Math.round(pos); pos = p; layout();
      if (Math.round(pos) !== before) haptic();
    } else if (drag.mode === 'up') {
      const p = o.list()[Math.round(pos)], c = p && cards.get(p.key); if (!c) return;
      drag.dy = Math.min(dy, dy * 0.2); drag.dx = dx * 0.35;
      const k = Math.min(1, Math.max(0, -drag.dy / 200));
      c.el.style.transform = `translate3d(${drag.dx}px,${drag.dy}px,${k * 40}px) rotate(${(drag.dx * 0.05).toFixed(2)}deg)`;
      c.el.style.opacity = 1 - k * 0.5;
    }
  });
  const up = async e => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (d.mode === 'x') { go(Math.round(pos - d.vx * 3.2)); return; }
    if (d.mode === 'up') {
      if (d.dy < -90 || (d.vy < -0.6 && d.dy < -24)) { del(d); return; }
      layout(); return;
    }
    if (e.type === 'pointercancel') { go(Math.round(pos)); return; }
    // Tippen: Nachbarseite → dorthin
    const r = root.getBoundingClientRect(), off = (d.x - (r.left + r.width / 2)) / SP;
    if (Math.abs(off) > 0.55) { haptic(); go(Math.round(pos) + Math.sign(off) * Math.max(1, Math.min(3, Math.round(Math.abs(off) * 0.9)))); }
  };
  root.addEventListener('pointerup', up); root.addEventListener('pointercancel', up);
  root.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(Math.round(pos) - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); go(Math.round(pos) + 1); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); del(); }
  });
  root.addEventListener('wheel', e => {
    const v = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(v) < 2) return;
    e.preventDefault(); cancelAnimationFrame(raf);
    pos = Math.max(0, Math.min(o.list().length - 1, pos + v / 160)); layout();
    clearTimeout(root._wt); root._wt = setTimeout(() => go(Math.round(pos)), 120);
  }, { passive: false });

  // ---------- Aktionen ----------
  async function del(g) {
    const k = Math.round(pos), p = o.list()[k]; if (!p) return;
    const c = cards.get(p.key);
    if (o.list().length <= 1) { layout(); c?.el.animate?.([{ translate: '0' }, { translate: '-6px' }, { translate: '5px' }, { translate: '0' }], { duration: 300 }); return o.onDelete(k); }
    if (c) {
      c.el.classList.add('gone');
      const vy = g ? Math.min(-0.8, g.vy) : -1;
      c.el.style.transition = reduced ? 'none' : 'transform .36s cubic-bezier(.3,.6,.4,1), opacity .3s';
      c.el.style.transform = `translate3d(${g ? g.dx * 2 : 0}px,${Math.round(vy * 380)}px,60px) rotate(${g ? (g.dx * 0.15).toFixed(1) : -8}deg) scale(.8)`;
      c.el.style.opacity = 0;
      setTimeout(() => { c.el.remove(); cards.delete(p.key); }, 380);
    }
    haptic();
    await o.onDelete(k);
  }
  host.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
    const k = Math.round(pos), a = b.dataset.a; haptic();
    if (a === 'l') o.onMove(k, -1);
    if (a === 'n') o.onMove(k, 1);
    if (a === 'r') o.onRotate(k);
    if (a === 'c') o.onCopy(k);
    if (a === 'd') del();
  });

  // ---------- Außen ----------
  const ro = new ResizeObserver(() => { measure(); cards.forEach(c => { c.h = 0; }); layout(); });
  ro.observe(root);
  measure();
  const api = {
    /** Nach Änderungen an der Liste neu zeichnen; k = Seite, die in die Mitte soll */
    refresh(k = Math.round(pos), jump = false) {
      const n = o.list().length;
      buildStrip();
      cards.forEach(c => { c.rot = null; });
      k = Math.max(0, Math.min(n - 1, k));
      if (jump) { pos = target = k; layout(); lastCur = -1; settle(); }
      else { layout(); lastCur = -1; go(k); }
    },
    destroy() { dead = true; cancelAnimationFrame(raf); ro.disconnect(); },
    get cur() { return Math.round(pos); },
  };
  api.refresh(0, true);
  return api;
}
