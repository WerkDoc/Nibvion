// ================= 3D-Plastikkarte zum Wenden (Ausweise, Führerschein, Bankkarte …) =================
// Schwebende Karte im Scheckkartenformat (85,6 × 54 mm → 1,585 : 1; Reisepass-Datenseite 1,42 : 1)
// mit runden Ecken, Lichtkante und tiefem Schatten. Vorderseite = Seite 1, Rückseite = Seite 2
// (backface-visibility: hidden). Antippen oder waagerecht wischen wendet die Karte mit einer
// knackigen Feder (rotateY 180°). Finger über der Karte bzw. Neigen des iPhones kippt sie in 3D,
// dazu gleitet ein irisierendes Sicherheits-Hologramm über die Oberfläche.
// Privatsphäre: vorberechnetes, weichgezeichnetes Bild + Milchglas werden per opacity überblendet
// (kein Live-Blur → GPU). Eine Feder für Neigung + Wenden, rAF stoppt, sobald alles ruht.
// Bei „Bewegung reduzieren“: Wenden ohne Animation, keine Neigung.
//
// idCard3D(host, { front, back, ratio, hidden, onZoom(side) }) → { setHidden(b), setImages(front, back), destroy(), el }

import { icon } from './icons.js';
import { haptic, reducedMotion } from './ui.js';

const TILT = 13;              // maximale Neigung (Grad)
let gyroAllowed = null;

// Weichgezeichnete Fassung für den Privatsphäre-Modus (klein rechnen + hochskalieren = Blur, überall verfügbar)
function blurred(url) {
  return new Promise(res => {
    if (!url) return res('');
    const im = new Image();
    im.onload = () => {
      try {
        const s = document.createElement('canvas'); s.width = 28; s.height = Math.max(8, Math.round(28 * im.naturalHeight / im.naturalWidth));
        const sx = s.getContext('2d'); sx.imageSmoothingQuality = 'high'; sx.drawImage(im, 0, 0, s.width, s.height);
        const b = document.createElement('canvas'); b.width = 420; b.height = Math.round(420 * s.height / s.width);
        const bx = b.getContext('2d'); bx.imageSmoothingEnabled = true; bx.imageSmoothingQuality = 'high'; bx.drawImage(s, 0, 0, b.width, b.height);
        res(b.toDataURL('image/jpeg', 0.7));
      } catch { res(''); }
    };
    im.onerror = () => res('');
    im.src = url;
  });
}

const EMBLEM = `<svg class="c3-emb" viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="c3g" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#7ff7ff"/><stop offset=".3" stop-color="#ff8af1"/><stop offset=".6" stop-color="#ffe680"/><stop offset="1" stop-color="#8affb0"/></linearGradient></defs>
  <g fill="none" stroke="url(#c3g)" stroke-width="1.3">${Array.from({ length: 12 }, (_, i) => `<ellipse cx="50" cy="50" rx="44" ry="17" transform="rotate(${i * 15} 50 50)"/>`).join('')}
  <circle cx="50" cy="50" r="46"/><circle cx="50" cy="50" r="24"/></g>
  <path d="M50 34l4.4 9 9.9 1.4-7.2 7 1.7 9.8-8.8-4.6-8.8 4.6 1.7-9.8-7.2-7 9.9-1.4z" fill="url(#c3g)" opacity=".9"/></svg>`;

