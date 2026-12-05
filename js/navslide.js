// ================= Sanfter Seitenwechsel (iOS-Push/-Pop) =================
// Vor dem Neuaufbau einer Ansicht wird ein Abbild der alten Elemente (Klone) als Ebene darübergelegt.
// Öffnen (dir = 1): der neue Inhalt gleitet von rechts herein, der alte weicht leicht nach links und
// dunkelt ab. Zurück (dir = -1): umgekehrt. Weiche, kritisch gedämpfte Feder – nur transform/opacity.
// Kein backdrop-filter, Klone werden nach der Animation sofort entfernt.
import { springFrames, reducedMotion } from './fx.js';

const SPRING = { stiffness: 100, damping: 20 };   // ~0,9 s, ohne Überschwingen – ruhig & weich
const PARALLAX = 0.3;                              // alte Seite wandert nur 30 % mit
let running = null;                                // laufender Übergang (wird bei schnellem Tippen beendet)

/** Abbild der aktuellen Elemente in `view` sichern. els: die Elemente, die neu aufgebaut werden. */
export function navSnap(view, els) {
  running?.finish();
  if (!view || reducedMotion()) return null;
  const ghost = document.createElement('div');
  ghost.className = 'nav-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  const scrolls = [];
  for (const el of els) {
    if (!el || el.hidden) continue;
    const c = el.cloneNode(true);          // id bleibt kurz doppelt (für die CSS-Regeln); das Original steht vorn im DOM
    ghost.appendChild(c);
    if (el.scrollTop) scrolls.push([c, el.scrollTop]);
  }
  return { view, ghost, scrolls, els };
}

/** Übergang abspielen, nachdem der neue Inhalt geschrieben wurde. */
export function navPlay(snap, dir) {
  if (!snap) return;
  const { view, ghost, scrolls, els } = snap;
  const live = els.filter(el => el && !el.hidden && el.isConnected);
  view.appendChild(ghost);
  for (const [c, y] of scrolls) c.scrollTop = y;
  view.classList.add('nav-run', dir > 0 ? 'nav-push' : 'nav-pop');
  live.forEach(el => el.classList.add('nav-layer'));
  const w = view.clientWidth || innerWidth;
  const anims = [];
  const top = dir > 0 ? live : [ghost];            // die Ebene, die hereinkommt / hinausgleitet
  const under = dir > 0 ? [ghost] : live;
  const { frames: fTop, ms } = springFrames(SPRING, v => {
    const x = dir > 0 ? (1 - v) * w : v * w;
    return { transform: `translate3d(${x.toFixed(1)}px,0,0)` };
  }, 48);
  const { frames: fUnder } = springFrames(SPRING, v => {
    const p = dir > 0 ? v : 1 - v;                 // 0 = vorne, 1 = ganz zurückgetreten
    return { transform: `translate3d(${(-p * PARALLAX * w).toFixed(1)}px,0,0)`, opacity: (1 - p * 0.45).toFixed(3) };
  }, 48);
  for (const el of top) anims.push(el.animate(fTop, { duration: ms, fill: 'both' }));
  for (const el of under) anims.push(el.animate(fUnder, { duration: ms, fill: 'both' }));

  let done = false;
  const finish = () => {
    if (done) return; done = true;
    if (running?.finish === finish) running = null;
    anims.forEach(a => { try { a.cancel(); } catch {} });
    ghost.remove();
    live.forEach(el => el.classList.remove('nav-layer'));
    view.classList.remove('nav-run', 'nav-push', 'nav-pop');
  };
  running = { finish };
  anims[0]?.finished.then(finish, finish);
  if (!anims.length) finish();
}
