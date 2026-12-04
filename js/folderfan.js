// ================= Ordner-Fächer (Live-Folder-Fan) =================
// Ordner in „Dateien“ lange drücken (≈ 320 ms) → bis zu 10 Dokument-Vorschauen (gecachte Thumbnails) fächern sich als
// zentrierter Halbmond mit Federanimation auf; Finger ziehen hebt eine Karte an, Loslassen öffnet sie. Tipp auf eine Karte öffnet das PDF, Tipp daneben schließt weich.
// Animiert wird nur transform/opacity per Web Animations API (läuft auf dem Compositor → 60 FPS).
import { haptic, esc, toast } from './ui.js';
import { springFrames, reducedMotion } from './fx.js';
import { icon } from './icons.js';

const HOLD = 320, SLOP = 8, CW = 66, CH = 88, MAX = 10, STAG = 20;
let live = null;                     // aktuell offener Fächer

export function closeFan(soft = true) { live?.close(soft); }

/** Halbmond-Pose pro Karte: Winkel, Radius und Bogenhöhe hängen von der Kartenanzahl (1–10) ab. */
function layout(n, up) {
  const spread = n === 1 ? 0 : Math.min(26 * (n - 1), 84);       // 10 Karten: −42° … +42°
  const R = 86 + Math.max(0, n - 4) * 11;                        // mehr Karten → größerer Bogen
  const pose = Array.from({ length: n }, (_, i) => {
    const th = n === 1 ? 0 : -spread / 2 + (spread / (n - 1)) * i, a = th * Math.PI / 180;
    return { x: Math.sin(a) * R, y: (up ? -1 : 1) * Math.cos(a) * R * 0.92, r: up ? th : -th };
  });
  return { pose, R };
}

