// ================= Magnet-Ordner (Drag-&-Drop mit Deckel-Öffnen-Sog) =================
// Dokument in „Dateien“ gedrückt halten & ziehen → kompakte, schwebende Mini-Karte folgt dem Finger 1:1.
// Kommt sie in den Einzugsbereich (24 px Puffer) eines Ordners, hebt sich der Ordner magnetisch hervor,
// die Vorderklappe öffnet sich, die Karte neigt sich zum Ordner (+ kurzer Haptik-Impuls). Loslassen = „Schluck“-Animation.
//  • Ordner-Rects werden einmalig beim Start des Zugs gecacht (kein getBoundingClientRect pro Frame).
//  • Animiert wird nur transform/opacity (Karte: Web Animations API / rAF-gebündeltes translate3d).
//  • Listener, Overlay und Animationen werden bei Loslassen, touchcancel, Hintergrundwechsel immer abgeräumt.
// Long-Press auf einen Ordner selbst bleibt unberührt (folderfan.js).
import { icon } from './icons.js';
import { esc, reducedMotion } from './ui.js';
import { commitMove, undoToast } from './flick.js';

const BUF = 24;                                   // Einzugsbereich rund um die Ordnerzeile
const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';

/** Zeilen-Element → Ziel (Rects einmalig). Nur sichtbare, entsperrte Ordner. */
function cacheTargets(rows) {
  const vh = innerHeight, out = [];
  for (const row of rows) {
    const r = row.getBoundingClientRect();
    if (r.bottom < -BUF || r.top > vh + BUF || !r.width) continue;
    const ic = (row.querySelector('.fl-ic') || row).getBoundingClientRect();
    out.push({
      row, id: row.dataset.f, name: row.querySelector('.doc-name')?.textContent || 'Ordner',
      l: r.left - BUF, r: r.right + BUF, t: r.top - BUF, b: r.bottom + BUF,
      cx: ic.left + ic.width / 2, cy: ic.top + ic.height / 2, cyRow: r.top + r.height / 2,
    });
  }
  return out;
}

/**
 * @param row   Dateizeile des gegriffenen Dokuments
 * @param doc   das Dokument
 * @param touch Start-Touch ({identifier, clientX, clientY}; 'mouse' für Desktop)
 * @param opts  { rows: Ordnerzeilen, onDone }
 */
