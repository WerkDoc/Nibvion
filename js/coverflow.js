// ================= 3D-Cover-Flow (Startseite „Zuletzt“) =================
// Die mittlere Karte steht groß im Fokus, Nachbarn kippen in 3D weg.
// Blättern = natives Scrollen mit Einrasten (Schwung wie iOS). Die 3D-Lage hängt per
// CSS-Scroll-Animation (animation-timeline: view) direkt an der Scroll-Position – ohne JS pro Bild,
// auf dem iPhone mit voller Bildrate. Ältere Browser: dieselben Werte per JS beim Scrollen.
// Gleiches Prinzip wie js/pageflow.js.
// coverFlow(host, items, { cover(item) → HTML, caption(item) → HTML, onOpen(i), onMore(i), onFocus(i), start,
//   hd(item) → Promise<url> – scharfes Titelbild, wird für die Mitte und Nachbarn nachgeladen })

import { haptic } from './ui.js';
import { reducedMotion } from './fx.js';

const VIS = 5;            // so viele Karten links/rechts sind sichtbar
const D = VIS + 0.5;      // Reichweite der Scroll-Animation (in Karten)
const PERSP = 900;
let uid = 0;

const SDA = (() => { try { return CSS.supports('animation-timeline: view()') && CSS.supports('view-timeline-inset: 0px'); } catch { return false; } })();

