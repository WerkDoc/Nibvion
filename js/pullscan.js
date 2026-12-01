// ================= Pull-to-Scan: Gummiband-Kamera-Zug unter „Dateien“ =================
// Steht die Dateiliste ganz oben (scrollTop ≤ 0) und zieht man senkrecht nach unten, gleitet
// die Liste gedämpft nach unten. Darüber spannt sich ein korallfarbenes Gummiband (SVG-Pfad mit
// quadratischer Bézier-Kurve), an dessen Scheitel ein Kamera-Kreis mitwächst. Ab ≈ 90 px rastet
// er ein (Koralle, Impuls, Haptik) → loslassen öffnet den Dokumenten-Scanner, sonst federt alles
// zurück. Zeichnen läuft gebündelt pro Frame (rAF), nur transform/opacity + ein Pfad-Attribut.
//
// o = { list, host, icon, haptic, scan(), blocked() → true wenn ein Dialog o. Ä. offen ist }
import { spring, reducedMotion } from './fx.js';

const THRESHOLD = 90;   // Zugstrecke (gedämpft) zum Einrasten
const RELEASE = 82;     // darunter löst sich der Zustand wieder (Hysterese gegen Flattern)
const MAX = 190;        // Gummiband-Grenze: so weit lässt sich höchstens ziehen
const SLOP = 8;         // ab hier wird zwischen waagrecht und senkrecht entschieden
const HOLD_MS = 400;    // länger gedrückt = Halten-zum-Verschieben, kein Zug

// Gedämpfter Widerstand: anfangs fast 1:1, dann immer zäher bis MAX
const rubber = dy => MAX * (1 - Math.exp(-dy / (MAX * 1.15)));

export function initPullScan(o) {
  const { list, host } = o;
  const el = document.createElement('div');
  el.className = 'ps'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<svg class="ps-band" preserveAspectRatio="none"><path class="ps-glow"/><path class="ps-line"/></svg>
    <div class="ps-cam"><i class="ps-ring">${o.icon('camera')}</i></div><div class="ps-hint">Ziehen zum Scannen</div>`;
  host.insertBefore(el, list);
  const svg = el.firstElementChild, glow = svg.children[0], line = svg.children[1];
  const cam = el.querySelector('.ps-cam'), ring = cam.firstElementChild, hint = el.querySelector('.ps-hint');

  // st: null | { x, y, t0, id, mode: 'wait' | 'pull' }
  let st = null, p = 0, armed = false, raf = 0, settle = 0, w = 0, moving = [];

  const draw = () => {
    raf = 0;
    const y = Math.max(0, p);
    const tf = p ? `translate3d(0,${p.toFixed(2)}px,0)` : '';
    for (const c of moving) c.style.transform = tf;
    // Bézier: Endpunkte an den Rändern, Kontrollpunkt bei 2·apex → Scheitel liegt exakt bei apex
    const apex = y * 0.5;
    const d = `M0 0 Q${(w / 2).toFixed(1)} ${(apex * 2).toFixed(2)} ${w} 0`;
    line.setAttribute('d', d); glow.setAttribute('d', d);
    const k = Math.min(1, y / THRESHOLD);
    el.style.opacity = y > 0.5 ? Math.min(1, y / 24).toFixed(3) : '0';
    const s = 0.42 + 0.58 * k;
    cam.style.transform = `translate3d(-50%,${(apex - 22).toFixed(2)}px,0) scale(${s.toFixed(3)})`;
    cam.style.opacity = Math.min(1, k * 1.4).toFixed(3);
    hint.style.transform = `translate3d(-50%,${(apex + 22 * s + 6).toFixed(2)}px,0)`;
    hint.style.opacity = Math.max(0, Math.min(1, (y - 62) / 26)).toFixed(3);
  };
  const frame = () => { if (!raf) raf = requestAnimationFrame(draw); };

  const setArmed = on => {
    if (armed === on) return;
    armed = on;
    el.classList.toggle('armed', on);
    hint.textContent = on ? 'Loslassen zum Scannen' : 'Ziehen zum Scannen';
    if (on) {
      o.haptic();
      if (!reducedMotion() && ring.animate) ring.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(.96)' }, { transform: 'scale(1)' }], { duration: 320, easing: 'cubic-bezier(.3,1.4,.5,1)' });
    }
  };

  const begin = () => {
    cancelAnimationFrame(settle); settle = 0;
    w = host.clientWidth || innerWidth;
    svg.setAttribute('viewBox', `0 0 ${w} ${MAX}`);
    el.style.top = list.offsetTop + 'px';
    host.classList.add('ps-on');
    // Inhalt verschieben, nicht die Liste selbst: sonst würde der schwebende „+“-Knopf (fixed) mitrutschen
    moving = [...list.children].filter(c => !c.matches('.fl-fab'));
    for (const c of moving) c.style.willChange = 'transform';
  };
  const finish = () => {
    p = 0; setArmed(false); draw();
    host.classList.remove('ps-on');
    for (const c of moving) c.style.willChange = '';
    moving = []; el.style.opacity = '0';
  };

  // Zurückfedern: gedämpfte Feder per rAF (leichtes Überschwingen über den Rand hinaus)
  const springBack = (fast = false) => {
    const from = p;
    if (reducedMotion() || from <= 0.5) return finish();
    const sp = spring(fast ? { stiffness: 520, damping: 30 } : { stiffness: 330, damping: 21 });
    const t0 = performance.now();
    const step = now => {
      const t = (now - t0) / 1000;
      if (t >= sp.dur) { settle = 0; return finish(); }
      p = Math.max(-8, from * (1 - sp.at(t)));
      if (p < RELEASE) setArmed(false);
      draw();
      settle = requestAnimationFrame(step);
    };
    settle = requestAnimationFrame(step);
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
      begin();
    }
    if (e.cancelable) e.preventDefault();                 // kein natives Overscroll/Scrollen
    p = rubber(Math.max(0, t.clientY - st.y));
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
      // Auslösen: Band schnalzt kurz zusammen, Scanner öffnet sofort (noch im Nutzer-Gestus)
      o.haptic();
      springBack(true);
      try { o.scan(); } catch (err) { console.error(err); }
    } else springBack();
  };
  list.addEventListener('touchend', e => end(e, false));
  list.addEventListener('touchcancel', e => end(e, true));
}
