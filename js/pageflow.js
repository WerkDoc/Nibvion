// ================= Cover-Flow für „Seiten verwalten“ =================
// Mittlere Seite groß im Fokus, Nachbarn kippen in 3D weg.
// Blättern = natives Scrollen mit Einrasten (Schwung wie iOS). Die 3D-Lage jeder Karte
// hängt per CSS-Scroll-Animation (animation-timeline: view) direkt an der Scroll-Position –
// der Browser rechnet das ohne JavaScript, auf dem iPhone mit voller Bildrate (120 Hz).
// Ohne diese Technik (ältere Browser) setzt JavaScript dieselben Werte beim Scrollen.
// Mittelseite nach oben schnippen = löschen, Tipp auf Nachbarseite springt dorthin.
// Lange PDFs (1.000+ Seiten): Karten und Filmstreifen sind gefenstert – nur ca. 30 Karten bzw.
// 50 Mini-Vorschauen rund um die aktuelle Seite sind echte Elemente, der Rest ist ein Abstandhalter
// mit der passenden Breite (Scroll-Positionen bleiben unverändert).
//
// createPageFlow(host, {
//   list: () => order,                 // [{ i, rot, key }]
//   thumb: p => url | '',              // kleines Vorschaubild ('' = wird geladen → api.thumb(i, url))
//   hi: p => Promise<url>,             // größeres Bild (wird für die Seiten in der Nähe nachgeladen)
//   size: p => ({ w, h }),             // Seitengröße ohne zusätzliche Drehung
//   onMove(k, dir), onRotate(k), onCopy(k), onDelete(k) → Promise<boolean>
// }) → { refresh(k), thumb(i, url), destroy(), get cur() }

import { icon } from './icons.js';
import { haptic } from './ui.js';
import { reducedMotion } from './fx.js';

const VIS = 4;          // so viele Seiten links/rechts sind sichtbar
const D = VIS + 0.5;    // Reichweite der Scroll-Animation (in Seiten)
const PERSP = 900;
const NEAR = 9;         // Karten weiter weg werden ausgeblendet (display: none)
const WIN = 14;         // so viele Karten links/rechts existieren als Element (Fenster)
const SWIN = 24;        // Filmstreifen: Mini-Vorschauen links/rechts
const TW = 46;          // Filmstreifen: Breite + Abstand einer Mini-Vorschau (siehe .pgf-th)
const HIMAX = 10;       // scharfe Bilder im Speicher
let uid = 0;

const SDA = (() => { try { return CSS.supports('animation-timeline: view()') && CSS.supports('view-timeline-inset: 0px'); } catch { return false; } })();