export function coverFlow(host, items, opt = {}) {
  const id = ++uid;
  host.innerHTML = `<div class="cf${SDA ? ' sda' : ''}" data-cf="${id}" tabindex="0" role="listbox" aria-label="${opt.label || 'Dokumente'}">
      <div class="cf-sc"><div class="cf-track"></div></div>
    </div>
    <div class="cf-cap" aria-live="polite"></div>
    <div class="cf-dots"></div>
    <style data-kf></style>`;
  const root = host.querySelector('.cf'), sc = host.querySelector('.cf-sc'), track = host.querySelector('.cf-track');
  const cap = host.querySelector('.cf-cap'), dots = host.querySelector('.cf-dots'), kfEl = host.querySelector('[data-kf]');
  const n = items.length;
  const slots = [], cards = [], shades = [];
  items.forEach((it, i) => {
    const s = document.createElement('div'); s.className = 'cf-slot';
    const c = document.createElement('button');
    c.className = 'cf-card'; c.dataset.i = i; c.setAttribute('role', 'option');
    c.innerHTML = (opt.cover ? opt.cover(it, i) : '') + '<i class="cf-sh"></i>';
    s.appendChild(c); track.appendChild(s);
    slots.push(s); cards.push(c); shades.push(c.lastChild);
  });
  dots.innerHTML = n > 1 && n <= 24 ? items.map(() => '<i></i>').join('') : '';
  const dotEls = [...dots.children];

  const reduced = reducedMotion();
  let W = 320, SW = 320, SP = 96, cw = 150, focus = -1, dead = false, lastScroll = 0, kfGen = 0;

  // Lage der Karte bei Abstand d (in Karten) zur Mitte – bezogen auf ihren eigenen Platz.
  // Nachgebildet wird ein gemeinsamer Fluchtpunkt in der Mitte.
  const look = d => {
    const a = Math.abs(d), s = Math.sign(d), k = Math.min(1, a);
    const spread = cw * 0.62, step = cw * 0.24;
    const x = s * (k * spread + Math.max(0, a - 1) * step);
    const z = -k * cw * 0.55 - Math.max(0, a - 1) * 18;
    const rel = x - d * SP * (PERSP - z) / PERSP;
    return {
      tf: `perspective(${PERSP}px) translate3d(${rel.toFixed(2)}px,0,${z.toFixed(2)}px) rotateY(${(-s * k * 58).toFixed(2)}deg)`,
      op: a > VIS - 1 ? Math.max(0, Math.min(1, (D - a) / 1.5)) : 1,
      sh: k * 0.45,
      zi: Math.round(100 - a * 10),
    };
  };

  const measure = () => {
    SW = sc.clientWidth || 320;
    W = Math.min(SW, 520);
    cw = Math.min(innerWidth * 0.46, 240);
    SP = W * 0.3;
    track.style.setProperty('--sp', SP + 'px');
    track.style.setProperty('--pad', (SW - SP) / 2 + 'px');
    if (!SDA) return;
    const R = D * SP, inset = R - SW / 2 - SP / 2;
    track.style.setProperty('--vin', (-inset).toFixed(2) + 'px');
    const g = ++kfGen, steps = [];
    for (let d = D; d >= -D - 1e-9; d -= 0.25) steps.push(+d.toFixed(2));
    const pct = d => ((R - d * SP) / (2 * R) * 100).toFixed(3) + '%';
    const kc = steps.map(d => { const l = look(d); return `${pct(d)}{transform:${l.tf};opacity:${l.op.toFixed(3)}}`; }).join('');
    const ks = steps.map(d => `${pct(d)}{opacity:${look(d).sh.toFixed(3)}}`).join('');
    const S = `[data-cf="${id}"]`;
    kfEl.textContent = `@keyframes cfc${id}_${g}{${kc}}@keyframes cfs${id}_${g}{${ks}}
${S} .cf-card{animation:cfc${id}_${g} linear both;animation-timeline:--cfv}
${S} .cf-sh{animation:cfs${id}_${g} linear both;animation-timeline:--cfv}`;
  };

  // Ohne Scroll-Animationen: Lage per JS (aus der echten Lage des Slots)
  const placeJS = () => {
    const mid = sc.scrollLeft + SW / 2;
    for (let i = 0; i < n; i++) {
      const s = slots[i], d = (s.offsetLeft + s.offsetWidth / 2 - mid) / SP;
      if (Math.abs(d) > D + 1) { if (cards[i].style.visibility !== 'hidden') cards[i].style.visibility = 'hidden'; continue; }
      cards[i].style.visibility = '';
      const l = look(d);
      cards[i].style.transform = l.tf; cards[i].style.opacity = l.op; shades[i].style.opacity = l.sh; s.style.zIndex = l.zi;
    }
  };

  const setFocus = f => {
    if (f === focus || f < 0 || f >= n) return;
    if (focus >= 0) { cards[focus]?.classList.remove('on'); dotEls[focus]?.classList.remove('on'); cards[focus]?.setAttribute('aria-selected', 'false'); }
    focus = f; cards[f].classList.add('on'); cards[f].setAttribute('aria-selected', 'true'); dotEls[f]?.classList.add('on');
    cap.innerHTML = opt.caption ? opt.caption(items[f], f) : '';
    cap.querySelector('[data-cf-more]')?.addEventListener('click', e => { e.stopPropagation(); opt.onMore?.(f); });
    cap.querySelector('[data-cf-open]')?.addEventListener('click', () => opt.onOpen?.(f));
    opt.onFocus?.(f);
  };
  // Scharfe Titelbilder (HD) für die Mitte und die Nachbarn – nacheinander, Mitte zuerst
  const hdDone = new Set(); let hdBusy = false;
  // Rendern blockiert kurz den Haupt-Thread (große Scans!) → nur in Ruhe, nie während gewischt wird
  const loadHd = async () => {
    if (!opt.hd || hdBusy || dead) return;
    if (performance.now() - lastScroll < 450 || touching) return settleHd();
    const i = [focus, focus + 1, focus - 1].find(j => j >= 0 && j < n && !hdDone.has(j));
    if (i == null) return;
    hdDone.add(i); hdBusy = true;
    try {
      const url = await opt.hd(items[i], i);
      const img = !dead && url && cards[i].querySelector('.cf-img');
      if (img) {
        const pre = new Image(); pre.src = url;
        try { await pre.decode(); } catch {}
        if (!dead) img.style.backgroundImage = `url('${url}')`;
      }
    } catch {}
    hdBusy = false;
    setTimeout(loadHd, 120);                                   // Luft für Eingaben zwischen zwei Bildern
  };
  let hdT = 0;
  const settleHd = () => { clearTimeout(hdT); hdT = setTimeout(loadHd, 500); };
  const posNow = () => sc.scrollLeft / SP;
  // Stapelreihenfolge per JS bei jedem Bild: Karte näher an der Mitte liegt oben. (Als Scroll-Animation
  // hinkt z-index in Safari beim Schwung-Scrollen hinterher → Karten „verkeilen“ sich.) Feine Stufen,
  // bei Gleichstand gewinnt die linke Karte – so gibt es nie zwei gleich hohe Nachbarn.
  const zs = new Array(n).fill(-1), vis = new Array(n).fill(null);
  const order = () => {
    const p = posNow();
    for (let i = 0; i < n; i++) {
      const d = i - p, z = Math.max(1, 1000 - Math.round(Math.abs(d) * 100) * 2 - (d > 0 ? 1 : 0));
      if (z !== zs[i]) { zs[i] = z; slots[i].style.zIndex = z; }
      // weit entfernte Karten ganz ausblenden: keine eigene Grafik-Ebene → weniger Speicher (leere Karten)
      const far = Math.abs(d) > D + 1;
      if (far !== vis[i]) { vis[i] = far; cards[i].style.visibility = far ? 'hidden' : ''; }
    }
  };
  let raf = 0;
  sc.addEventListener('scroll', () => {
    lastScroll = performance.now();
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0; if (dead) return;
      const f = Math.max(0, Math.min(n - 1, Math.round(posNow())));
      if (f !== focus) { haptic(); setFocus(f); }
      if (!SDA) placeJS(); else order();
    });
    settleHd();
  }, { passive: true });

  const goTo = (i, smooth = true) => {
    i = Math.max(0, Math.min(n - 1, Math.round(i)));
    sc.scrollTo({ left: i * SP, behavior: smooth && !reduced ? 'smooth' : 'auto' });
  };

  // ---- Maus (Windows): ziehen; Finger scrollen nativ ----
  let drag = null;
  sc.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, sl: sc.scrollLeft, moved: false, vx: 0, lx: e.clientX, lt: performance.now() };
  });
  sc.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 6) { drag.moved = true; root.classList.add('drag'); try { sc.setPointerCapture(e.pointerId); } catch {} }
    if (!drag.moved) return;
    const now = performance.now(); drag.vx = (e.clientX - drag.lx) / Math.max(1, now - drag.lt); drag.lx = e.clientX; drag.lt = now;
    sc.scrollLeft = drag.sl - dx;
  });
  const mEnd = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (d.moved) { root.classList.remove('drag'); goTo(posNow() - d.vx * 3.2); sc._noClick = performance.now(); }
  };
  sc.addEventListener('pointerup', mEnd); sc.addEventListener('pointercancel', mEnd);
  // Tipp: Mitte öffnet, Nachbar springt in die Mitte. Ein Tipp, der nur den Schwung stoppt, zählt nicht.
  // Geöffnet wird nur, wenn der Cover-Flow wirklich ruht (eingerastet, kein Schwung) und genau die
  // Karte in der Mitte angetippt wurde – die Mitte wird dafür frisch aus der Scroll-Lage bestimmt.
  let downAt = 0, downPos = 0, touching = false;
  sc.addEventListener('pointerdown', () => { downAt = performance.now(); downPos = posNow(); }, { capture: true });
  sc.addEventListener('touchstart', () => { touching = true; }, { passive: true });
  const tEnd = () => { touching = false; settleHd(); };
  sc.addEventListener('touchend', tEnd, { passive: true }); sc.addEventListener('touchcancel', tEnd, { passive: true });
  root.addEventListener('click', e => {
    const c = e.target.closest('.cf-card'); if (!c) return;
    const p = posNow(), mid = Math.round(p);
    const moving = Math.abs(p - mid) > 0.04 || Math.abs(p - downPos) > 0.04;
    if (moving || downAt - lastScroll < 220 || performance.now() - (sc._noClick || 0) < 300) return;
    if (mid !== focus) setFocus(mid);
    const i = +c.dataset.i;
    if (i === mid) opt.onOpen?.(i); else { haptic(); goTo(i); }
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') { goTo(focus + 1); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { goTo(focus - 1); e.preventDefault(); }
    if (e.key === 'Enter') opt.onOpen?.(focus);
  });
  dots.addEventListener('click', e => { const k = dotEls.indexOf(e.target); if (k >= 0) goTo(k); });

  const ro = new ResizeObserver(() => {
    const f = Math.max(0, focus); measure(); sc.scrollLeft = f * SP; if (!SDA) placeJS(); else order();
  });
  ro.observe(root);
  measure();
  const start = Math.max(0, Math.min(n - 1, opt.start || 0));
  sc.scrollLeft = start * SP; setFocus(start); if (!SDA) placeJS(); else order();
  setTimeout(loadHd, 700);                                   // nach dem Auftritt
  // Auftritt: Karten fächern sich aus der Mitte auf
  if (!reduced && n > 1) {
    const from = Math.min(n - 1, start + 1.4);
    sc.style.scrollSnapType = 'none'; sc.scrollLeft = from * SP; if (!SDA) placeJS(); else order();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (dead) return;
      sc.scrollTo({ left: start * SP, behavior: 'smooth' });
      setTimeout(() => { if (!dead) sc.style.scrollSnapType = ''; }, 650);
    }));
  }

  return {
    goTo: i => goTo(i),
    get index() { return focus; },
    destroy() { dead = true; cancelAnimationFrame(raf); clearTimeout(hdT); ro.disconnect(); host.innerHTML = ''; },
  };
}
