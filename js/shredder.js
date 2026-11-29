// ================= Aktenvernichter-Animation =================
// Läuft vor dem endgültigen Löschen (ca. 1,2 s): Die Dokumentkarte wird oben in den Schlitz
// gezogen und fällt unten in 14 versetzten Papierstreifen heraus – dazu haptic()-Pulse und ein
// per Web Audio synthetisierter Schredder-Ton (Einstellung „Töne“, folgt dem Stumm-Schalter).
// Nur transform/opacity (Web Animations API) → GPU. prefers-reduced-motion: wird übersprungen.
// Antippen überspringt die Animation.
//
// shred({ thumb, name, count }) → Promise (erfüllt, wenn die Animation vorbei ist)

import { haptic, reducedMotion } from './ui.js';
import { settings } from './settings.js';

const STRIPS = 14;
const MS = 1200;

export async function shred({ thumb = '', name = '', count = 1 } = {}) {
  if (reducedMotion()) { haptic(); return; }
  const el = document.createElement('div');
  el.className = 'shr';
  el.setAttribute('role', 'status'); el.setAttribute('aria-label', `${name || 'Dokument'} wird vernichtet`);
  const bg = thumb ? `background-image:url('${thumb.replace(/'/g, '%27')}')` : '';
  el.innerHTML = `
    <div class="shr-box">
      <div class="shr-feed"><div class="shr-paper" style="${bg}">${thumb ? '' : '<i></i><i></i><i></i><i></i><i></i>'}${count > 1 ? `<b class="shr-n">${count}</b>` : ''}</div></div>
      <div class="shr-body"><span class="shr-slot"></span><span class="shr-led"></span><span class="shr-out"></span></div>
      <div class="shr-strips">${Array.from({ length: STRIPS }, (_, i) => `<span class="shr-s" style="--k:${i};${bg}"></span>`).join('')}</div>
      <div class="shr-bits">${Array.from({ length: 18 }, () => '<i></i>').join('')}</div>
    </div>
    <div class="shr-cap">${count > 1 ? `${count} Dokumente werden vernichtet …` : 'Wird vernichtet …'}</div>`;
  document.body.appendChild(el);

  const anims = [], A = (node, kf, o) => { const a = node.animate(kf, { fill: 'both', ...o }); anims.push(a); return a; };
  const ease = 'cubic-bezier(.45,0,.55,1)';
  A(el, [{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.86 }, { opacity: 0 }], { duration: MS + 250 });
  A(el.querySelector('.shr-led'), [{ opacity: .35 }, { opacity: 1 }, { opacity: .35 }], { duration: 160, iterations: 8, delay: 150 });
  // Papier wird eingezogen (von oben in den Schlitz)
  A(el.querySelector('.shr-paper'), [
    { transform: 'translateY(-26%) rotate(-1.5deg)' },
    { transform: 'translateY(0) rotate(0deg)', offset: 0.16, easing: ease },
    { transform: 'translateY(102%) rotate(0deg)', offset: 0.78 },
    { transform: 'translateY(102%)' },
  ], { duration: MS });
  // Gehäuse brummt leicht
  A(el.querySelector('.shr-body'), [{ transform: 'translate(0,0)' }, { transform: 'translate(.6px,-.5px)' }, { transform: 'translate(-.6px,.4px)' }, { transform: 'translate(0,0)' }], { duration: 70, iterations: 12, delay: 180 });
  // Streifen kommen unten heraus und fallen versetzt auseinander
  el.querySelectorAll('.shr-s').forEach((s, i) => {
    const off = (Math.sin(i * 2.3) * 0.5 + 0.5) * 70, sway = (i % 2 ? 1 : -1) * (2 + (i * 7) % 5), drift = (i - STRIPS / 2) * 1.6;
    A(s, [
      { transform: 'translateY(-100%) rotate(0deg)', opacity: 1 },
      { transform: 'translateY(-100%) rotate(0deg)', opacity: 1, offset: 0.2 },
      { transform: `translateY(-4%) translateX(${drift * 0.4}px) rotate(${sway * 0.3}deg)`, opacity: 1, offset: 0.78, easing: 'cubic-bezier(.3,.4,.4,1)' },
      { transform: `translateY(${55 + off * 0.4}%) translateX(${drift}px) rotate(${sway}deg)`, opacity: 0 },
    ], { duration: MS, delay: off, easing: 'linear' });
  });
  // Papierschnipsel
  el.querySelectorAll('.shr-bits i').forEach((b, i) => {
    const x = (Math.random() - 0.5) * 220, y = 60 + Math.random() * 150, r = Math.random() * 360;
    A(b, [{ transform: 'translate(0,0) rotate(0deg)', opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: `translate(${x}px,${y}px) rotate(${r}deg)`, opacity: 0 }], { duration: 650 + Math.random() * 350, delay: 330 + i * 28, easing: 'cubic-bezier(.2,.6,.4,1)' });
  });

  // Haptik synchron zum Einzug
  const pulses = [];
  for (let k = 0; k < 9; k++) pulses.push(setTimeout(haptic, 200 + k * 90));
  const snd = playShredSound();

  let skip;
  const skipped = new Promise(r => { skip = r; });
  el.addEventListener('pointerdown', () => skip(), { once: true });
  await Promise.race([new Promise(r => setTimeout(r, MS + 260)), skipped]);
  pulses.forEach(clearTimeout); snd?.stop();
  anims.forEach(a => { try { a.cancel(); } catch {} });
  el.remove();
}

