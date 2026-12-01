// ================= Pull-to-Scan: Neon-Gummiband-Kamera-Zug unter „Dateien“ =================
// Steht die Dateiliste ganz oben (scrollTop ≤ 0) und zieht man senkrecht nach unten, spannt sich
// ein leuchtendes Koralle-Gummiband von Rand zu Rand. Seine Mitte wird wie Kaugummi zum Finger
// gezogen: ein Trichter (quadratische Bézier-Kurven „Q“), in dessen Hals der Kamera-Kreis sitzt und
// Funken aufsteigen. Ab ≈ 90 px rastet der Kreis ein (Koralle, Impuls, Haptik). Loslassen →
// Lichtblitz + Blende öffnet sich über den Bildschirm → Dokumenten-Scanner. Sonst federt alles zurück.
// Pro Frame genau ein Zeichnen (rAF): Pfad-Attribute + transform/opacity, keine Layout-Abfragen.
//
// o = { list, head, host, icon, haptic, scan(), blocked() → true wenn ein Dialog o. Ä. offen ist }
import { spring, reducedMotion } from './fx.js';

const THRESHOLD = 90;   // Zugstrecke (gedämpft) zum Einrasten
const RELEASE = 82;     // darunter löst sich der Zustand wieder (Hysterese gegen Flattern)
const MAX = 260;        // Gummiband-Grenze
const SLOP = 8;         // ab hier wird zwischen waagrecht und senkrecht entschieden
const HOLD_MS = 400;    // länger gedrückt = Halten-zum-Verschieben, kein Zug
const SPARKS = 16;
const CAM_R = 22;

const rubber = dy => MAX * (1 - Math.exp(-dy / (MAX * 1.1)));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const f1 = v => v.toFixed(1);
const NS = 'http://www.w3.org/2000/svg';

