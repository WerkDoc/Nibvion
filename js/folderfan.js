// ================= Ordner-Fächer (Live-Folder-Fan) =================
// Ordner in „Dateien“ lange drücken (≈ 320 ms) → bis zu 4 Dokument-Vorschauen fächern sich wie Spielkarten
// mit Federanimation über dem Ordner auf. Tipp auf eine Karte öffnet das PDF, Tipp daneben schließt weich.
// Animiert wird nur transform/opacity per Web Animations API (läuft auf dem Compositor → 60 FPS).
import { haptic, esc, toast } from './ui.js';
import { springFrames, reducedMotion } from './fx.js';
import { icon } from './icons.js';

const HOLD = 320, SLOP = 8, CW = 66, CH = 88, R = 86;
let live = null;                     // aktuell offener Fächer

export function closeFan(soft = true) { live?.close(soft); }

/** Fächer am Ordnerfeld öffnen. */
function openFan(anchor, docs, { openDoc }) {
  closeFan(false);
  const rm = reducedMotion();
  const rect = anchor.getBoundingClientRect();
  const W = innerWidth, up = rect.top > R + CH * 0.7 + 70;
  const cx = Math.min(Math.max(rect.left + rect.width / 2, CW + 40), W - CW - 40);
  const cy = up ? rect.top + rect.height * 0.35 : rect.bottom - rect.height * 0.35;
  const n = docs.length, spread = n === 1 ? 0 : Math.min(26 * (n - 1), 72);

  const root = document.createElement('div');
  root.className = 'ff-root';
  root.innerHTML = `<div class="ff-scrim"></div>` + docs.map((d, i) => {
    const th = n === 1 ? 0 : -spread / 2 + (spread / (n - 1)) * i;
    return `<button class="ff-card" data-i="${i}" aria-label="${esc(d.name)} öffnen" title="${esc(d.name)}"
      style="left:${cx - CW / 2}px;top:${cy - CH / 2}px;background-image:url('${d.thumb || ''}');z-index:${i + 1}">
      <span class="ff-name">${esc(d.name.replace(/\.pdf$/i, ''))}</span></button>`;
  }).join('');
  document.body.append(root);

  const cards = [...root.querySelectorAll('.ff-card')];
  const pose = cards.map((_, i) => {
    const th = n === 1 ? 0 : -spread / 2 + (spread / (n - 1)) * i, a = th * Math.PI / 180;
    return { x: Math.sin(a) * R, y: (up ? -1 : 1) * Math.cos(a) * R * 0.92, r: up ? th : -th };
  });
  const tf = (p, k, s) => `translate3d(${p.x * k}px, ${p.y * k}px, 0) rotate(${p.r * k}deg) scale(${0.55 + 0.45 * s})`;
  const state = { open: true, pressing: true, releasedAt: performance.now(), anims: [] };

  cards.forEach((c, i) => {
    const p = pose[i];
    c.style.transform = tf(p, 1, 1);
    c.style.transformOrigin = '50% 50%';
    if (!rm) {
      const sp = springFrames({ stiffness: 260, damping: 17 }, v => ({ transform: tf(p, v, Math.min(v, 1.06)) }));
      const a = c.animate(sp.frames, { duration: Math.min(sp.ms, 900), delay: i * 45, easing: 'linear', fill: 'backwards' });
      state.anims.push(a);
      c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: i * 45, fill: 'backwards' });
    }
    c.onclick = e => {
      e.stopPropagation();
      // Klick vom Loslassen des Long-Press ignorieren
      if (state.pressing || performance.now() - state.releasedAt < 420) return;
      haptic(); live?.close(false); openDoc(docs[i].id);
    };
  });
  root.querySelector('.ff-scrim').animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: rm ? 0 : 200, fill: 'backwards' });
  const scrim = root.querySelector('.ff-scrim');
  const dismiss = e => { e.preventDefault?.(); if (state.pressing || performance.now() - state.releasedAt < 420) return; live?.close(true); };
  scrim.onclick = dismiss; scrim.oncontextmenu = e => e.preventDefault();
  const onKey = e => { if (e.key === 'Escape') live?.close(true); };
  addEventListener('keydown', onKey);
  const onScroll = () => live?.close(false);
  addEventListener('scroll', onScroll, { capture: true, passive: true });

  live = {
    state,
    close(soft = true) {
      if (!state.open) return; state.open = false; if (live?.state === state) live = null;
      removeEventListener('keydown', onKey); removeEventListener('scroll', onScroll, true);
      if (!soft || rm) { root.remove(); return; }
      state.anims.forEach(a => a.cancel());
      cards.forEach((c, i) => c.animate([{ transform: tf(pose[i], 1, 1), opacity: 1 }, { transform: tf(pose[i], 0, 0), opacity: 0 }],
        { duration: 220, delay: (n - 1 - i) * 25, easing: 'cubic-bezier(.4,0,.8,.4)', fill: 'forwards' }));
      scrim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' });
      setTimeout(() => root.remove(), 260 + n * 25);
    },
  };
  return live;
}

