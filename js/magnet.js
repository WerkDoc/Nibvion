// ================= Magnet-Ordner (Drag-&-Drop mit Ordnerdeckel-Sog) =================
// Dokument in „Dateien“ gedrückt halten & ziehen → schlanke, helle Drag-Pille (220 × 52 px) schwebt über der
// Fingerspitze. Alles läuft über Federphysik (wie das 3D-Umblättern), nicht über starre Kurven:
//  • Aufnehmen: Die Pille löst sich weich aus der Zeile und federt zum Finger (Feder-Verfolgung, leichtes
//    Nachziehen), sie neigt sich je nach Wurfrichtung (Rotation aus der Geschwindigkeit) und atmet beim Anheben.
//  • Ordner: Klappe öffnet langsam mit Überschwingen, Blatt hebt sich, Icon wächst, Zeile wird zart getönt.
//    Die Pille neigt sich zum Ordner und weicht dem Icon aus, damit es sichtbar bleibt.
//  • Loslassen über dem Ordner: Pille fliegt in einem Bogen über den Ordner, schrumpft und taucht ein; erst
//    dann klappt der Deckel mit Bounce zu, das Icon „schluckt“, der Zähler hüpft. Die Dateizeile blendet aus,
//    die Zeilen darunter rücken mit einer Feder nach (transform, keine Höhen-Animation).
//  • Daneben loslassen: Pille federt zurück auf ihre Zeile und verschmilzt mit ihr.
// Animiert wird nur transform/opacity; der rAF-Takt läuft nur während des Ziehens und wird immer gestoppt.
import { esc } from './ui.js';
import { reducedMotion, springFrames } from './fx.js';
import { commitMove, undoToast } from './flick.js';
import { moveToTrash, restoreFromTrash } from './trash.js';

const BUF = 24;                                   // Einzugsbereich rund um die Ordnerzeile
const W = 220, H = 52, LIFT = -40, EDGE = 8;      // Pille: Größe, Abstand über dem Finger, Rand
// Verfolgungs-Feder: leicht unterdämpft → weiches Nachziehen mit Hauch von Überschwingen
const FOLLOW = { k: 260, z: 0.78 }, TURN = { k: 170, z: 0.6 }, SIZE = { k: 300, z: 0.55 };
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const DEL_R = 28, DEL_PULL = 36;                  // Lösch-Zone: Radius (56 px) + Einzugsbereich
const vib = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch {} };

