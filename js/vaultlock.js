// ================= Kinetische Tresor-Entsperrung =================
// Zweiteiliges Vektor-Schloss (Körper + beweglicher Bügel) für PIN- und Passwort-Dialog.
// • progress(p): Bügel hebt sich stufenweise (0 … 1) • tick(el): Feder-Puls eines PIN-Punkts / Felds
// • success(): Bügel schnappt in 280 ms auf + Radial-Glow • fail(...ziele): iOS-Schütteln + Aufblitzen
// Nur transform/opacity → läuft auf der GPU (60 FPS). prefers-reduced-motion: nur Farbe/Deckkraft.
import { haptic } from './ui.js';
import { reducedMotion } from './fx.js';

export const lockSvg = () => `<span class="vl" data-vl>
  <svg class="vl-svg" viewBox="0 0 48 56" aria-hidden="true">
    <path class="vl-shackle" d="M15 27V17.5a9 9 0 0 1 18 0V27" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>
    <g class="vl-body">
      <rect x="7" y="24" width="34" height="27" rx="7" fill="currentColor"/>
      <path class="vl-key" d="M24 33.2a3.3 3.3 0 0 1 1.7 6.1V43a1.7 1.7 0 0 1-3.4 0v-3.7a3.3 3.3 0 0 1 1.7-6.1z"/>
    </g>
  </svg></span>`;

/** Neustart einer CSS-Animation – auch bei mehrfachen Fehlern hintereinander (Reflow-Reset) */
export function replay(el, cls) {
  if (!el) return;
  el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
}

const ended = (el, ms) => new Promise(r => {
  let t;
  const fin = e => { if (e && e.target !== el) return; clearTimeout(t); el.removeEventListener('animationend', fin); r(); };
  el.addEventListener('animationend', fin); t = setTimeout(fin, ms + 80);
});

/** Steuerung für das Schloss in host (Element mit [data-vl]) */
export function vaultLock(host) {
  const vl = host.querySelector('[data-vl]');
  const box = vl?.closest('.pin-lock') || vl;
  let p = 0;
  const api = {
    /** Bügel stufenweise anheben (0 … 1) */
    progress(v) {
      v = Math.max(0, Math.min(1, v));
      if (!vl || v === p) return;
      const up = v > p; p = v;
      vl.style.setProperty('--vl-p', v.toFixed(3));
      if (up) replay(vl, 'tick');
    },
    /** Feder-Puls eines eingegebenen Punkts/Felds */
    tick(el) { replay(el, 'vl-pop'); haptic(); },
    busy(on) { vl?.classList.toggle('busy', !!on); },
    /** Richtige Eingabe: Bügel schnappt auf (bzw. zu beim Festlegen) + Glow. → Promise */
    async success({ shut = false } = {}) {
      if (!vl) return;
      vl.classList.remove('busy', 'tick');
      vl.classList.add(shut ? 'shut' : 'open');
      replay(box, 'vl-glow');
      haptic();
      await new Promise(r => setTimeout(r, reducedMotion() ? 160 : 300));
    },
    /** Falsche Eingabe: Schütteln + Aufblitzen in Koralle/Rot, danach sauber zurücksetzen. → Promise */
    async fail(...targets) {
      haptic(); setTimeout(haptic, 110);
      try { navigator.vibrate?.([14, 70, 14]); } catch {}
      vl?.classList.remove('busy', 'open', 'shut');
      const els = [box, ...targets].filter(Boolean);
      els.forEach(el => replay(el, 'vl-shake'));
      await Promise.all(els.map(el => ended(el, 460)));
      els.forEach(el => el.classList.remove('vl-shake'));
      api.progress(0);
    },
  };
  return api;
}