/**
 * Long-Press-Fächer an eine Ordnerzeile hängen.
 * opts: { anchor: Element, locked: () => boolean, getDocs: () => Promise<doc[]>, openDoc: id => void }
 * Rückgabe: Funktion „Fächer gerade aktiv/gerade losgelassen?“ (zum Unterdrücken des Folge-Klicks)
 */
export function bindFolderFan(row, { anchor, locked, getDocs, openDoc }) {
  let t = null, sx = 0, sy = 0, pid = null, fired = false, busy = false;
  const cancel = () => { clearTimeout(t); t = null; };
  const clickGuard = e => { if (fired) { e.stopPropagation(); e.preventDefault(); } };
  row.addEventListener('click', clickGuard, true);
  row.addEventListener('contextmenu', e => e.preventDefault());

  row.addEventListener('pointerdown', e => {
    if (e.button || e.target.closest('[data-fmore]')) return;
    fired = false; sx = e.clientX; sy = e.clientY; pid = e.pointerId; cancel();
    t = setTimeout(async () => {
      t = null; if (busy) return; busy = true;
      try {
        if (locked()) { fired = true; denyFeedback(row); return; }
        const docs = await getDocs();
        if (pid === null) return;                         // Finger schon weg / abgebrochen
        if (!docs.length) { fired = true; haptic(); toast('Ordner ist leer'); return; }
        fired = true; haptic();
        const f = openFan(anchor, docs, { openDoc });
        row.classList.add('ff-hold');
        f.state.row = row;
      } finally { busy = false; }
    }, HOLD);
  });
  row.addEventListener('pointermove', e => {
    if (e.pointerId !== pid || !t) return;
    if (Math.hypot(e.clientX - sx, e.clientY - sy) > SLOP) cancel();
  });
  const up = () => {
    cancel(); pid = null;
    row.classList.remove('ff-hold');
    if (live) { live.state.pressing = false; live.state.releasedAt = performance.now(); }
    if (fired) setTimeout(() => { fired = false; }, 450);   // Folge-Klick schlucken
  };
  row.addEventListener('pointerup', up);
  row.addEventListener('pointercancel', () => { cancel(); pid = null; row.classList.remove('ff-hold'); if (live) { live.state.pressing = false; live.state.releasedAt = performance.now(); } if (!live) fired = false; });
  row.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') cancel(); });
}

// Gesperrt: dezentes Schloss-Feedback, kein Fächer
function denyFeedback(row) {
  haptic();
  const lk = row.querySelector('.fl-lock'); if (!lk) return;
  lk.classList.remove('ff-deny'); void lk.offsetWidth; lk.classList.add('ff-deny');
  setTimeout(() => lk.classList.remove('ff-deny'), 700);
}
