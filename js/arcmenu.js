// ================= Bogen-Fächer-Menü (Radial / Arc Speed-Dial) =================
// Runde weiße Icon-Buttons fächern sich vom Auslöser aus auf einer Bogenkurve auf, Pill-Labels daneben.
// 60 FPS: animiert werden nur transform (translate3d + scale) und opacity. Der Weichzeichner sitzt
// ausschließlich auf dem stillstehenden Abdunkel-Overlay (.am-dim), nie auf den bewegten Buttons.
// Es ist immer höchstens ein Menü offen; Listener (keydown, visibilitychange) leben nur, solange es offen ist.
import { icon } from './icons.js';
import { esc, haptic } from './ui.js';

let cur = null;

// Offenes Menü schließen (z. B. beim Tab-Wechsel oder wenn der Editor zugeht)
export function closeArc(v = null) { cur?.close(v); }
export const arcOpen = () => !!cur;

/**
 * arcMenu({ origin, items, dir, chip, dim, trigger }) → Promise<value | null>
 * origin  {x, y}: Mittelpunkt des Auslösers (Bildschirm-Koordinaten)
 * items   [{ value, label, icon, tone: 'coral' | 'ink' }] – erstes Item liegt am nächsten am Auslöser
 * dir     'up' (Bogen nach oben, Labels rechts) | 'down-left' (Bogen nach unten links, Labels links)
 * chip    optional { value, label } – kompakter Chip am Ende des Bogens („Alle Optionen …“)
 * dim     true: eigenes Overlay abdunkeln + weichzeichnen; false: Aufrufer hat schon eins (Tab-Leiste)
 * trigger optional: Button, über den sich ein Koralle-Kreis legt (das „+“ dreht sich zum „×“)
 */
export function arcMenu({ origin, items, dir = 'down-left', chip = null, dim = true, trigger = null }) {
  closeArc();
  return new Promise(resolve => {
    const up = dir === 'up';
    const n = items.length;
    const GAP = 58, START = up ? 76 : 64, BULGE = 64;
    // Bogen: gleichmäßige Schritte entlang der Achse, seitliche Auswölbung per Sinus → weiche Kurve
    const pos = items.map((_, i) => {
      const side = 20 + BULGE * Math.sin(Math.PI * (i + 0.5) / n);
      const along = START + i * GAP;
      return up ? { x: side - 8, y: -along } : { x: -side, y: along };
    });
    const L = document.createElement('div');
    L.className = `am-layer am-${up ? 'up' : 'dl'}${dim ? '' : ' am-nodim'}`;
    const at = `left:${origin.x}px;top:${origin.y}px`;
    const last = pos[n - 1] || { x: 0, y: 0 };
    L.innerHTML = `${dim ? '<div class="am-dim"></div>' : ''}
      ${items.map((it, i) => `<button class="am-item" role="menuitem" data-v="${esc(it.value)}" style="${at};--x:${pos[i].x.toFixed(1)}px;--y:${pos[i].y.toFixed(1)}px;--d:${i * 30}ms;--r:${(n - 1 - i) * 22}ms">
        <span class="am-bub tone-${it.tone || 'coral'}">${icon(it.icon)}</span><span class="am-pill">${esc(it.label)}</span></button>`).join('')}
      ${chip ? `<button class="am-item am-chip" role="menuitem" data-v="${esc(chip.value)}" style="${at};--x:${(up ? last.x : -20).toFixed(1)}px;--y:${(last.y + (up ? -GAP : GAP)).toFixed(1)}px;--d:${n * 30}ms;--r:0ms"><span class="am-pill">${esc(chip.label)}</span></button>` : ''}
      ${trigger ? (() => { const r = trigger.getBoundingClientRect(); return `<button class="am-close" aria-label="Schließen" style="left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px">${icon('plus')}</button>`; })() : ''}`;
    L.setAttribute('role', 'menu');
    document.body.appendChild(L);

    let done = false;
    const onKey = e => { if (e.key === 'Escape') close(null); };
    const onVis = () => { if (document.hidden) close(null, true); };
    function close(v, instant = false) {
      if (done) return; done = true;
      if (cur?.L === L) cur = null;
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
      L.classList.remove('open'); L.classList.add('closing');
      const end = () => L.remove();
      if (instant) end(); else setTimeout(end, 320);
      resolve(v);
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVis);
    L.addEventListener('click', e => {
      const it = e.target.closest('.am-item');
      if (it) { haptic(); close(it.dataset.v); return; }
      close(null);
    });
    cur = { L, close };
    haptic();
    // Startzustand einmal malen lassen, dann aufklappen (nur Klassenwechsel → reine CSS-Transitions)
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!done) L.classList.add('open'); }));
  });
}