// Rote Lösch-Zone unten mittig (Drag-to-Delete). Äußere Hülle steht fest (Koordinaten einmal messen),
// innen wird nur transform/opacity animiert: Hereinfedern, Magnet-Vergrößerung, Puls.
function deleteZone(rm) {
  const el = document.createElement('div');
  el.className = 'mg-del'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<div class="mg-del-b"><div class="mg-del-c"><svg viewBox="0 0 24 24" class="mg-del-x"><path d="M7 7l10 10M17 7L7 17"/></svg></div></div>`;
  document.body.appendChild(el);
  const r = el.getBoundingClientRect();           // einmalig beim Drag-Start
  if (rm) el.classList.add('show');
  else requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
  let gone = false;
  return {
    el, x: r.left + r.width / 2, y: r.top + r.height / 2,
    hot(on) { el.classList.toggle('hot', on); },
    hide(delay = 0) {
      if (gone) return; gone = true;
      setTimeout(() => { el.classList.remove('show', 'hot'); setTimeout(() => el.remove(), rm ? 0 : 520); }, delay);
    },
  };
}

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

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const tf = (x, y, r = 0, s = 1) => `translate3d(${(x - W / 2).toFixed(2)}px,${(y - H / 2).toFixed(2)}px,0) rotate(${r.toFixed(2)}deg) scale(${s.toFixed(4)})`;
// gedämpfte Feder: ein Schritt (semi-implizit), dt in s
const step = (p, v, to, { k, z }, dt) => { const c = 2 * Math.sqrt(k) * z; v += (k * (to - p) - c * v) * dt; return [p + v * dt, v]; };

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
    const home = { x: rr.left + 6 + W / 2, y: rr.top + rr.height / 2 };   // Pille bündig auf der Zeile

    const card = document.createElement('div');
    card.className = 'mgd-card';
    card.innerHTML = `<div class="mgd-in"><span class="mgd-th" style="background-image:url('${esc(doc.thumb || '')}')"></span><span class="mgd-nm">${esc((doc.name || '').replace(/\.pdf$/i, ''))}</span></div>`;
    document.body.appendChild(card);
    document.body.classList.add('mg-drag');
    row.classList.add('mg-src');
    const inner = card.firstElementChild;
    const zone = deleteZone(rm);
    let del = false;
    // Sog in den Ordner: P (0…1) wächst langsam, solange der Finger auf der Ordnerzeile ist (Pille driftet
    // zum Icon und schrumpft); verlässt der Finger die Zeile, zieht sie sich ebenso weich wieder heraus.
    let P = 0, sk = null;
    const SUCK_IN = 1.1, SUCK_OUT = 2.4, SUCK_MAX = 0.8, SUCK_S = 0.3;

    // Zustand der Federn: Position, Drehung, Größe (+ Geschwindigkeiten)
    const S = { x: home.x, y: home.y, vx: 0, vy: 0, r: 0, vr: 0, s: 0.97, vs: 0 };
    let fx = touch.clientX, fy = touch.clientY, hit = null, raf = 0, done = false, last = 0;
    const t0 = performance.now();

    const rawGoal = () => [clamp(fx, W / 2 + EDGE, innerWidth - W / 2 - EDGE), Math.max(H / 2 + EDGE, fy + LIFT)];
    const goal = () => {
      let [gx, gy] = rawGoal();
      // Magnet-Sog: Pille rückt mittig knapp über den Kreis (das „×“ bleibt sichtbar)
      if (del) { gx += (zone.x - gx) * 0.55; gy += (zone.y - DEL_R - H / 2 - 10 - gy) * 0.6; return [gx, gy]; }
      if (hit && gy + H / 2 > hit.icT) gx = Math.min(innerWidth - W / 2 - EDGE, Math.max(gx, hit.icR + 12 + W / 2));   // Icon frei lassen
      return [gx, gy];
    };
    // Nähe zur Lösch-Zone: kürzester Abstand vom Pillen-Rand zum Kreis (mit gecachten Koordinaten)
    const nearDel = () => {
      const [gx, gy] = rawGoal();
      const dx = Math.max(0, Math.abs(gx - zone.x) - W / 2), dy = Math.max(0, Math.abs(gy - zone.y) - H / 2);
      return Math.hypot(dx, dy) < DEL_R + DEL_PULL;
    };
    const setDel = on => {
      if (on === del) return;
      del = on; zone.hot(on); card.classList.toggle('del', on);
      if (on) vib(12);
    };
    const render = () => { card.style.transform = tf(S.x, S.y, S.r, S.s); };
    const tick = now => {
      raf = 0; if (done) return;
      const dt = Math.min(0.034, Math.max(0.001, (now - (last || now - 16)) / 1000)); last = now;
      let [gx, gy] = goal();
      if (rm) { S.x = gx; S.y = gy; S.r = 0; S.s = 1; render(); return; }
      // Sog: erst aus dem alten Ordner heraus, dann in den neuen hinein
      let want = 0;
      if (hit && !del && (hit === sk || !sk || P < 0.04)) { sk = hit; want = 1; }
      P += (want - P) * (1 - Math.exp(-(want > P ? SUCK_IN : SUCK_OUT) * dt));
      if (P < 0.002 && !want) { P = 0; sk = null; }
      const e = P * SUCK_MAX;
      if (sk) { gx += (sk.cx + 4 - gx) * e; gy += (sk.cy - 4 - gy) * e; }
      [S.x, S.vx] = step(S.x, S.vx, gx, FOLLOW, dt);
      [S.y, S.vy] = step(S.y, S.vy, gy, FOLLOW, dt);
      // Neigung aus der Bewegung (wie ein Blatt in der Hand) + Lehne zum Ordner
      const tr = clamp(S.vx * 0.011, -11, 11) + (hit ? -3 : 0) + (del ? clamp((zone.x - S.x) * 0.05, -6, 6) : 0);   // neigt sich zur Mitte
      [S.r, S.vr] = step(S.r, S.vr, tr, TURN, dt);
      // Anheben: kurz größer (1.06) und dann ruhig 1.03; über dem Ordner 0.95
      const lifted = now - t0 < 260 ? 1.06 : 1.03;
      const sz = del ? 0.92 : hit ? 0.95 : lifted;
      [S.s, S.vs] = step(S.s, S.vs, sz + (SUCK_S - sz) * P, SIZE, dt);
      card.style.opacity = (1 - 0.1 * P).toFixed(3);
      render();
      raf = requestAnimationFrame(tick);
    };
    const run = () => { if (!raf && !done) raf = requestAnimationFrame(tick); };

    const pick = () => {
      let best = null, bd = 1e9;
      for (const tg of targets) {
        if (fx < tg.l || fx > tg.r || fy < tg.t || fy > tg.b) continue;
        const d = Math.abs(fy - tg.cyRow);
        if (d < bd) { bd = d; best = tg; }
      }
      return best;
    };
    const setHit = n => {
      if (n === hit) return;
      if (hit) hit.row.classList.remove('mg-open');
      hit = n;
      card.classList.toggle('over', !!hit);
      if (hit) {
        hit.row.classList.add('mg-open');
        try { navigator.vibrate && navigator.vibrate(8); } catch {}
      }
    };

    const find = e => id === 'mouse' ? e : [...(e.changedTouches || [])].find(t => t.identifier === id);
    const onMove = e => {
      const t = find(e); if (!t) return;
      if (e.cancelable) e.preventDefault();
      fx = t.clientX; fy = t.clientY;
      const d = nearDel(); setDel(d);
      setHit(d ? null : pick()); run();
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
      document.body.classList.remove('mg-drag'); row.classList.remove('mg-src');
      targets.forEach(t => t.row.classList.remove('mg-open', 'mg-gulp'));
    };
    // Liste neu aufbauen, ohne dass alle Zeilen erneut einfliegen
    const calm = async fn => {
      const list = document.getElementById('files-list');
      list?.classList.add('mg-calm');
      try { await fn?.(); } finally { setTimeout(() => list?.classList.remove('mg-calm'), 60); }
    };

    // Start: Pille löst sich aus der Zeile (Federn bringen sie zum Finger)
    if (!rm) inner.animate([{ opacity: 0.5, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: EASE });
    render(); setHit(pick()); run();

    function finish(drop) {
      if (done) return;
      done = true;
      unbind();
      const tg = drop ? hit : null;
      card.classList.remove('over');
      const from = tf(S.x, S.y, S.r, S.s);
      if (drop && del) return trashDrop(from);
      zone.hide();
      if (!tg) {                                       // Abbruch: Feder zurück auf die Zeile, dann verschmelzen
        hit?.row.classList.remove('mg-open');
        if (rm) { cleanup(); return resolve(null); }
        const sx = S.x, sy = S.y, sr = S.r, ss = S.s;
        const sp = springFrames({ stiffness: 190, damping: 21, velocity: 0 }, v => ({ transform: tf(sx + (home.x - sx) * v, sy + (home.y - sy) * v, sr * (1 - v), ss + (1 - ss) * v) }), 48);
        card.animate(sp.frames, { duration: sp.ms, fill: 'forwards' });
        const fade = Math.max(160, sp.ms * 0.35);
        setTimeout(() => {
          row.classList.remove('mg-src');                   // Zeile taucht wieder auf …
          card.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fade, easing: 'ease-out', fill: 'forwards' });   // … Pille löst sich auf
        }, sp.ms * 0.62);
        setTimeout(() => { cleanup(); resolve(null); }, sp.ms * 0.62 + fade + 20);
        return;
      }

      // ---- Einsaugen: Bogen über den Ordner, dann ins offene Icon ----
      const r = tg.row;
      const moved = commitMove(doc, tg.id);
      const FLY = rm ? 0 : Math.round(640 - 300 * P);           // schon halb eingesogen → Rest schneller
      if (!rm) {
        const ax = tg.cx + (S.x - tg.cx) * 0.35, ay = Math.min(S.y, tg.cy) - 46 * (1 - P * 0.85);   // Scheitel des Bogens (flacher, wenn schon eingesogen)
        const pts = 24, frames = [];
        for (let k = 0; k <= pts; k++) {
          const t = k / pts, e = 1 - Math.pow(1 - t, 2.2);                            // sanft beschleunigt einsetzen, weich landen
          const u = 1 - e;
          const x = u * u * S.x + 2 * u * e * ax + e * e * tg.cx;                       // quadratische Bézier-Kurve
          const y = u * u * S.y + 2 * u * e * ay + e * e * (tg.cy + 2);
          const s = S.s * (1 - e) + 0.06 * e, rot = S.r * (1 - e) + 8 * e * (1 - e) * 2;
          const o0 = 1 - 0.1 * P;
          frames.push({ transform: tf(x, y, rot, s), opacity: t < 0.72 ? o0 : o0 * (1 - (t - 0.72) / 0.28), offset: t });
        }
        frames[0].transform = from;
        card.animate(frames, { duration: FLY, easing: 'linear', fill: 'forwards' });
      }
      // Deckel bleibt offen, bis die Pille eintaucht – dann zu mit Bounce, Icon schluckt, Zähler hüpft
      setTimeout(() => {
        r.classList.remove('mg-open'); r.classList.add('mg-gulp');
        try { navigator.vibrate && navigator.vibrate(12); } catch {}
        const meta = r.querySelector('.doc-meta');
        if (meta) {
          meta.textContent = meta.textContent.replace(/(\d+) (Dokumente?)/, (_, n) => `${+n + 1} ${+n + 1 === 1 ? 'Dokument' : 'Dokumente'}`);
          if (!rm) meta.animate([{ transform: 'translateY(4px)', opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 380, easing: EASE });
        }
      }, FLY * 0.78);
      // Dateizeile blendet aus, Zeilen darunter rücken mit Feder nach
      setTimeout(() => collapseRow(row, rm), rm ? 0 : 180);
      const total = rm ? 0 : Math.max(FLY + 420, 1000);
      setTimeout(async () => {
        const undo = await moved;
        cleanup();
        await calm(onDone);
        undoToast(`In „${tg.name}“ verschoben`, undo, () => calm(onDone));
        resolve(tg.id);
      }, total);
    }

    // ---- Lösch-Zone: Karte wird ins „×“ gesogen, Kreis pulsiert und fährt weg, Papierkorb + Rückgängig ----
    function trashDrop(from) {
      const gone = moveToTrash(doc.id);
      const SUCK = rm ? 0 : 200;
      if (!rm) card.animate([{ transform: from, opacity: 1 }, { transform: tf(zone.x, zone.y, 0, 0.1), opacity: 0 }], { duration: SUCK, easing: EASE, fill: 'forwards' });
      else card.style.opacity = 0;
      setTimeout(() => { zone.el.classList.add('gulp'); vib(12); }, SUCK * 0.85);
      zone.hide(rm ? 0 : SUCK + 380);
      setTimeout(() => collapseRow(row, rm), rm ? 0 : 140);
      setTimeout(async () => {
        try { await gone; } catch (e) { console.error(e); }
        cleanup();
        await calm(onDone);
        undoToast('Dokument gelöscht', async () => { await restoreFromTrash(doc.id); }, () => calm(onDone));
        resolve('trash');
      }, rm ? 0 : 820);
    }
  });
}

// Dateizeile „zuklappen“: Zeile blendet aus, Geschwister darunter rücken mit Feder um ihre Höhe hoch
export function collapseRow(row, rm) {
  row.classList.add('mg-gone');
  if (rm) return;
  const next = row.nextElementSibling;
  const dist = next ? next.offsetTop - row.offsetTop : row.offsetHeight;
  const sp = springFrames({ stiffness: 170, damping: 22 }, v => ({ transform: `translate3d(0,${(-dist * v).toFixed(2)}px,0)` }), 44);
  let k = 0;
  for (let s = next; s; s = s.nextElementSibling, k++) {
    s.style.animation = 'none';
    // leicht versetzt: die Zeilen rücken wie eine Welle nach
    s.animate(sp.frames, { duration: sp.ms, delay: 140 + Math.min(k, 6) * 28, fill: 'forwards' });
  }
}

/** Ordner-Icon in zwei Teilen: hintere Lasche (mit Blatt) + vordere Klappe, die aufklappt */
export const folderIcon = () =>
  `<svg class="ico fl-back" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><rect class="fl-paper" x="6" y="6.6" width="12" height="6" rx="1"/></svg>` +
  `<i class="fl-glow"></i><svg class="fl-flap" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.2a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
