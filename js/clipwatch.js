// ================= Zwischenablage-Erkennung: Sendungsnummer, Rechnungsnummer, IBAN =================
// Liest die Zwischenablage nur nach einem Tipp (iOS-Sicherheit) bzw. wenn Safari es beim Öffnen erlaubt,
// sucht lokal im Textindex der entsperrten Dokumente und zeigt eine Koralle-Pille mit 1-Tipp-Sprung.
import { db } from './db.js';
import { icon } from './icons.js';
import { haptic, esc } from './ui.js';
import { isDeleted } from './trash.js';
import { visibleDocs } from './lock.js';
import { reducedMotion } from './fx.js';

const norm = s => String(s || '').toLowerCase().replace(/[\s\-./]/g, '');
const KEY = 'nibvion.clipLast';

/** Erkennt, was in den Text kopiert wurde. Rückgabe: { kind, value } oder null */
export function detect(raw) {
  const t = String(raw || '').trim();
  if (!t || t.length > 80) return null;
  const compact = t.replace(/\s+/g, '').toUpperCase();
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact) && ibanOk(compact)) return { kind: 'IBAN', value: compact };
  // Rechnungsnummer: „RE-2026-0042“, „Rechnung Nr. 12345“, „INV-1001“
  const inv = t.match(/^(?:rechnung(?:s)?(?:[\s-]*(?:nummer|nr\.?))?|re|inv(?:oice)?|rn)[\s:#.\-]*([A-Z0-9][A-Z0-9\-/.]{3,24})$/i);
  if (inv && /\d/.test(inv[1])) return { kind: 'Rechnungsnummer', value: inv[1] };
  // Sendungsnummern: UPS 1Z…, DHL 10–12 Ziffern bzw. JJD…, Hermes 14 Ziffern, DPD 14 Ziffern (+ Prüfziffer)
  if (/^1Z[A-Z0-9]{16}$/.test(compact)) return { kind: 'UPS', value: compact };
  if (/^(JJD|JVGL)\d{10,22}$/.test(compact) || /^\d{20}$/.test(compact)) return { kind: 'DHL', value: compact };
  if (/^\d{14}$/.test(compact)) return { kind: 'Hermes/DPD', value: compact };
  if (/^\d{10,12}$/.test(compact)) return { kind: 'DHL', value: compact };
  return null;
}
function ibanOk(s) {   // Prüfsumme mod 97
  const r = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, c => c.charCodeAt(0) - 55);
  let m = 0; for (const ch of r) m = (m * 10 + +ch) % 97;
  return m === 1;
}

/** Sucht im Textindex (d.textIdx.pages) bzw. Namen der sichtbaren Dokumente */
export async function findDoc(value) {
  const q = norm(value); if (q.length < 4) return null;
  const docs = visibleDocs((await db.all('docs')).filter(d => !isDeleted(d))).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  for (const d of docs) {
    if (norm(d.name).includes(q)) return { doc: d, page: 0 };
    const pages = d.textIdx?.pages || [];
    for (let i = 0; i < pages.length; i++) if (norm(pages[i]).includes(q)) return { doc: d, page: i };
  }
  return null;
}

let pill = null, timer = 0;
export function hidePill() { clearTimeout(timer); if (!pill) return; const p = pill; pill = null; p.classList.remove('show'); setTimeout(() => p.remove(), 400); }
function showPill(info, hit, openDoc) {
  hidePill();
  const p = pill = document.createElement('button');
  p.className = 'clip-pill';
  p.innerHTML = `${icon('search')}<span class="cp-t"><small>${esc(info.kind)} in Zwischenablage</small><b>Treffer gefunden: ${esc(hit.doc.name)}</b></span><span class="cp-go">Öffnen ${icon('chevronRight')}</span>`;
  p.onclick = () => { haptic(); hidePill(); openDoc(hit.doc.id, 'view', hit.page); };
  document.body.appendChild(p);
  requestAnimationFrame(() => p.classList.add('show'));
  haptic();
  timer = setTimeout(hidePill, 9000);
}

let busy = false;
async function check(openDoc) {
  if (busy || document.hidden || document.body.classList.contains('in-editor') || document.querySelector('.sheet, .busy')) return;
  busy = true;
  try {
    const txt = await navigator.clipboard.readText();
    const info = detect(txt); if (!info) return;
    const sig = info.value;
    let seen = ''; try { seen = sessionStorage.getItem(KEY) || ''; } catch {}
    if (seen === sig) return;                       // dieselbe Nummer nicht wiederholt anzeigen
    try { sessionStorage.setItem(KEY, sig); } catch {}
    const hit = await findDoc(info.value);
    if (hit) showPill(info, hit, openDoc);
  } catch { /* Zugriff verweigert oder nicht unterstützt – still ignorieren */ }
  finally { busy = false; }
}

export function initClipWatch({ openDoc }) {
  // Standardmäßig AUS: Das Lesen der Zwischenablage löst auf dem iPhone bei jedem App-Wechsel die „Einsetzen“-Blase aus.
  let on = false; try { on = localStorage.getItem('nibvion.clipwatch') === '1'; } catch {}
  if (!on || !navigator.clipboard?.readText) return;
  const run = () => check(openDoc);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(run, 350); });
  // iOS Safari erlaubt Lesen nur nach Nutzergeste → erster Tipp nach dem Öffnen löst die Prüfung aus
  let armed = true;
  const arm = () => { armed = true; };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) arm(); });
  document.addEventListener('pointerup', () => { if (armed) { armed = false; run(); } }, { passive: true });
  setTimeout(run, 1800);
}
