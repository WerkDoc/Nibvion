// ================= Duplikat-Detektor beim Import =================
// Alles lokal: SHA-256 der Datei (crypto.subtle) + kurzer Text-Fingerabdruck der ersten Seite.
// Dokumente in gesperrten Ordnern werden nie verglichen (ihr Name würde sonst verraten, dass sie existieren).
import { db } from './db.js';
import { sheet, esc, haptic, busy } from './ui.js';
import { isDeleted } from './trash.js';
import { isHidden } from './lock.js';

export async function sha256Hex(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf instanceof ArrayBuffer ? buf : buf.buffer ? buf : new Uint8Array(buf));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Kurzer Fingerabdruck aus dem Text der ersten Seite (Groß-/Kleinschreibung, Leer- & Sonderzeichen egal). '' = zu wenig Text. */
export async function fingerprint(text) {
  const t = String(text || '').toLowerCase().replace(/[^a-z0-9äöüß]+/g, '').slice(0, 800);
  if (t.length < 40) return '';
  return (await sha256Hex(new TextEncoder().encode(t))).slice(0, 16);
}

async function fpOfBytes(buf) {
  let pdf;
  try {
    const { loadPdf, closePdf } = await import('./pdfcore.js');
    pdf = await loadPdf(buf);
    const tc = await (await pdf.getPage(1)).getTextContent();
    const fp = await fingerprint(tc.items.map(i => i.str).join(' '));
    closePdf(pdf);
    return fp;
  } catch { try { pdf && (await import('./pdfcore.js')).closePdf(pdf); } catch {} return ''; }
}

// Vorhandene Dokumente mit Hash versehen (einmalig, wird in den Metadaten zwischengespeichert, nur lokal)
async function index() {
  const docs = (await db.all('docs')).filter(d => !isDeleted(d) && !isHidden(d));
  const out = [];
  for (const d of docs) {
    if (!(d.hash && d.hashAt === d.updated)) {
      try {
        const f = await db.get('files', d.id); if (!f) continue;
        const cur = await db.get('docs', d.id); if (!cur) continue;
        cur.hash = await sha256Hex(f.data);
        cur.fp = await fingerprint(cur.textIdx?.pages?.[0] || '');
        cur.hashAt = cur.updated;
        await db.rawPut('docs', cur);
        out.push(cur); continue;
      } catch { continue; }
    }
    out.push(d);
  }
  return out;
}

export async function findDuplicate(buf) {
  const [hash, docs] = [await sha256Hex(buf), await index()];
  const same = docs.find(d => d.hash === hash);
  if (same) return { doc: same, kind: 'identisch' };
  const fp = await fpOfBytes(buf);
  const alike = fp && docs.find(d => d.fp === fp);
  return alike ? { doc: alike, kind: 'inhaltlich gleich' } : null;
}

function dialog(name, dup) {
  return new Promise(res => {
    let out = 'skip';
    sheet({
      title: 'Bereits vorhanden',
      html: `<p style="margin:0 2px 14px;font-size:15px;line-height:1.45">„${esc(name)}“ ist bereits vorhanden als <b>${esc(dup.doc.name)}</b> <span style="color:var(--text2)">(${dup.kind})</span>.</p>
        <div style="display:flex;flex-direction:column;gap:10px;padding-bottom:6px">
          <button class="btn primary" data-a="skip">Überspringen</button>
          <button class="btn" data-a="keep">Trotzdem speichern</button>
          <button class="btn" data-a="all">Alle Duplikate überspringen</button>
        </div>`,
      onMount(el, api) { el.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { haptic(); out = b.dataset.a; api.close(); }); },
      onClose: () => res(out),
    });
  });
}

/** Neuer Zustand für einen Import-Durchgang */
export const newDupState = () => ({ all: false, skipped: 0 });

/** true = importieren, false = überspringen. Fehler beim Prüfen blockieren den Import nie. */
export async function allowImport(buf, name, st) {
  let dup;
  try { dup = await findDuplicate(buf); } catch (e) { console.warn(e); return true; }
  if (!dup) return true;
  if (!st.all) {
    busy(false);                                   // Lade-Overlay läge sonst über dem Dialog
    const a = await dialog(name, dup);
    busy(true, 'Wird importiert …');
    if (a === 'keep') return true;
    if (a === 'all') st.all = true;
  }
  st.skipped++;
  return false;
}
