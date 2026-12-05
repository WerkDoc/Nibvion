// ================= Magnet-Ordner (Drag-&-Drop mit Ordnerdeckel-Sog) =================
// Dokument in „Dateien“ gedrückt halten & ziehen → schlanke, helle Drag-Pille (220 × 52 px) schwebt
// 36 px über der Fingerspitze, damit der Daumen das Ziel nicht verdeckt. Kommt der Finger in den
// Einzugsbereich eines Ordners, klappt dessen Vorderklappe auf (perspective + rotateX), das Icon wächst,
// die Zeile wird dezent getönt und die Pille neigt sich zum Ordner.
// Loslassen über dem Ordner → 220-ms-Einsaugen ins offene Icon, Deckel klappt mit Bounce zu, die
// Dateizeile klappt weg (nur transform/opacity: Zeile blendet aus, die Zeilen darunter rücken per
// translateY nach). Loslassen daneben → Pille gleitet in 240 ms an ihre Zeile zurück.
//  • Ordner-Rects werden einmalig beim Start des Zugs gecacht (kein getBoundingClientRect pro Frame).
//  • Listener, Overlay und Animationen werden bei Loslassen, touchcancel und Hintergrundwechsel abgeräumt.
// Long-Press auf einen Ordner selbst bleibt unberührt (folderfan.js).
import { esc, reducedMotion } from './ui.js';
import { commitMove, undoToast } from './flick.js';

const BUF = 24;                                   // Einzugsbereich rund um die Ordnerzeile
const W = 220, H = 52, LIFT = -36, EDGE = 8;      // Pille: Größe, Abstand über dem Finger, Rand
const SUCK = 'cubic-bezier(0.22, 1, 0.36, 1)';
const SUCK_MS = 220, BACK_MS = 240;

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
      cx: ic.left + ic.width / 2, cy: ic.top + ic.height / 2, icR: ic.right, icT: ic.top, cyRow: r.top + r.height / 2,
    });
  }
  return out;
}

