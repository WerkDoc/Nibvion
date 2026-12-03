// ================= Aufräumen: Karten sortieren sich mit Federphysik · optional Schütteln =================
// Sortierung gilt nur für die Ansicht (Dokumente werden nicht verändert). Alles lokal.
import { haptic } from './ui.js';
import { reducedMotion } from './fx.js';

export const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';

// Typ aus dem Namen ableiten (Dokumente tragen kein Typ-Feld)
const TYPES = [
  ['Rechnung', /rechnung|invoice|beleg|quittung|kassenbon/i],
  ['Vertrag', /vertrag|vereinbarung|kündigung|kuendigung/i],
  ['Scan', /scan/i],
  ['Foto', /foto|photo|img_|bild|\.(jpe?g|png|heic)/i],
  ['Formular', /formular|antrag|bogen/i],
  ['Angebot', /angebot|offerte|kostenvoranschlag/i],
];
export const typeOf = d => (TYPES.find(([, re]) => re.test(d.name || '')) || ['Sonstige'])[0];

/** mode: 'date' (neueste zuerst) | 'type' (nach Typ, darin neueste zuerst) */
export function tidySort(docs, mode) {
  const byNew = (a, b) => (b.updated || 0) - (a.updated || 0);
  if (mode !== 'type') return docs.sort(byNew);
  return docs.sort((a, b) => typeOf(a).localeCompare(typeOf(b), 'de') || byNew(a, b));
}

/** Positionen der Zeilen merken … */
export const snapRows = list => new Map([...list.querySelectorAll('.doc-row[data-id]')].map(r => [r.dataset.id, r.getBoundingClientRect().top]));

/** … und nach dem Neuaufbau mit Federkurve gestaffelt an die neue Stelle einrasten lassen */
export function springIn(list, before) {
  const rows = [...list.querySelectorAll('.doc-row[data-id]')];
  const reduce = reducedMotion();
  let n = 0;
  rows.forEach(r => {
    r.style.animation = 'none';                       // fadeUp-Einblendung des Neuaufbaus unterdrücken
    const a = before.get(r.dataset.id); if (a == null || reduce || !r.animate) return;
    const dy = a - r.getBoundingClientRect().top;
    if (Math.abs(dy) < 1) return;
    const delay = Math.min(n++, 10) * 45;
    r.animate([{ transform: `translate3d(0,${dy}px,0) scale(.96)` }, { transform: 'translate3d(0,0,0) scale(1)' }],
      { duration: 620, delay, easing: SPRING, fill: 'backwards' });
    setTimeout(haptic, delay + 380);                  // kurzes Einrasten
  });
  return n;
}

// ---------- Schütteln (devicemotion) ----------
const KEY = 'nibvion.shakeTidy';
export const shakeEnabled = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export const shakeSupported = () => typeof DeviceMotionEvent !== 'undefined';
let on = null, last = 0, hits = [];

/** iOS 13+: Erlaubnis nur aus einem Tipp heraus erfragbar */
export async function enableShake(onShake) {
  if (!shakeSupported()) return false;
  try {
    if (typeof DeviceMotionEvent.requestPermission === 'function' && (await DeviceMotionEvent.requestPermission()) !== 'granted') return false;
  } catch { return false; }
  try { localStorage.setItem(KEY, '1'); } catch {}
  listen(onShake);
  return true;
}
export function disableShake() { try { localStorage.setItem(KEY, '0'); } catch {} if (on) removeEventListener('devicemotion', on); on = null; }
/** Beim Start: nur wieder aktivieren, wenn Erlaubnis schon erteilt wurde (kein Dialog ohne Tipp) */
export function resumeShake(onShake) {
  if (!shakeEnabled() || !shakeSupported()) return;
  if (typeof DeviceMotionEvent.requestPermission === 'function') return;   // iOS: erst nach Tipp erneut erlauben (siehe Button)
  listen(onShake);
}
function listen(onShake) {
  if (on) removeEventListener('devicemotion', on);
  on = e => {
    const a = e.accelerationIncludingGravity || e.acceleration; if (!a) return;
    const g = Math.hypot(a.x || 0, a.y || 0, a.z || 0);
    const now = Date.now();
    if (Math.abs(g - 9.8) < 14 && g < 24) return;     // nur kräftige Ausschläge zählen
    hits = hits.filter(t => now - t < 700); hits.push(now);
    if (hits.length >= 4 && now - last > 2500) { last = now; hits = []; onShake(); }   // Cooldown 2,5 s
  };
  addEventListener('devicemotion', on, { passive: true });
}