export function initPullScan(o) {
  const { list, head, host } = o;
  const el = document.createElement('div');
  el.className = 'ps'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<svg class="ps-band">
      <defs>
        <linearGradient id="ps-fill" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stop-color="#ff5a4e" stop-opacity="0"/><stop offset=".55" stop-color="#ff5a4e" stop-opacity=".28"/><stop offset="1" stop-color="#ff6a4f" stop-opacity=".75"/>
        </linearGradient>
        <radialGradient id="ps-tip"><stop offset="0" stop-color="#ffd2c4" stop-opacity=".95"/><stop offset=".35" stop-color="#ff5a4e" stop-opacity=".6"/><stop offset="1" stop-color="#ff5a4e" stop-opacity="0"/></radialGradient>
      </defs>
      <path class="ps-fill"/><circle class="ps-tipglow" r="30"/>
      <path class="ps-halo"/><path class="ps-glow"/><path class="ps-core"/>
      <g class="ps-sparks"></g>
    </svg>
    <div class="ps-cam"><i class="ps-ring">${o.icon('camera')}</i></div><div class="ps-hint">Ziehen zum Scannen</div>`;
  host.appendChild(el);
  const svg = el.firstElementChild, fillGrad = svg.querySelector('#ps-fill');
  const fill = svg.querySelector('.ps-fill'), tipGlow = svg.querySelector('.ps-tipglow');
  const strokes = [...svg.querySelectorAll('.ps-halo, .ps-glow, .ps-core')];
  const sparkG = svg.querySelector('.ps-sparks');
  const sparks = Array.from({ length: SPARKS }, (_, i) => {
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('r', (0.9 + (i * 7 % 5) * 0.35).toFixed(2));
    sparkG.appendChild(c);
    return { c, seed: (i * 0.618034) % 1, sp: 0.55 + (i * 13 % 7) * 0.09, wob: i * 1.7 };
  });
  const cam = el.querySelector('.ps-cam'), ring = cam.firstElementChild, hint = el.querySelector('.ps-hint');

  // st: null | { x, y, t0, id, mode: 'wait' | 'pull' }
  let st = null, p = 0, armed = false, raf = 0, settle = 0, w = 0, y0 = 0, fx = 0, fy = 0, hostTop = 0;
  let moving = [], calm = false;

  const draw = now => {
    raf = 0;
    const y = Math.max(0, p), k = Math.min(1, y / THRESHOLD);
    // Inhalt (Kopfzeile + Liste) rutscht gedämpft mit, das Band liegt darüber
    const shift = p >= 0 ? 64 * (1 - Math.exp(-p / 120)) : p;
    const tf = shift ? `translate3d(0,${f1(shift)}px,0)` : '';
    for (const c of moving) c.style.transform = tf;

    // Geometrie: Anker an den Rändern (y0), Hals mit Kamera (camY), Spitze am Finger (tip)
    const cx = w / 2 + (clamp(fx, w * .2, w * .8) - w / 2) * 0.3 * k;
    const camY = y0 + 30 + y * 0.5;
    const hw = lerp(w * 0.34, CAM_R + 3, Math.pow(k, 1.6));                  // Halsbreite an der Kamera
    const base = camY + CAM_R + 6;
    const tip = Math.max(base, lerp(base, fy, k));                           // Scheitel dehnt sich zum Finger
    const tw = Math.min(hw * 0.92, lerp(hw * 0.92, 9, k));                   // Breite an der Spitze
    const neckY = Math.min(tip - tw, camY);
    const d = `M-8 ${f1(y0)} Q${f1(cx - hw)} ${f1(y0 + 2)} ${f1(cx - hw)} ${f1(neckY)}`
      + ` L${f1(cx - tw)} ${f1(tip - tw)} Q${f1(cx)} ${f1(tip + tw * 1.1)} ${f1(cx + tw)} ${f1(tip - tw)}`
      + ` L${f1(cx + hw)} ${f1(neckY)} Q${f1(cx + hw)} ${f1(y0 + 2)} ${f1(w + 8)} ${f1(y0)}`;
    for (const s of strokes) s.setAttribute('d', d);
    fill.setAttribute('d', d);
    fillGrad.setAttribute('y1', f1(camY - 10)); fillGrad.setAttribute('y2', f1(tip + tw));
    tipGlow.setAttribute('cx', f1(cx)); tipGlow.setAttribute('cy', f1(tip - tw * 0.3));
    tipGlow.style.opacity = (k * (armed ? 1 : 0.7)).toFixed(3);

    el.style.opacity = y > 0.5 ? Math.min(1, y / 22).toFixed(3) : '0';
    const s = 0.5 + 0.5 * k;
    cam.style.transform = `translate3d(${f1(cx - CAM_R)}px,${f1(camY - CAM_R)}px,0) scale(${s.toFixed(3)})`;
    cam.style.opacity = Math.min(1, k * 1.5).toFixed(3);
    hint.style.transform = `translate3d(calc(${f1(cx)}px - 50%),${f1(camY + CAM_R * s + 8)}px,0)`;
    hint.style.opacity = clamp((y - 55) / 30, 0, 1).toFixed(3);

    // Funken steigen im Hals von der Spitze zur Kamera auf
    const vis = calm ? 0 : clamp((y - 30) / 50, 0, 1) * (armed ? 1 : 0.65);
    sparkG.style.opacity = vis > 0 ? '1' : '0';
    if (vis > 0) {
      const t = (now || performance.now()) / 1000, len = tip - camY;
      for (const q of sparks) {
        const u = (q.seed + t * q.sp * (armed ? 1.6 : 1)) % 1;
        const half = lerp(tw, hw, u) * 0.7;
        q.c.setAttribute('cx', f1(cx + Math.sin(q.wob + t * 3.1) * half));
        q.c.setAttribute('cy', f1(tip - u * len));
        q.c.style.opacity = (vis * Math.sin(u * Math.PI) * (0.55 + 0.45 * Math.sin(q.wob * 3 + t * 11))).toFixed(3);
      }
      // Solange gezogen wird, laufen die Funken weiter – auch wenn der Finger ruht
      if (st?.mode === 'pull') frame();
    }
  };
  const frame = () => { if (!raf) raf = requestAnimationFrame(draw); };

  const setArmed = on => {
    if (armed === on) return;
    armed = on;
    el.classList.toggle('armed', on);
    hint.textContent = on ? 'Loslassen zum Scannen' : 'Ziehen zum Scannen';
    if (on) {
      o.haptic();
      if (!calm && ring.animate) ring.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(.95)' }, { transform: 'scale(1)' }], { duration: 340, easing: 'cubic-bezier(.3,1.4,.5,1)' });
    }
  };

  const begin = () => {
    cancelAnimationFrame(settle); settle = 0;
    calm = reducedMotion();
    w = host.clientWidth || innerWidth;
    y0 = Math.max(6, parseFloat(getComputedStyle(head).paddingTop) - 8);
    svg.setAttribute('viewBox', `0 0 ${w} ${host.clientHeight || innerHeight}`);
    host.classList.add('ps-on');
    // Inhalt verschieben, nicht die Liste selbst: sonst würde der schwebende „+“-Knopf (fixed) mitrutschen
    moving = [head, ...[...list.children].filter(c => !c.matches('.fl-fab'))];
    for (const c of moving) c.style.willChange = 'transform';
  };
  const finish = () => {
    cancelAnimationFrame(raf); raf = 0;
    p = 0; setArmed(false); draw();
    host.classList.remove('ps-on');
    for (const c of moving) c.style.willChange = '';
    moving = []; el.style.opacity = '0';
  };

  // Zurückfedern: gedämpfte Feder per rAF – das Band schnalzt zurück, die Spitze folgt nach oben
  const springBack = (fast = false) => {
    const from = p, fyFrom = fy;
    if (calm || from <= 0.5) return finish();
    const sp = spring(fast ? { stiffness: 560, damping: 30 } : { stiffness: 330, damping: 20 });
    const t0 = performance.now();
    const step = now => {
      const t = (now - t0) / 1000;
      if (t >= sp.dur) { settle = 0; return finish(); }
      p = Math.max(-10, from * (1 - sp.at(t)));
      fy = lerp(y0, fyFrom, Math.max(0, p) / from);
      if (p < RELEASE) setArmed(false);
      draw(now);
      settle = requestAnimationFrame(step);
    };
    settle = requestAnimationFrame(step);
  };

  // Auslösen: Lichtblitz am Kamera-Kreis, dann öffnet sich eine Blende über den ganzen Bildschirm
  const fire = () => {
    if (calm) return;
    const r = cam.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const R = Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy)) + 20;
    const burst = document.createElement('div');
    burst.className = 'ps-burst';
    burst.style.cssText = `left:${cx}px;top:${cy}px`;
    const iris = document.createElement('div');
    iris.className = 'ps-iris';
    iris.style.cssText = `--x:${cx}px;--y:${cy}px;--r:${R}px`;
    iris.innerHTML = `<span class="ps-shutter">${shutterSvg()}</span>`;
    // Leuchtring liegt außerhalb der Blende, sonst würde clip-path ihn an der Kante abschneiden
    const ringEl = document.createElement('i');
    ringEl.className = 'ps-iris-ring';
    // Ring wandert vom Kamera-Kreis in die Bildschirmmitte und bleibt dort als großer Leuchtkreis stehen
    const mx = innerWidth / 2, my = innerHeight / 2, dx = cx - mx, dy = cy - my;
    ringEl.style.cssText = `--x:${mx}px;--y:${my}px;--r:${Math.round(innerWidth * 0.58)}px`;
    document.body.append(iris, ringEl, burst);
    burst.animate([
      { transform: 'translate(-50%,-50%) scale(.2) rotate(0deg)', opacity: 1 },
      { transform: 'translate(-50%,-50%) scale(1.5) rotate(25deg)', opacity: 1, offset: .35 },
      { transform: 'translate(-50%,-50%) scale(2.6) rotate(40deg)', opacity: 0 },
    ], { duration: 520, easing: 'cubic-bezier(.2,.7,.3,1)' }).finished.catch(() => {}).then(() => burst.remove());
    const ease = 'cubic-bezier(.55,0,.25,1)';
    iris.animate([{ clipPath: `circle(0px at ${cx}px ${cy}px)` }, { clipPath: `circle(${R}px at ${cx}px ${cy}px)` }], { duration: 560, delay: 140, easing: ease, fill: 'both' });
    ringEl.animate([{ transform: `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) scale(.03)`, opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: .9 }], { duration: 560, delay: 140, easing: ease, fill: 'both' });
    iris.querySelector('.ps-shutter').animate([{ transform: 'translate(-50%,-50%) scale(.5) rotate(-70deg)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1) rotate(0deg)', opacity: 1 }], { duration: 620, delay: 260, easing: 'cubic-bezier(.3,1.3,.5,1)', fill: 'both' });
    // Sobald der Scanner (oder die Scan-Ansicht) steht – spätestens nach 1,8 s – sanft ausblenden
    let done = false;
    const t0 = performance.now(), later = () => setTimeout(off, Math.max(320, 820 - (performance.now() - t0)));
    const off = () => {
      if (done) return; done = true; mo.disconnect(); clearTimeout(tm);
      for (const x of [iris, ringEl]) x.animate([{ opacity: getComputedStyle(x).opacity }, { opacity: 0 }], { duration: 260, easing: 'ease-out', fill: 'forwards' }).finished.catch(() => {}).then(() => x.remove());
    };
    const mo = new MutationObserver(() => { if (document.querySelector('.cam-wrap, .rv-wrap')) later(); });
    mo.observe(document.body, { childList: true });
    const tm = setTimeout(off, 1800);
  };

  const canStart = () => document.body.dataset.tab === 'files' && list.scrollTop <= 0 && !o.blocked();

  list.addEventListener('touchstart', e => {
    if (e.touches.length > 1) { if (st?.mode === 'pull') { st = null; springBack(); } else st = null; return; }
    if (settle || !canStart()) { st = null; return; }
    const t = e.changedTouches[0];
    st = { x: t.clientX, y: t.clientY, t0: performance.now(), id: t.identifier, mode: 'wait' };
  }, { passive: true });

  list.addEventListener('touchmove', e => {
    if (!st) return;
    const t = [...e.changedTouches].find(x => x.identifier === st.id); if (!t) return;
    const dx = t.clientX - st.x, dy = t.clientY - st.y;
    if (st.mode === 'wait') {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) {
        // iOS übernimmt sonst schon die ersten Pixel als Overscroll-Bounce – danach ließe sich
        // die Geste nicht mehr abfangen. Nur bei klar senkrechtem Abwärtszug ganz oben.
        if (dy > 1 && dy >= Math.abs(dx) * 1.3 && list.scrollTop <= 0 && !e.defaultPrevented && e.cancelable) e.preventDefault();
        return;
      }
      // Nur senkrecht nach unten, ganz oben, nicht während Halten-zum-Verschieben, kein Dialog
      if (e.defaultPrevented || dy <= 0 || dy < Math.abs(dx) * 1.3 || performance.now() - st.t0 > HOLD_MS || !canStart()) { st = null; return; }
      st.mode = 'pull'; st.y = t.clientY - SLOP; // ohne Sprung am Anfang
      hostTop = host.getBoundingClientRect().top;
      begin();
    }
    if (e.cancelable) e.preventDefault();                 // kein natives Overscroll/Scrollen
    p = rubber(Math.max(0, t.clientY - st.y));
    fx = t.clientX; fy = t.clientY - hostTop;
    if (p >= THRESHOLD) setArmed(true); else if (p < RELEASE) setArmed(false);
    frame();
  }, { passive: false });

  const end = (e, cancel) => {
    if (!st) return;
    if (e && ![...e.changedTouches].some(x => x.identifier === st.id)) return;
    const was = st.mode; st = null;
    if (was !== 'pull') return;
    cancelAnimationFrame(raf); raf = 0;
    if (armed && !cancel && !o.blocked()) {
      o.haptic();
      fire();
      springBack(true);                                     // Band zieht sich zusammen
      try { o.scan(); } catch (err) { console.error(err); } // noch im Nutzer-Gestus → Kamera darf starten
    } else springBack();
  };
  list.addEventListener('touchend', e => end(e, false));
  list.addEventListener('touchcancel', e => end(e, true));
}

// Blenden-Symbol (6 Lamellen)
function shutterSvg() {
  let l = '';
  for (let i = 0; i < 6; i++) {
    // Sehne vom Kreis aus, leicht verdreht → die sechs Sehnen bilden die typische Blende
    const a = i * Math.PI / 3, b = a + Math.PI * 0.78, len = -38 * Math.cos(b - a);
    const x1 = 24 + 19 * Math.cos(a), y1 = 24 + 19 * Math.sin(a);
    l += `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${(x1 + len * Math.cos(b)).toFixed(2)}" y2="${(y1 + len * Math.sin(b)).toFixed(2)}"/>`;
  }
  return `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="19"/>${l}</svg>`;
}