// Pillen-Mitte zum Finger: leicht darüber, immer ganz im Bild
const place = (x, y) => ({
  x: Math.max(W / 2 + EDGE, Math.min(innerWidth - W / 2 - EDGE, x)),
  y: Math.max(H / 2 + EDGE, y + LIFT),
});
const tf = (p, s = 1) => `translate3d(${(p.x - W / 2).toFixed(1)}px,${(p.y - H / 2).toFixed(1)}px,0)${s !== 1 ? ` scale(${s})` : ''}`;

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
    const rr = row.getBoundingClientRect();
    const home = { x: rr.left + 6 + W / 2, y: rr.top + rr.height / 2 };   // Pille liegt bündig auf der Zeile

    const card = document.createElement('div');
    card.className = 'mgd-card';
    card.innerHTML = `<div class="mgd-in"><span class="mgd-th" style="background-image:url('${esc(doc.thumb || '')}')"></span><span class="mgd-nm">${esc((doc.name || '').replace(/\.pdf$/i, ''))}</span></div>`;
    document.body.appendChild(card);
    document.body.classList.add('mg-drag');
    row.classList.add('fk-lifted');
    const inner = card.firstElementChild;

    let x = touch.clientX, y = touch.clientY, hit = null, raf = 0, done = false, leaning = null, shift = 0;
    let pos = place(x, y);
    const paint = () => {
      raf = 0;
      pos = place(x, y);
      card.style.transform = tf(pos);
      const lean = !!hit && !rm;
      if (lean !== leaning) { leaning = lean; inner.classList.toggle('lean', lean); }   // Neigung per CSS-Übergang
      // Über dem Ziel: Pille weicht nach rechts aus, wenn sie sonst das Ordner-Icon verdecken würde
      let sx = 0;
      if (lean && pos.y + H / 2 > hit.icT) sx = Math.max(0, Math.min(innerWidth - EDGE - (pos.x + W / 2), hit.icR + 10 - (pos.x - W / 2)));
      if (sx !== shift) { shift = sx; inner.style.setProperty('--sx', sx.toFixed(1) + 'px'); }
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
      hit = n;
      if (hit) {
        hit.row.classList.add('mg-open');
        try { navigator.vibrate && navigator.vibrate(10); } catch {}
      }
      queue();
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
    // Liste neu aufbauen, ohne dass alle Zeilen erneut einfliegen
    const calm = async fn => {
      const list = document.getElementById('files-list');
      list?.classList.add('mg-calm');
      try { await fn?.(); } finally { requestAnimationFrame(() => list?.classList.remove('mg-calm')); }
    };

    // Start: Pille wächst von der Zeile zur Fingerspitze
    paint(); setHit(pick());
    if (!rm) card.animate([{ transform: tf(home, 0.96), opacity: 0.6 }, { transform: tf(pos), opacity: 1 }], { duration: 200, easing: SUCK });

    function finish(drop) {
      if (done) return;
      unbind();
      const tg = drop ? hit : null;
      if (!tg) {                                       // Abbruch: Pille gleitet weich zurück an ihre Zeile
        hit?.row.classList.remove('mg-open');
        inner.classList.remove('lean'); inner.style.setProperty('--sx', '0px');
        row.classList.remove('fk-lifted');
        const back = rm ? null : card.animate([{ transform: card.style.transform, opacity: 1 }, { transform: tf(home), opacity: 1, offset: 0.8 }, { transform: tf(home), opacity: 0 }],
          { duration: BACK_MS, easing: 'ease-out', fill: 'forwards' });
        (back ? back.finished.catch(() => {}) : Promise.resolve()).then(() => { cleanup(); resolve(null); });
        return;
      }
      // Einsaugen: Pille zoomt in die Mitte des offenen Icons, Deckel klappt mit Bounce zu
      const r = tg.row;
      r.classList.remove('mg-open'); r.classList.add('mg-gulp');
      const meta = r.querySelector('.doc-meta');
      if (meta) meta.textContent = meta.textContent.replace(/(\d+) (Dokumente?)/, (_, n) => `${+n + 1} ${+n + 1 === 1 ? 'Dokument' : 'Dokumente'}`);
      const moved = commitMove(doc, tg.id);
      const suck = rm ? null : card.animate([{ transform: card.style.transform, opacity: 1 }, { transform: tf({ x: tg.cx, y: tg.cy }, 0.1), opacity: 0 }],
        { duration: SUCK_MS, easing: SUCK, fill: 'forwards' });
      collapseRow(row, rm);
      try { navigator.vibrate && navigator.vibrate(14); } catch {}
      Promise.all([suck ? suck.finished.catch(() => {}) : null, new Promise(res => setTimeout(res, rm ? 0 : 300))]).then(async () => {
        const undo = await moved;
        cleanup();
        await calm(onDone);
        r.classList.remove('mg-gulp');
        undoToast(`In „${tg.name}“ verschoben`, undo, () => calm(onDone));
        resolve(tg.id);
      });
    }
  });
}

// Dateizeile „zuklappen“: Zeile blendet aus, alle Geschwister darunter rücken um ihre Höhe hoch
function collapseRow(row, rm) {
  row.classList.remove('fk-lifted');
  row.classList.add('mg-gone');
  if (rm) return;
  const next = row.nextElementSibling;
  const step = next ? next.offsetTop - row.offsetTop : row.offsetHeight;
  for (let s = next; s; s = s.nextElementSibling) {
    s.style.animation = 'none';
    s.style.transition = `transform ${SUCK_MS + 40}ms ${SUCK}`;
    s.style.transform = `translate3d(0,${-step}px,0)`;
  }
}

/** Ordner-Icon in zwei Teilen: hintere Lasche (mit Blatt) + vordere Klappe, die aufklappt */
export const folderIcon = () =>
  `<svg class="ico fl-back" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><rect class="fl-paper" x="6" y="6.6" width="12" height="6" rx="1"/></svg>` +
  `<i class="fl-glow"></i><svg class="fl-flap" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.2a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