/** Fächer am Ordnerfeld öffnen. docs.more = Anzahl weiterer Dateien (letzte Karte wird zur „+X“-Karte). */
function openFan(anchor, docs, { openDoc, openMore }) {
  closeFan(false);
  const rm = reducedMotion();
  const rect = anchor.getBoundingClientRect();
  const n = Math.min(docs.length, MAX), more = docs.more || 0;
  const probe = layout(n, true).R;
  const up = rect.top > probe + CH * 0.7 + 70;
  const cx = innerWidth / 2;                                   // mittig im Viewport
  const cy = up ? rect.top + rect.height * 0.35 : rect.bottom - rect.height * 0.35;
  const { pose } = layout(n, up);

  const root = document.createElement('div');
  root.className = 'ff-root';
  root.innerHTML = `<div class="ff-scrim"></div><div class="ff-fan" style="top:${cy - CH / 2}px">` + docs.slice(0, n).map((d, i) => {
    const isMore = more > 0 && i === n - 1;
    return `<button class="ff-card${isMore ? ' ff-more' : ''}" data-i="${i}" aria-label="${isMore ? `+${more} weitere Dateien, Ordner öffnen` : esc(d.name) + ' öffnen'}" title="${esc(d.name)}"
      style="background-image:url('${d.thumb || ''}');z-index:${i + 1}">
      ${isMore ? `<span class="ff-plus">+${more}</span>` : `<span class="ff-name">${esc(d.name.replace(/\.pdf$/i, ''))}</span>`}</button>`;
  }).join('') + `</div>`;
  document.body.append(root);

  const cards = [...root.querySelectorAll('.ff-card')];
  const tf = (p, k, s) => `translate3d(${p.x * k}px, ${p.y * k}px, 0) rotate(${p.r * k}deg) scale(${0.55 + 0.45 * s})`;
  const state = { open: true, pressing: true, releasedAt: performance.now(), anims: [], hover: -1 };

  const pick = i => {
    haptic(); live?.close(false);
    if (more > 0 && i === n - 1) openMore?.(); else openDoc(docs[i].id);
  };
  cards.forEach((c, i) => {
    const p = pose[i];
    c.style.transform = tf(p, 1, 1);
    c.style.transformOrigin = '50% 50%';
    if (!rm) {
      const sp = springFrames({ stiffness: 260, damping: 17 }, v => ({ transform: tf(p, v, Math.min(v, 1.06)) }));
      state.anims.push(c.animate(sp.frames, { duration: Math.min(sp.ms, 900), delay: i * STAG, easing: 'linear', fill: 'backwards' }));
      c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: i * STAG, fill: 'backwards' });
    }
    c.onclick = e => {
      e.stopPropagation();
      // Klick vom Loslassen des Long-Press ignorieren
      if (state.pressing || performance.now() - state.releasedAt < 420) return;
      pick(i);
    };
  });
  const scrim = root.querySelector('.ff-scrim');
  scrim.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: rm ? 0 : 200, fill: 'backwards' });
  const dismiss = e => { e.preventDefault?.(); if (state.pressing || performance.now() - state.releasedAt < 420) return; live?.close(true); };
  scrim.onclick = dismiss; scrim.oncontextmenu = e => e.preventDefault();
  const onKey = e => { if (e.key === 'Escape') live?.close(true); };
  addEventListener('keydown', onKey);
  const onScroll = () => { if (!state.pressing) live?.close(false); };
  addEventListener('scroll', onScroll, { capture: true, passive: true });
  // Finger noch unten: Seite darf nicht scrollen (sonst bricht der Browser die Geste ab → Fächer schließt sich)
  const onTouchMove = e => { if (state.pressing && e.cancelable) e.preventDefault(); };
  addEventListener('touchmove', onTouchMove, { passive: false });
  // Sicherheitsnetz: Loslassen/Abbruch irgendwo → Fächer nie im „gedrückt“-Zustand hängen lassen
  const onEnd = e => {
    if (e.type === 'pointermove') { if (state.pressing) live?.track(e.clientX, e.clientY); return; }
    if (!state.pressing) return;
    state.pressing = false; state.releasedAt = performance.now();
    if (e.type === 'pointerup') live?.release();
  };
  ['pointerup', 'pointercancel', 'pointermove'].forEach(t => addEventListener(t, onEnd, true));
  // Neuer Fingerkontakt auf dem Fächer = vorherige Geste ist sicher vorbei
  root.addEventListener('pointerdown', () => { state.pressing = false; state.releasedAt = 0; }, true);

  // Highlight beim Ziehen: nächste Karte (nur transform → Compositor)
  const setHover = h => {
    if (h === state.hover) return;
    const old = cards[state.hover];
    if (old) { old.style.transform = tf(pose[state.hover], 1, 1); old.style.zIndex = state.hover + 1; }
    state.hover = h;
    const c = cards[h];
    if (c) { c.style.zIndex = 50; c.style.transform = tf(pose[h], 1, 1) + ' translateY(-6px) scale(1.08)'; haptic(); }
  };

  live = {
    state,
    /** Finger bewegt sich (clientX/Y) */
    track(x, y) {
      if (!state.open) return;
      let best = -1, bd = 46;
      pose.forEach((p, i) => { const d = Math.hypot(x - (cx + p.x), y - (cy + p.y)); if (d < bd) { bd = d; best = i; } });
      setHover(best);
    },
    /** Finger losgelassen: true, wenn dabei eine Karte gewählt wurde */
    release() {
      if (!state.open || state.hover < 0) return false;
      pick(state.hover); return true;
    },
    close(soft = true) {
      if (!state.open) return; state.open = false; if (live?.state === state) live = null;
      removeEventListener('keydown', onKey); removeEventListener('scroll', onScroll, true);
      removeEventListener('touchmove', onTouchMove);
      ['pointerup', 'pointercancel', 'pointermove'].forEach(t => removeEventListener(t, onEnd, true));
      if (!soft || rm) { root.remove(); return; }
      state.anims.forEach(a => a.cancel());
      cards.forEach((c, i) => c.animate([{ transform: tf(pose[i], 1, 1), opacity: 1 }, { transform: tf(pose[i], 0, 0), opacity: 0 }],
        { duration: 220, delay: (n - 1 - i) * STAG, easing: 'cubic-bezier(.4,0,.8,.4)', fill: 'forwards' }));
      scrim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' });
      setTimeout(() => root.remove(), 260 + n * STAG);
    },
  };
  return live;
}

/**
 * Long-Press-Fächer an eine Ordnerzeile hängen.
 * opts: { anchor: Element, locked: () => boolean, getDocs: () => Promise<doc[]>, openDoc: id => void }
 * Rückgabe: Funktion „Fächer gerade aktiv/gerade losgelassen?“ (zum Unterdrücken des Folge-Klicks)
 */
export function bindFolderFan(row, { anchor, locked, getDocs, openDoc, openMore }) {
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
        const f = openFan(anchor, docs, { openDoc, openMore });
        row.classList.add('ff-hold');
        try { row.setPointerCapture(pid); } catch {}
        f.state.row = row;
      } finally { busy = false; }
    }, HOLD);
  });
  row.addEventListener('pointermove', e => {
    if (e.pointerId !== pid) return;
    if (live?.state.pressing) { live.track(e.clientX, e.clientY); return; }
    if (!t) return;
    if (Math.hypot(e.clientX - sx, e.clientY - sy) > SLOP) cancel();
  });
  const up = () => {
    cancel(); pid = null;
    row.classList.remove('ff-hold');
    if (live?.release()) { setTimeout(() => { fired = false; }, 450); return; }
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