export function magnetDrag(row, doc, touch, { rows, onDone }) {
  return new Promise(resolve => {
    const rm = reducedMotion();
    const targets = cacheTargets(rows);                       // einmalig – nicht pro touchmove
    const id = touch.identifier;
    const th = row.querySelector('.doc-thumb')?.getBoundingClientRect() || row.getBoundingClientRect();
    const home = { x: th.left + th.width / 2, y: th.top + th.height / 2 };

    const card = document.createElement('div');
    card.className = 'mg-card';
    card.innerHTML = `<div class="mg-in"><div class="mg-th" style="background-image:url('${esc(doc.thumb || '')}')"></div><div class="mg-nm">${esc((doc.name || '').replace(/\.pdf$/i, ''))}</div></div>`;
    document.body.appendChild(card);
    document.body.classList.add('mg-drag');
    row.classList.add('fk-lifted');
    const inner = card.firstElementChild;

    let x = touch.clientX, y = touch.clientY, hit = null, raf = 0, done = false, tilt = 0;
    const paint = () => {
      raf = 0;
      card.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-50%)`;
      // Neigung/Sog nur auf der inneren Hülle (CSS-Übergang) → Finger-Tracking bleibt 1:1
      let rot = -2, pull = '';
      if (hit && !rm) {
        const dx = hit.cx - x;
        rot = -2 + Math.max(-9, Math.min(9, dx * 0.06)) + 4;     // kippt Richtung Ordner
        pull = ` translate3d(${(dx * 0.08).toFixed(1)}px,${((hit.cy - y) * 0.1).toFixed(1)}px,0)`;
      }
      if (rot !== tilt || pull) { tilt = rot; inner.style.transform = `${pull} rotate(${rot.toFixed(2)}deg) scale(1.04)`; }
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(paint); };

    const pick = () => {
      let best = null, bd = 1e9;
      for (const tg of targets) {
        if (x < tg.l || x > tg.r || y < tg.t || y > tg.b) continue;
        const d = Math.abs(y - tg.cyRow);
        if (d < bd) { bd = d; best = tg; }
      }
      return best;
    };
    const setHit = n => {
      if (n === hit) return;
      if (hit) hit.row.classList.remove('mg-open');
      hit = n; tilt = 1e9;
      if (hit) {
        hit.row.classList.add('mg-open');
        try { navigator.vibrate && navigator.vibrate(10); } catch {}
      }
    };

    const find = e => id === 'mouse' ? e : [...(e.changedTouches || [])].find(t => t.identifier === id);
    const onMove = e => {
      const t = find(e); if (!t) return;
      if (e.cancelable) e.preventDefault();
      x = t.clientX; y = t.clientY;
      setHit(pick()); queue();
    };
    const onEnd = e => { if (find(e) || e.type === 'touchcancel') finish(e.type !== 'touchcancel' && e.type !== 'pointercancel'); };
    const onVis = () => { if (document.hidden) finish(false); };

    const opt = { passive: false };
    if (id === 'mouse') { addEventListener('pointermove', onMove); addEventListener('pointerup', onEnd); addEventListener('pointercancel', onEnd); }
    else { document.addEventListener('touchmove', onMove, opt); document.addEventListener('touchend', onEnd); document.addEventListener('touchcancel', onEnd); }
    document.addEventListener('visibilitychange', onVis);

    const unbind = () => {
      removeEventListener('pointermove', onMove); removeEventListener('pointerup', onEnd); removeEventListener('pointercancel', onEnd);
      document.removeEventListener('touchmove', onMove, opt); document.removeEventListener('touchend', onEnd); document.removeEventListener('touchcancel', onEnd);
      document.removeEventListener('visibilitychange', onVis);
      cancelAnimationFrame(raf); raf = 0;
    };
    const cleanup = () => {
      card.getAnimations?.().forEach(a => a.cancel()); card.remove();
      document.body.classList.remove('mg-drag'); row.classList.remove('fk-lifted');
      targets.forEach(t => t.row.classList.remove('mg-open', 'mg-gulp'));
      done = true;
    };

    // Start: Karte erscheint unter dem Finger (Einblenden nur per transform/opacity)
    paint(); setHit(pick());
    if (!rm) inner.animate([{ transform: 'scale(.7)', opacity: 0.4 }, { transform: 'rotate(-2deg) scale(1.04)', opacity: 1 }], { duration: 260, easing: SPRING });

    function finish(drop) {
      if (done) return;
      unbind();
      const tg = drop ? hit : null;
      const fly = (to, scale, fade, ms) => {
        const from = card.style.transform;
        const end = `translate3d(${to.x.toFixed(1)}px,${to.y.toFixed(1)}px,0) translate(-50%,-50%) scale(${scale})`;
        if (rm) return Promise.resolve();
        const a = card.animate([{ transform: from }, { transform: end }], { duration: ms, easing: SPRING, fill: 'forwards' });
        if (fade) card.animate([{ opacity: 1 }, { opacity: 1, offset: .45 }, { opacity: 0 }], { duration: ms, easing: 'linear', fill: 'forwards' });
        return a.finished.catch(() => {});
      };
      if (!tg) {                                       // kein Ziel: Karte schwebt zurück zur Zeile, Ordner schließen
        hit?.row.classList.remove('mg-open');
        fly(home, 1, false, 380).then(() => { cleanup(); resolve(null); });
        return;
      }
      // „Schluck“: Karte schrumpft per Feder ins Ordner-Icon, Deckel klappt mit Bounce zu, Zähler sofort +1
      const r = tg.row;
      r.classList.remove('mg-open'); r.classList.add('mg-gulp');
      const meta = r.querySelector('.doc-meta');
      if (meta) meta.textContent = meta.textContent.replace(/(\d+) (Dokumente?)/, (_, n) => `${+n + 1} ${+n + 1 === 1 ? 'Dokument' : 'Dokumente'}`);
      r.classList.remove('mg-pop'); void r.offsetWidth; r.classList.add('mg-pop');
      inner.style.transition = 'transform .38s ' + SPRING; inner.style.transform = 'rotate(0deg) scale(.15)';
      const moved = commitMove(doc, tg.id);
      fly({ x: tg.cx, y: tg.cy }, 0.15, true, rm ? 0 : 420).then(async () => {
        const undo = await moved;
        cleanup();
        setTimeout(() => { r.classList.remove('mg-gulp', 'mg-pop'); }, 0);
        // Liste erst nach dem Zuklappen neu aufbauen, sonst würde der Bounce abgeschnitten
        setTimeout(() => { onDone?.(); undoToast(`In „${tg.name}“ verschoben`, undo, onDone); resolve(tg.id); }, rm ? 0 : 140);
      });
    }
  });
}

/** Ordner-Icon mit getrennter Vorderklappe (wird in files.js in .fl-ic eingesetzt) */
export const folderFlap = () => `<i class="fl-glow"></i><svg class="fl-flap" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.2a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