export function idCard3D(host, { front = '', back = '', ratio = 1.585, hidden = false, onZoom } = {}) {
  const still = reducedMotion();
  const el = document.createElement('div');
  el.className = 'c3 no-swipe' + (hidden ? ' priv' : '');
  el.innerHTML = `
    <div class="c3-stage" style="--ar:${ratio}">
      <div class="c3-shadow"></div>
      <div class="c3-tilt"><div class="c3-flip">
        ${['front', 'back'].map(f => `<div class="c3-face ${f}">
          <img class="c3-img" alt="" draggable="false"><img class="c3-blur" alt="" draggable="false">
          ${f === 'back' ? `<div class="c3-noback">${icon('card')}<span>Keine Rückseite gespeichert</span></div>` : ''}
          <div class="c3-holo"><i class="c3-rain"></i>${EMBLEM}</div>
          <div class="c3-glare"></div>
          <div class="c3-frost">${icon('eyeOff')}<span>Verborgen</span></div>
          <div class="c3-edge"></div>
        </div>`).join('')}
      </div></div>
    </div>
    <div class="c3-ind">
      <span class="c3-dots"><i class="on"></i><i></i></span><b data-side>Vorderseite</b>
      <button class="c3-btn" data-flip aria-label="Karte wenden">${icon('swap')}<span>Wenden</span></button>
      ${onZoom ? `<button class="c3-btn" data-zoom aria-label="Groß anzeigen">${icon('fit')}</button>` : ''}
    </div>`;
  host.appendChild(el);
  const stage = el.querySelector('.c3-stage'), tilt = el.querySelector('.c3-tilt'), flip = el.querySelector('.c3-flip'), shadow = el.querySelector('.c3-shadow');
  const faces = [...el.querySelectorAll('.c3-face')];
  const holos = faces.map(f => f.querySelector('.c3-rain')), embs = faces.map(f => f.querySelector('.c3-emb')), glares = faces.map(f => f.querySelector('.c3-glare'));
  const sideLbl = el.querySelector('[data-side]'), dots = el.querySelectorAll('.c3-dots i');

  const setImages = async (f, b) => {
    const [ff, bb] = faces;
    if (f) { ff.querySelector('.c3-img').src = f; ff.classList.add('ready'); }
    bb.classList.toggle('empty', !b);
    if (b) { bb.querySelector('.c3-img').src = b; bb.classList.add('ready'); }
    const [bf, bbl] = await Promise.all([blurred(f), blurred(b)]);
    if (bf) ff.querySelector('.c3-blur').src = bf;
    if (bbl) bb.querySelector('.c3-blur').src = bbl;
  };
  setImages(front, back);

  // ---- Zustand (eine Feder für Neigung x/y und Wende-Winkel a) ----
  const S = { tx: 0, ty: 0, x: 0, y: 0, vx: 0, vy: 0, ta: 0, a: 0, va: 0, raf: 0, last: 0, dead: false, touch: false, gyro: null, base: null };
  const paint = () => {
    tilt.style.transform = `rotateX(${(-S.y * TILT).toFixed(2)}deg) rotateY(${(S.x * TILT).toFixed(2)}deg)`;
    flip.style.transform = `rotateY(${S.a.toFixed(2)}deg)`;
    const m = Math.min(1, Math.hypot(S.x, S.y)), side = Math.round(S.a / 180) % 2 ? -1 : 1;   // Rückseite: Spiegel der Lichtwanderung
    const hx = (S.x * side * 32).toFixed(1), hy = (S.y * 32).toFixed(1);
    holos.forEach(h => { h.style.transform = `translate3d(${hx}%,${hy}%,0) rotate(${(S.x * side * 12).toFixed(1)}deg)`; h.style.opacity = (0.18 + m * 0.55).toFixed(3); });
    embs.forEach(e => { e.style.opacity = (0.12 + m * 0.6).toFixed(3); e.style.transform = `translate3d(${(-S.x * side * 6).toFixed(1)}px,${(-S.y * 6).toFixed(1)}px,0)`; });
    glares.forEach(g => { g.style.transform = `translate3d(${(-S.x * side * 40).toFixed(1)}%,${(-S.y * 40).toFixed(1)}%,0)`; g.style.opacity = (0.15 + m * 0.55).toFixed(3); });
    shadow.style.transform = `translate3d(${(-S.x * 14).toFixed(1)}px,${(20 - S.y * 8).toFixed(1)}px,0) scale(${(0.9 - m * 0.04 - Math.abs(Math.sin(S.a * Math.PI / 180)) * 0.12).toFixed(3)})`;
  };
  // Neigung: weich (≈ kritisch gedämpft); Wenden: knackig mit leichtem Überschwingen
  const KT = 170, DT = 2 * Math.sqrt(KT) * 0.82, KF = 260, DF = 2 * Math.sqrt(KF) * 0.62;
  const step = now => {
    S.raf = 0; if (S.dead) return;
    const dt = Math.min(1 / 30, (now - (S.last || now)) / 1000 || 1 / 60); S.last = now;
    S.vx += ((S.tx - S.x) * KT - S.vx * DT) * dt; S.vy += ((S.ty - S.y) * KT - S.vy * DT) * dt;
    S.va += ((S.ta - S.a) * KF - S.va * DF) * dt;
    S.x += S.vx * dt; S.y += S.vy * dt; S.a += S.va * dt;
    paint();
    if (Math.abs(S.tx - S.x) + Math.abs(S.ty - S.y) + Math.abs(S.vx) + Math.abs(S.vy) + Math.abs(S.ta - S.a) / 90 + Math.abs(S.va) / 200 > 0.002) S.raf = requestAnimationFrame(step);
    else { S.x = S.tx; S.y = S.ty; S.a = S.ta; S.vx = S.vy = S.va = 0; S.last = 0; paint(); }
  };
  const kick = () => { if (!S.raf && !S.dead) { S.last = 0; S.raf = requestAnimationFrame(step); } };
  const target = (x, y) => { if (still) return; S.tx = Math.max(-1, Math.min(1, x)); S.ty = Math.max(-1, Math.min(1, y)); kick(); };

  const showBack = () => Math.round(S.ta / 180) % 2 !== 0;
  const updInd = () => {
    const b = showBack();
    sideLbl.textContent = b ? 'Rückseite' : 'Vorderseite';
    dots[0].classList.toggle('on', !b); dots[1].classList.toggle('on', b);
    el.classList.toggle('back', b);
  };
  const doFlip = (dir = 1) => {
    haptic();
    S.ta += 180 * dir;
    if (still) { S.a = S.ta; paint(); } else kick();
    updInd();
  };

  // ---- Finger: Kippen, Tippen = wenden, waagerecht wischen = wenden ----
  let g = null;
  const fromPointer = e => { const r = stage.getBoundingClientRect(); target(((e.clientX - r.left) / r.width - 0.5) * 2, ((e.clientY - r.top) / r.height - 0.5) * 2); };
  stage.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
    S.touch = true;
    try { stage.setPointerCapture(e.pointerId); } catch {}
    askGyro(); fromPointer(e);
  });
  stage.addEventListener('pointermove', e => {
    if (g && e.pointerId === g.id) { if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 8) g.moved = true; fromPointer(e); }
    else if (!g && e.pointerType === 'mouse') fromPointer(e);
  });
  const up = e => {
    if (!g || e.pointerId !== g.id) return;
    const d = g; g = null; S.touch = false;
    const dx = e.clientX - d.x, dy = e.clientY - d.y, dt = performance.now() - d.t;
    if (e.type !== 'pointercancel') {
      if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.3) doFlip(dx > 0 ? 1 : -1);
      else if (!d.moved && dt < 450) doFlip(1);
    }
    if (S.gyro) applyGyro(); else target(0, 0);
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !g) target(0, 0); });
  el.querySelector('[data-flip]').onclick = () => doFlip(1);
  el.querySelector('[data-zoom]')?.addEventListener('click', () => { haptic(); onZoom(showBack() ? 1 : 0); });

  // ---- Neigung des iPhones (DeviceOrientation; iOS fragt beim ersten Antippen) ----
  const applyGyro = () => {
    if (S.touch || !S.gyro || !S.base) return;
    target((S.gyro.g - S.base.g) / 20, (S.gyro.b - S.base.b) / 20);
  };
  const onOrient = e => {
    if (e.beta == null || e.gamma == null) return;
    S.gyro = { b: e.beta, g: e.gamma };
    if (!S.base) S.base = { ...S.gyro };
    S.base.b += (S.gyro.b - S.base.b) * 0.004; S.base.g += (S.gyro.g - S.base.g) * 0.004;
    applyGyro();
  };
  const startGyro = () => { if (!still && !S.dead && !S.listening) { S.listening = true; addEventListener('deviceorientation', onOrient); } };
  function askGyro() {
    const DOE = window.DeviceOrientationEvent;
    if (!DOE || gyroAllowed === false || still) return;
    if (gyroAllowed) return startGyro();
    if (typeof DOE.requestPermission === 'function') DOE.requestPermission().then(r => { gyroAllowed = r === 'granted'; if (gyroAllowed) startGyro(); }).catch(() => { gyroAllowed = false; });
    else { gyroAllowed = true; startGyro(); }
  }
  if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission !== 'function' && matchMedia('(pointer: coarse)').matches) { gyroAllowed = true; startGyro(); }
  else if (gyroAllowed) startGyro();

  // Begrüßung: kurz schwingen + Hologramm aufblitzen lassen
  if (!still) setTimeout(() => { if (!S.touch && !S.gyro) { S.vx = 3.4; S.vy = -2.4; kick(); } }, 420);
  paint();

  return {
    el,
    setImages,
    setHidden(h) { el.classList.toggle('priv', !!h); },
    destroy() { S.dead = true; cancelAnimationFrame(S.raf); if (S.listening) removeEventListener('deviceorientation', onOrient); el.remove(); },
  };
}
