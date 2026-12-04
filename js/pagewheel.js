// ================= Seiten-Wählrad: Seitenzahl lange drücken → iOS-Wählrad =================
// Langes Drücken auf die Seitenzahl im Viewer öffnet ein drehbares Wählrad (Scroll-Picker mit
// Einrasten) mit leichtem Klick-Gefühl pro Seite. „Springen“ (oder Tippen auf die Zahl in der Mitte)
// springt zur Seite. Ein kurzer Tipp auf die Seitenzahl öffnet wie bisher die Seiten-Übersicht.
// Das Rad bewegt nur transform/opacity von höchstens 7 Zeilen; Listener hängen am Rad selbst und
// verschwinden mit dem Sheet, die Animationsschleife wird beim Schließen abgebrochen.
import { sheet, haptic, toast } from './ui.js';

const ITEM = 44;           // Zeilenhöhe (px) – muss zu .pw-i in css/app.css passen
const HOLD = 480;          // ms bis zum Langdruck
const SLOP = 10;           // px Bewegung, ab der es kein Langdruck mehr ist

// ----- Haptik: vibrate (Android) bzw. iOS-18-Schalter-Trick; auf anderen Geräten still -----
let sw = null;
function tick() {
  try { if (navigator.vibrate) return void navigator.vibrate(5); } catch {}
  try {
    if (!sw) {
      sw = document.createElement('label'); sw.setAttribute('aria-hidden', 'true');
      sw.style.cssText = 'position:fixed;left:-40px;top:-40px;width:1px;height:1px;opacity:.01;pointer-events:none;overflow:hidden';
      sw.innerHTML = '<input type="checkbox" switch tabindex="-1">'; document.body.appendChild(sw);
    }
    sw.firstChild.click();
  } catch {}
}
const dropTick = () => { sw?.remove(); sw = null; };

/** Wählrad für Seite 1…n öffnen; apiGo(i) springt (0-basiert) */
export function openPageWheel(api) {
  const n = api.count();
  if (!api.open() || n < 2) return toast('Das PDF hat nur eine Seite');
  let sel = Math.max(0, Math.min(n - 1, api.current())), raf = 0, styled = [];
  let list, items;

  sheet({
    title: 'Gehe zu Seite',
    html: `<div class="pw-wheel no-swipe"><div class="pw-band"></div><div class="pw-list" data-list tabindex="0" role="listbox" aria-label="Seitenzahl">
        ${Array.from({ length: n }, (_, i) => `<div class="pw-i" data-i="${i}" role="option">${i + 1}</div>`).join('')}</div>
        <div class="pw-of">von ${n}</div></div>
      <div class="pw-quick"><button class="btn" data-first>Anfang</button><button class="btn" data-last>Ende</button></div>
      <div class="btn-row"><button class="btn" data-c>Abbrechen</button><button class="btn primary" data-ok>Springen</button></div>`,
    onMount(el, sh) {
      list = el.querySelector('[data-list]'); items = list.children;
      const go = () => { const i = sel; sh.close(); setTimeout(() => api.leapTo ? api.leapTo(i) : api.goto(i), 120); };
      const style = () => {
        raf = 0;
        const c = list.scrollTop / ITEM;
        const nxt = Math.max(0, Math.round(c) - 3), end = Math.min(n - 1, Math.round(c) + 3);
        for (const k of styled) if (k < nxt || k > end) { items[k].style.transform = ''; items[k].style.opacity = ''; items[k].classList.remove('on'); }
        styled = [];
        for (let k = nxt; k <= end; k++) {
          const d = k - c, a = Math.min(1, Math.abs(d) / 3);
          items[k].style.transform = `perspective(260px) rotateX(${(-d * 24).toFixed(1)}deg) scale(${(1 - a * 0.22).toFixed(3)})`;
          items[k].style.opacity = (1 - a * 0.72).toFixed(3);
          items[k].classList.toggle('on', Math.abs(d) < 0.5);
          styled.push(k);
        }
        const i = Math.max(0, Math.min(n - 1, Math.round(c)));
        if (i !== sel) { sel = i; tick(); }
      };
      list.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(style); }, { passive: true });
      list.addEventListener('click', e => {
        const t = e.target.closest('[data-i]'); if (!t) return;
        const i = +t.dataset.i;
        if (i === sel) return go();
        list.scrollTo({ top: i * ITEM, behavior: 'smooth' });
      });
      el.querySelector('[data-first]').onclick = () => { haptic(); list.scrollTo({ top: 0, behavior: 'smooth' }); };
      el.querySelector('[data-last]').onclick = () => { haptic(); list.scrollTo({ top: (n - 1) * ITEM, behavior: 'smooth' }); };
      el.querySelector('[data-c]').onclick = () => sh.close();
      el.querySelector('[data-ok]').onclick = () => { haptic(); go(); };
      // Startposition erst nach dem Layout setzen
      requestAnimationFrame(() => { list.scrollTop = sel * ITEM; style(); });
    },
    onClose: () => { if (raf) cancelAnimationFrame(raf); raf = 0; styled = []; dropTick(); },
  });
}

/** Langdruck auf die Seitenzahl-Anzeige registrieren (einmalig) */
export function initPageWheel() {
  const chip = document.getElementById('page-chip'); if (!chip) return;
  let timer = 0, sx = 0, sy = 0, suppress = false;
  const cancel = () => { clearTimeout(timer); timer = 0; };
  chip.addEventListener('pointerdown', async e => {
    suppress = false; sx = e.clientX; sy = e.clientY; cancel();
    timer = setTimeout(async () => {
      timer = 0; suppress = true; haptic();
      const { viewerApi } = await import('./editor.js');
      openPageWheel(viewerApi());
    }, HOLD);
  });
  chip.addEventListener('pointermove', e => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > SLOP) cancel(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => chip.addEventListener(t, cancel));
  // Nach einem Langdruck darf der Tipp-Handler (Seiten-Übersicht) nicht auch noch feuern
  chip.addEventListener('click', e => { if (suppress) { suppress = false; e.stopPropagation(); e.preventDefault(); } });
  chip.addEventListener('contextmenu', e => e.preventDefault());
}