// ---------- Ton: Motor-Brummen + rhythmisches Papier-Knistern (rein synthetisiert) ----------
let ac = null;
function playShredSound() {
  if (settings.get('sounds') === false) return null;
  try {
    // iOS: „ambient“ folgt dem Stumm-Schalter und unterbricht keine Musik
    if (navigator.audioSession) navigator.audioSession.type = 'ambient';
    ac ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
    const t0 = ac.currentTime + 0.02, dur = 1.0, start = t0 + 0.12;
    const out = ac.createGain(); out.gain.value = 0.55; out.connect(ac.destination);
    // Motor
    const m = ac.createOscillator(); m.type = 'sawtooth'; m.frequency.setValueAtTime(70, start); m.frequency.linearRampToValueAtTime(92, start + 0.15);
    const mf = ac.createBiquadFilter(); mf.type = 'lowpass'; mf.frequency.value = 380;
    const mg = ac.createGain(); mg.gain.setValueAtTime(0, start); mg.gain.linearRampToValueAtTime(0.09, start + 0.06); mg.gain.setValueAtTime(0.09, start + dur - 0.12); mg.gain.linearRampToValueAtTime(0, start + dur);
    m.connect(mf).connect(mg).connect(out); m.start(start); m.stop(start + dur + 0.05);
    // Papier: Rauschen, Bandpass, schnell zerhackt
    const len = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / ac.sampleRate, chop = 0.45 + 0.55 * Math.max(0, Math.sin(t * 2 * Math.PI * 26)) ** 3;
      d[i] = (Math.random() * 2 - 1) * chop;
    }
    const n = ac.createBufferSource(); n.buffer = buf;
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 0.8;
    const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900;
    const ng = ac.createGain(); ng.gain.setValueAtTime(0, start); ng.gain.linearRampToValueAtTime(0.16, start + 0.08); ng.gain.setValueAtTime(0.16, start + dur * 0.7); ng.gain.linearRampToValueAtTime(0, start + dur);
    n.connect(bp).connect(hp).connect(ng).connect(out); n.start(start);
    // Klick beim Anlaufen
    const c = ac.createOscillator(), cg = ac.createGain(); c.type = 'square'; c.frequency.value = 180;
    cg.gain.setValueAtTime(0.08, t0 + 0.1); cg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
    c.connect(cg).connect(out); c.start(t0 + 0.1); c.stop(t0 + 0.18);
    return { stop() { try { const t = ac.currentTime; out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t); out.gain.linearRampToValueAtTime(0, t + 0.08); } catch {} } };
  } catch { return null; }
}