export function createPageFlow(host, o) {
  const id = ++uid;
  host.innerHTML = `
    <div class="pgf no-swipe${SDA ? ' sda' : ''}" data-pgf="${id}" tabindex="0" aria-label="Seiten">
      <div class="pgf-sc"><div class="pgf-track"></div></div>
    </div>
    <div class="pgf-cap"><b data-cap></b><span data-sub></span></div>
    <div class="pgf-acts">
      <button data-a="l">${icon('chevronLeft')}<span>Nach vorn</span></button>
      <button data-a="r">${icon('rotate')}<span>Drehen</span></button>
      <button data-a="c">${icon('copy')}<span>Kopieren</span></button>
      <button data-a="d" class="del">${icon('trash')}<span>Löschen</span></button>
      <button data-a="n">${icon('chevronRight')}<span>Nach hinten</span></button>
    </div>
    <div class="pgf-strip no-swipe"></div>
    <style data-kf></style>`;
  const root = host.querySelector('.pgf'), sc = host.querySelector('.pgf-sc'), track = host.querySelector('.pgf-track');
  const strip = host.querySelector('.pgf-strip'), kfEl = host.querySelector('[data-kf]');
  const capEl = host.querySelector('[data-cap]'), subEl = host.querySelector('[data-sub]');
  const reduced = reducedMotion();
  const cards = new Map();       // key → { slot, el, img, num, sh, src, rot, h }
  const hiCache = new Map();     // Seite i → url
  let CH = 280, SP = 120, W = 360, dead = false, cur = 0, lastScroll = 0, kfGen = 0;
  let ws = 0, we = 0, ss = 0, se = 0;     // Fenster: Karten [ws, we), Filmstreifen [ss, se)
  const gap = () => { const g = document.createElement('div'); g.style.cssText = 'flex:none;height:100%;pointer-events:none'; return g; };
  const padL = gap(), padR = gap(), sPadL = gap(), sPadR = gap();
  track.append(padL, padR);

  // ---------- Lage einer Karte im Abstand d (Seiten) zur Mitte ----------
  // Bezogen auf ihren eigenen Platz (Slot). Nachgebildet wird ein gemeinsamer Fluchtpunkt
  // in der Mitte, obwohl jede Karte ihre eigene perspective() trägt.
  const look = d => {
    const a = Math.abs(d), s = Math.sign(d), t = Math.min(1, a);
    const x = d * SP * 0.5 + s * t * SP * 0.62;
    const z = -t * 170 - Math.max(0, a - 1) * 30;
    const rel = x - d * SP * (PERSP - z) / PERSP;
    return {
      tf: `perspective(${PERSP}px) translate3d(${rel.toFixed(2)}px,0,${z.toFixed(2)}px) rotateY(${(-s * t * 58).toFixed(2)}deg)`,
      op: a > VIS ? Math.max(0, D - a) * 2 : 1,
      sh: t * 0.55,
      zi: Math.round(100 - a * 10),
    };
  };

  // ---------- Maße + Keyframes ----------
  const measure = () => {
    W = sc.clientWidth || 360;
    CH = Math.max(150, root.clientHeight - 44);
    SP = CH * 0.44;
    track.style.setProperty('--sp', SP + 'px');
    track.style.setProperty('--pad', (W - SP) / 2 + 'px');
    if (!SDA) return;
    // Bereich der Zeitleiste: Slot-Mitte von +R bis −R um die Bildschirmmitte
    const R = D * SP, inset = R - W / 2 - SP / 2;
    track.style.setProperty('--vin', (-inset).toFixed(2) + 'px');
    const g = ++kfGen, steps = [];
    for (let d = D; d >= -D - 1e-9; d -= 0.25) steps.push(+d.toFixed(2));
    const pct = d => ((R - d * SP) / (2 * R) * 100).toFixed(3) + '%';
    const kc = steps.map(d => { const l = look(d); return `${pct(d)}{transform:${l.tf};opacity:${l.op}}`; }).join('');
    const ks = steps.map(d => `${pct(d)}{opacity:${look(d).sh.toFixed(3)}}`).join('');
    const S = `[data-pgf="${id}"]`;
    kfEl.textContent = `@keyframes pgfc${id}_${g}{${kc}}@keyframes pgfs${id}_${g}{${ks}}
${S} .pgf-card{animation:pgfc${id}_${g} linear both;animation-timeline:--pgfv}
${S} .pgf-sh{animation:pgfs${id}_${g} linear both;animation-timeline:--pgfv}`;
  };

  // Kartengröße passend zur Seite (gedreht → quer); Höhe = CH, Querformat höchstens 78 % der Breite
  const dims = p => {
    const s = o.size(p), q = (p.rot || 0) % 180 !== 0;
    const ar = q ? s.h / s.w : s.w / s.h;
    let h = CH, w = h * ar;
    const maxW = Math.min(W * 0.78, CH * 1.15);
    if (w > maxW) { w = maxW; h = w / ar; }
    return { w: Math.round(w), h: Math.round(h), q };
  };

  // ---------- Karten ----------
  const cardFor = p => {
    let c = cards.get(p.key);
    if (!c) {
      const slot = document.createElement('div'); slot.className = 'pgf-slot';
      slot.innerHTML = `<div class="pgf-card"><img alt="" draggable="false"><i class="pgf-sh"></i><span class="pgf-num"></span></div>`;
      const el = slot.firstChild;
      c = { slot, el, img: el.children[0], sh: el.children[1], num: el.children[2], src: '', rot: null, h: 0 };
      cards.set(p.key, c);
    }
    return c;
  };
  const setImg = (c, url) => { if (url && c.src !== url) { c.src = url; c.img.src = url; } };
  const shape = (c, p) => {
    const { w, h, q } = dims(p);
    const top = Math.round((CH - h) / 2) + 16;
    c.el.style.width = w + 'px'; c.el.style.height = h + 'px'; c.el.style.marginLeft = -w / 2 + 'px'; c.el.style.top = top + 'px';
    c.img.style.width = (q ? h : w) + 'px'; c.img.style.height = (q ? w : h) + 'px';
    c.img.style.transform = `translate(-50%,-50%) rotate(${p.rot || 0}deg)`;
    c.rot = p.rot; c.h = CH;
  };

  const loadHi = () => {
    const list = o.list(), k = cur;
    // nur Mitte ± 1: scharfes Rendern kostet Haupt-Thread-Zeit (Wischen soll nicht hängen)
    for (let d = 0; d <= 1; d++) for (const j of d ? [k - d, k + d] : [k]) {
      const p = list[j]; if (!p) continue;
      const c = cards.get(p.key);
      if (hiCache.has(p.i)) { c && setImg(c, hiCache.get(p.i)); continue; }
      hiCache.set(p.i, null);
      o.hi(p).then(url => {
        hiCache.set(p.i, url); if (dead) return;
        if (hiCache.size > HIMAX) {                     // älteste scharfe Bilder abseits der Mitte vergessen
          const near = new Set([list[k - 1]?.i, list[k]?.i, list[k + 1]?.i]);
          for (const [pi, u] of hiCache) { if (hiCache.size <= HIMAX) break; if (u && !near.has(pi)) hiCache.delete(pi); }
        } o.list().forEach(q => { if (q.i === p.i) { const cc = cards.get(q.key); cc && setImg(cc, url); } }); }).catch(() => hiCache.delete(p.i));
    }
  };

  // ---------- Scroll-Position → Anzeige ----------
  const posNow = () => sc.scrollLeft / SP;
  // Nur ohne Scroll-Animationen: Lage jeder Karte per JS setzen
  // d aus der echten Lage des Slots (stimmt auch, während ein Platz zusammenschrumpft)
  const placeJS = () => {
    const mid = sc.scrollLeft + W / 2;
    cards.forEach(c => {
      if (c.el.style.display === 'none' || c.drag) return;
      const d = (c.slot.offsetLeft + c.slot.offsetWidth / 2 - mid) / SP;
      const l = look(Math.max(-D - 0.5, Math.min(D + 0.5, d)));
      c.el.style.transform = l.tf; c.el.style.opacity = l.op; c.sh.style.opacity = l.sh; c.slot.style.zIndex = l.zi;
    });
  };
  // Stapelreihenfolge per JS (als Scroll-Animation hinkt z-index in Safari beim Schwung hinterher →
  // Karten „verkeilen“ sich). Näher an der Mitte = oben; bei Gleichstand die linke.
  const order = () => {
    const mid = sc.scrollLeft + W / 2;
    cards.forEach(c => {
      if (c.el.style.display === 'none') return;
      const d = (c.slot.offsetLeft + c.slot.offsetWidth / 2 - mid) / SP;
      const z = String(Math.max(1, 1000 - Math.round(Math.abs(d) * 100) * 2 - (d > 0 ? 1 : 0)));
      if (c.slot.style.zIndex !== z) c.slot.style.zIndex = z;
    });
  };
  const info = () => {
    const list = o.list(), n = list.length, p = list[cur];
    capEl.textContent = n ? `Seite ${cur + 1} von ${n}` : 'Keine Seiten';
    if (p) { const s = o.size(p), q = (p.rot || 0) % 180 !== 0, land = q ? s.h > s.w : s.w > s.h; subEl.textContent = (land ? 'Querformat' : 'Hochformat') + (p.rot ? ` · ${p.rot}° gedreht` : '') + (p.i !== cur ? ` · vorher Seite ${p.i + 1}` : ''); }
    else subEl.textContent = '';
    host.querySelector('[data-a="l"]').disabled = cur <= 0;
    host.querySelector('[data-a="n"]').disabled = cur >= n - 1;
    for (let i = ws; i < we; i++) {
      const q = list[i], c = q && cards.get(q.key); if (!c) continue;
      c.el.classList.toggle('mid', i === cur);
      const near = Math.abs(i - cur) <= NEAR;
      if ((c.el.style.display !== 'none') !== near) c.el.style.display = near ? '' : 'none';
      if (near && !c.src) setImg(c, hiCache.get(q.i) || o.thumb(q));
    }
    strip.querySelectorAll('.pgf-th').forEach(b => b.classList.toggle('on', +b.dataset.i === cur));
  };
  const centerStrip = () => {
    if (cur < ss || cur >= se) buildStrip(cur);
    const b = strip.querySelector(`.pgf-th[data-i="${cur}"]`);
    if (b) strip.scrollTo({ left: b.offsetLeft - strip.clientWidth / 2 + b.offsetWidth / 2, behavior: reduced ? 'auto' : 'smooth' });
  };
  let raf = 0, settleT = 0;
  const onScroll = () => {
    lastScroll = performance.now();
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0; if (dead) return;
      const pos = posNow(), n = o.list().length;
      const k = Math.max(0, Math.min(n - 1, Math.round(pos)));
      if (k !== cur) {
        cur = k; haptic();
        if ((k < ws + 5 && ws > 0) || (k > we - 6 && we < n)) build(k);   // Fenster mitwandern lassen
        info();
      }
      if (!SDA) placeJS(); else order();
    });
    clearTimeout(settleT); settleT = setTimeout(() => {
      if (dead) return;
      // Weit geschwungen (außerhalb der Einrast-Punkte des Fensters) → auf die nächste Seite einrasten
      const pos = posNow(), r = Math.round(pos);
      if (!drag && Math.abs(pos - r) > 0.02 && !track.querySelector('[data-gone]')) go(r);
      centerStrip(); loadHi();
    }, 420);
  };
  sc.addEventListener('scroll', onScroll, { passive: true });

  const go = (i, smooth = true) => {
    const n = o.list().length; i = Math.max(0, Math.min(n - 1, i));
    if (i < ws || i >= we) {
      // Ziel außerhalb des Fensters (z. B. Filmstreifen bei 1.000+ Seiten): Fenster dorthin legen und
      // ohne Einrasten direkt springen – sonst rastet der Browser am Fensterrand ein
      sc.style.scrollSnapType = 'none';
      build(i); sc.scrollLeft = i * SP;
      requestAnimationFrame(() => { if (!dead && !track.querySelector('[data-gone]')) sc.style.scrollSnapType = ''; });
      return;
    }
    sc.scrollTo({ left: i * SP, behavior: smooth && !reduced ? 'smooth' : 'auto' });
  };

  const buildStrip = (center = cur) => {
    const list = o.list(), n = list.length;
    ss = Math.max(0, center - SWIN); se = Math.min(n, center + SWIN + 1);
    sPadL.hidden = !ss; sPadL.style.width = Math.max(0, ss * TW - 8) + 'px';
    sPadR.hidden = se >= n; sPadR.style.width = Math.max(0, (n - se) * TW - 8) + 'px';
    strip.replaceChildren(sPadL);
    strip.insertAdjacentHTML('beforeend', list.slice(ss, se).map((p, j) => { const i = ss + j, u = o.thumb(p); return `<button class="pgf-th${i === cur ? ' on' : ''}" data-i="${i}" data-ti="${p.i}" aria-label="Seite ${i + 1}"><img alt=""${u ? ` src="${u}"` : ''} style="transform:rotate(${p.rot || 0}deg)${(p.rot || 0) % 180 ? ' scale(.72)' : ''}"></button>`; }).join(''));
    strip.appendChild(sPadR);
  };
  strip.addEventListener('click', e => { const b = e.target.closest('.pgf-th'); if (b) { haptic(); go(+b.dataset.i); } });
  let sRaf = 0;
  strip.addEventListener('scroll', () => {
    if (sRaf) return;
    sRaf = requestAnimationFrame(() => {
      sRaf = 0; if (dead) return;
      const n = o.list().length, c = Math.round((strip.scrollLeft + strip.clientWidth / 2 - 37) / TW);
      if ((c < ss + 6 && ss > 0) || (c > se - 7 && se < n)) buildStrip(Math.max(0, Math.min(n - 1, c)));
    });
  }, { passive: true });

  // ---------- Gesten ----------
  // Finger: waagerecht scrollt der Browser selbst. Hochschnippen läuft über Touch-Ereignisse –
  // Safari bricht Pointer-Ereignisse in Scroll-Bereichen ab; touchmove mit preventDefault
  // hält dagegen das native Scrollen an, sobald die Geste nach oben geht. Maus (Windows): Pointer.
  let drag = null;
  const start = (x, y, mouse, id) => {
    drag = { id, mouse, x, y, sl: sc.scrollLeft, vx: 0, vy: 0, lx: x, ly: y, lt: performance.now(), mode: null, dy: 0, dx: 0, moving: performance.now() - lastScroll < 120 };
  };
  // → true, wenn das native Scrollen für diese Bewegung unterdrückt werden soll
  const move = (x, y) => {
    const dx = x - drag.x, dy = y - drag.y;
    const upish = dy < 0 && Math.abs(dy) > Math.abs(dx) * 1.3;
    if (!drag.mode && Math.hypot(dx, dy) > 8) {
      drag.mode = upish ? 'up' : 'x';
      if (drag.mode === 'x' && drag.mouse) root.classList.add('drag');
      if (drag.mode === 'up') {
        const p = o.list()[cur], c = p && cards.get(p.key);
        if (!c || drag.moving) drag.mode = 'none';
        else { drag.card = c; c.drag = true; c.el.style.animation = 'none'; c.el.style.transition = 'none'; }
      }
    }
    const now = performance.now(), dt = Math.max(1, now - drag.lt);
    drag.vx = (x - drag.lx) / dt; drag.vy = (y - drag.ly) / dt; drag.lx = x; drag.ly = y; drag.lt = now;
    if (drag.mode === 'x' && drag.mouse) sc.scrollLeft = drag.sl - dx;
    else if (drag.mode === 'up') {
      const c = drag.card;
      drag.dy = Math.min(dy, dy * 0.2); drag.dx = dx * 0.35;
      const k = Math.min(1, Math.max(0, -drag.dy / 200));
      c.el.style.transform = `perspective(${PERSP}px) translate3d(${drag.dx.toFixed(1)}px,${drag.dy.toFixed(1)}px,${(k * 40).toFixed(1)}px) rotate(${(drag.dx * 0.05).toFixed(2)}deg)`;
      c.el.style.opacity = 1 - k * 0.5;
    }
    return drag.mode === 'up' || drag.mode === 'none' || (!drag.mode && upish);
  };
  const release = c => {
    c.drag = false;
    c.el.style.animation = ''; c.el.style.transition = ''; c.el.style.opacity = '';
    if (SDA) c.el.style.transform = ''; else placeJS();
  };
  const end = (cancel, target) => {
    const d = drag; drag = null; if (!d) return;
    if (d.mode === 'x') {
      if (d.mouse) { root.classList.remove('drag'); go(Math.round(posNow() - d.vx * 3.2)); }
      return;
    }
    if (d.mode === 'up') {
      if (!cancel && (d.dy < -90 || (d.vy < -0.6 && d.dy < -24))) { del(d); return; }
      release(d.card); return;
    }
    if (d.mode || cancel || d.moving) return;
    // Tippen auf eine Nachbarseite → dorthin
    const slot = target?.closest?.('.pgf-slot');
    const k = slot ? ws + liveSlots().indexOf(slot) : -1;
    if (k >= 0 && k !== cur) { haptic(); go(k); }
  };
  // Finger
  const tp = e => [...e.changedTouches].find(t => t.identifier === drag?.id);
  sc.addEventListener('touchstart', e => {
    if (drag) { if (!drag.mouse) end(true); return; }        // zweiter Finger → abbrechen
    const t = e.changedTouches[0]; start(t.clientX, t.clientY, false, t.identifier);
  }, { passive: true });
  sc.addEventListener('touchmove', e => {
    if (!drag || drag.mouse) return;
    const t = tp(e); if (!t) return;
    if (move(t.clientX, t.clientY) && e.cancelable) e.preventDefault();
  }, { passive: false });
  sc.addEventListener('touchend', e => { if (drag && !drag.mouse && tp(e)) { const t = tp(e); end(false, document.elementFromPoint(t.clientX, t.clientY)); } });
  sc.addEventListener('touchcancel', () => { if (drag && !drag.mouse) end(true); });
  // Maus / Stift
  sc.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' || e.button > 0 || drag) return;
    start(e.clientX, e.clientY, true, e.pointerId);
    try { sc.setPointerCapture(e.pointerId); } catch {}
  });
  sc.addEventListener('pointermove', e => { if (drag?.mouse && e.pointerId === drag.id) move(e.clientX, e.clientY); });
  const pend = e => { if (drag?.mouse && e.pointerId === drag.id) end(e.type === 'pointercancel', e.target); };
  sc.addEventListener('pointerup', pend); sc.addEventListener('pointercancel', pend);
  root.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(cur - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); go(cur + 1); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); del(); }
  });
  // Mausrad (senkrecht) blättert seitenweise; Trackpad waagerecht scrollt nativ
  let wAcc = 0, wT = 0, wTarget = null;
  sc.addEventListener('wheel', e => {
    if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    e.preventDefault();
    wAcc += e.deltaY;
    clearTimeout(wT); wT = setTimeout(() => { wAcc = 0; wTarget = null; }, 220);
    if (Math.abs(wAcc) < 40) return;
    wTarget = (wTarget ?? cur) + Math.sign(wAcc); wAcc = 0;
    wTarget = Math.max(0, Math.min(o.list().length - 1, wTarget));
    go(wTarget);
  }, { passive: false });

  // ---------- Aktionen ----------
  async function del(g) {
    const k = cur, p = o.list()[k]; if (!p) return;
    const c = cards.get(p.key);
    if (o.list().length <= 1) {
      if (c) { if (c.drag) release(c); c.el.animate?.([{ translate: '0' }, { translate: '-6px' }, { translate: '5px' }, { translate: '0' }], { duration: 300 }); }
      return o.onDelete(k);
    }
    if (c) {
      // Karte aus dem Scroller lösen und frei wegfliegen lassen
      const rr = root.getBoundingClientRect(), sr = c.slot.getBoundingClientRect();
      if (!c.drag) { c.el.style.animation = 'none'; c.el.style.transform = `perspective(${PERSP}px) translate3d(0,0,0) rotate(0deg)`; }
      c.el.style.left = (sr.left - rr.left + sr.width / 2) + 'px';
      c.el.classList.add('gone'); c.el.classList.remove('mid');
      root.appendChild(c.el);
      // Platz sanft schließen: Nachbarn rücken weich nach (statt zu springen)
      cards.delete(p.key);
      const sl = c.slot; sl.dataset.gone = '1'; sl.style.scrollSnapAlign = 'none';
      if (reduced) sl.remove();
      else {
        // Einrasten kurz aus, sonst springt der Browser beim Schrumpfen sofort zur nächsten Seite
        sc.style.scrollSnapType = 'none';
        sl.style.transition = 'width .34s cubic-bezier(.3,.7,.3,1)'; sl.style.width = '0px';
        if (!SDA) { const t0 = performance.now(), loop = () => { if (dead) return; placeJS(); if (performance.now() - t0 < 400) requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
        setTimeout(() => { sl.remove(); sc.style.scrollSnapType = ''; if (!SDA) placeJS(); else order(); }, 380);
      }
      void c.el.offsetWidth;
      const vy = g ? Math.min(-0.8, g.vy) : -1;
      c.el.style.transition = reduced ? 'none' : 'transform .36s cubic-bezier(.3,.6,.4,1), opacity .3s';
      c.el.style.transform = `perspective(${PERSP}px) translate3d(${g ? (g.dx * 2).toFixed(1) : 0}px,${Math.round(vy * 380)}px,60px) rotate(${g ? (g.dx * 0.15).toFixed(1) : -8}deg) scale(.8)`;
      c.el.style.opacity = 0;
      setTimeout(() => c.el.remove(), 400);
    }
    haptic();
    await o.onDelete(k);
  }
  host.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
    const k = cur, a = b.dataset.a; haptic();
    if (a === 'l') o.onMove(k, -1);
    if (a === 'n') o.onMove(k, 1);
    if (a === 'r') o.onRotate(k);
    if (a === 'c') o.onCopy(k);
    if (a === 'd') del();
  });

  // ---------- Aufbau ----------
  const liveSlots = () => [...track.children].filter(s => s.classList.contains('pgf-slot') && !s.dataset.gone);
  const build = (center = cur) => {
    const list = o.list(), n = list.length, keep = new Set();
    ws = Math.max(0, Math.min(center, n - 1) - WIN); we = Math.min(n, Math.max(0, center) + WIN + 1);
    padL.style.width = ws * SP + 'px'; padR.style.width = (n - we) * SP + 'px';
    let prev = padL;
    for (let i = ws; i < we; i++) {
      const p = list[i];
      p.key ??= `f${++uid}`;                        // Sicherheitsnetz: jede Seite braucht einen eigenen Schlüssel
      keep.add(p.key);
      const c = cardFor(p);
      if (c.rot !== p.rot || c.h !== CH) shape(c, p);
      c.num.textContent = i + 1; c.pi = p.i; c.slot.dataset.ti = p.i;
      // Reihenfolge herstellen; Plätze, die gerade zusammenschrumpfen, bleiben, wo sie sind
      let want = prev.nextSibling;
      while (want && want.dataset.gone) want = want.nextSibling;
      if (want !== c.slot) track.insertBefore(c.slot, want);
      prev = c.slot;
    }
    for (const [key, c] of cards) if (!keep.has(key)) { c.slot.remove(); cards.delete(key); }
    if (track.lastChild !== padR) track.appendChild(padR);
  };
  const ro = new ResizeObserver(() => {
    const k = cur; measure(); cards.forEach(c => { c.h = 0; }); build(k);
    sc.scrollLeft = k * SP; cur = k; info(); if (!SDA) placeJS(); else order();
  });
  ro.observe(root);
  measure();

  const api = {
    /** Nach Änderungen an der Liste neu zeichnen; k = Seite, die in die Mitte soll */
    refresh(k = cur, jump = false) {
      const n = o.list().length;
      k = Math.max(0, Math.min(n - 1, k));
      buildStrip(k); build(k);
      if (jump || reduced) { sc.scrollLeft = k * SP; cur = k; }
      else { cur = Math.max(0, Math.min(n - 1, Math.round(posNow()))); go(k); }
      info(); if (!SDA) placeJS(); else order();
      centerStrip(); loadHi();
    },
    /** Vorschaubild einer Seite ist fertig (wird nachgeladen) */
    thumb(i, url) {
      if (dead || !url) return;
      cards.forEach(c => { if (c.pi === i && !c.src && c.el.style.display !== 'none') setImg(c, url); });
      strip.querySelectorAll(`.pgf-th[data-ti="${i}"] img`).forEach(im => { if (!im.getAttribute('src')) im.src = url; });
    },
    destroy() { dead = true; cancelAnimationFrame(raf); cancelAnimationFrame(sRaf); clearTimeout(settleT); ro.disconnect(); cards.clear(); hiCache.clear(); },
    get cur() { return cur; },
  };
  api.refresh(0, true);
  return api;
}
