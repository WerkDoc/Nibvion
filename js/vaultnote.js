// ================= Tresor-Vermerk: geheime Notiz unsichtbar im PDF =================
// Eine vertrauliche Notiz (z. B. ein Passwort) wird mit einer eigenen PIN verschlüsselt
// (Web Crypto: PBKDF2-SHA-256 → AES-256-GCM) und als benutzerdefinierte Eigenschaft „NibvionVault“
// in den Dokument-Metadaten (Info-Dictionary) des PDFs abgelegt. Auf den Seiten ist nichts zu sehen.
// Beim Öffnen eines solchen PDFs erscheint ein dezentes Schloss; erst mit der richtigen PIN wird
// die Notiz entschlüsselt angezeigt. Alles lokal, ohne Netz.
// Hinweis: Der verschlüsselte Block reist mit dem PDF mit (Teilen, Sichern). Wie sicher er ist,
// hängt von der Länge der PIN ab – für Passwörter lieber eine lange PIN / ein Passwort wählen.
import { viewerApi } from './editor.js';
import { icon } from './icons.js';
import { sheet, toast, haptic, esc, confirmDlg } from './ui.js';

const KEY = 'NibvionVault';
const PREFIX = 'NV1.';
const ITER = 400000;
const enc = new TextEncoder(), dec = new TextDecoder();

// ---------- Kryptografie ----------
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function deriveKey(pin, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** Text + PIN → „NV1.“ + Base64(Salz ‖ IV ‖ Chiffre) */
export async function sealNote(text, pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriveKey(pin, salt), enc.encode(text)));
  const out = new Uint8Array(28 + ct.length); out.set(salt, 0); out.set(iv, 16); out.set(ct, 28);
  return PREFIX + b64(out);
}
/** Gegenstück zu sealNote; wirft bei falscher PIN */
export async function openNote(token, pin) {
  const raw = unb64(token.slice(PREFIX.length));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(16, 28) }, await deriveKey(pin, raw.slice(0, 16)), raw.slice(28));
  return dec.decode(pt);
}

// ---------- PDF-Metadaten ----------
const L = () => window.PDFLib;
/** Tresor-Block aus dem geöffneten PDF (pdf.js) lesen, sonst null */
async function readToken(pdf) {
  try {
    const md = await pdf.getMetadata();
    const v = md?.info?.Custom?.[KEY];
    return typeof v === 'string' && v.startsWith(PREFIX) ? v : null;
  } catch { return null; }
}
/** Block in die Metadaten schreiben (token = null → entfernen); liefert die neuen Bytes */
async function writeToken(bytes, token) {
  const { PDFDocument, PDFName, PDFString } = L();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  let info = doc.getInfoDict?.();
  if (!info) { info = doc.context.obj({}); doc.context.trailerInfo.Info = doc.context.register(info); }
  const k = PDFName.of(KEY);
  if (token) info.set(k, PDFString.of(token)); else info.delete(k);
  return doc.save();
}

// ---------- Schloss-Symbol im Viewer ----------
let chip = null, token = null, gen = 0;

async function refresh() {
  const api = viewerApi(), my = ++gen;
  const t = api.pdf() ? await readToken(api.pdf()) : null;
  if (my !== gen) return;
  token = t;
  if (chip) chip.hidden = !t;
}

/** Eigenes Eingabefeld für die PIN (iOS: Zifferntastatur genügt, Buchstaben sind aber erlaubt) */
const pinField = (id, label) => `<label class="vn-lbl" for="${id}">${label}</label>
  <input class="field vn-pin" id="${id}" type="password" inputmode="text" autocomplete="new-password" autocapitalize="off" spellcheck="false" placeholder="mind. 4 Zeichen">`;

const INFO = `<p class="vn-info">${icon('lock')}<span>Die Notiz ist AES-256-verschlüsselt in den Metadaten des PDFs versteckt und auf den Seiten unsichtbar. Merke dir die PIN – ohne sie gibt es <b>keine</b> Wiederherstellung. Der verschlüsselte Block reist beim Teilen mit.</span></p>`;

/** Tresor-Vermerk öffnen: Anlegen (ohne Vermerk) oder Entsperren (mit Vermerk) */
export async function openVaultSheet(api = viewerApi()) {
  if (!api.open()) return;
  await refresh();
  token ? unlockSheet(api) : createSheet(api);
}

function createSheet(api, pre = null) {
  let pin = pre?.pin || '';
  sheet({
    title: 'Tresor-Vermerk',
    html: `${INFO}
      <label class="vn-lbl" for="vn-note">Geheime Notiz</label>
      <textarea class="field vn-note" id="vn-note" rows="4" spellcheck="false" autocapitalize="off" placeholder="Passwort, Code, vertrauliche Info …">${esc(pre?.note || '')}</textarea>
      ${pre ? '' : pinField('vn-p1', 'PIN oder Passwort') + pinField('vn-p2', 'PIN wiederholen')}
      <div class="btn-row"><button class="btn" data-c>Abbrechen</button><button class="btn primary" data-ok>${pre ? 'Speichern' : 'Verstecken'}</button></div>`,
    onMount(el, sh) {
      const note = el.querySelector('#vn-note');
      el.querySelector('[data-c]').onclick = () => sh.close();
      el.querySelector('[data-ok]').onclick = async () => {
        const text = note.value.trim();
        if (!text) return toast('Bitte eine Notiz eingeben', true);
        if (!pre) {
          const a = el.querySelector('#vn-p1').value, b = el.querySelector('#vn-p2').value;
          if (a.length < 4) return toast('Die PIN braucht mindestens 4 Zeichen', true);
          if (a !== b) return toast('Die PINs stimmen nicht überein', true);
          pin = a;
        }
        busy(el, true);
        try {
          const out = await writeToken(api.bytes(), await sealNote(text, pin));
          await api.replaceBytes(out, 'Tresor-Vermerk gespeichert');
          haptic(); sh.close(); toast('Vermerk verschlüsselt im PDF versteckt');
        } catch (e) { console.error(e); busy(el, false); toast('Vermerk konnte nicht gespeichert werden', true); }
      };
    },
    onClose: () => { pin = ''; },
  });
}

function unlockSheet(api) {
  let pin = '';
  sheet({
    title: 'Tresor-Vermerk',
    html: `<div class="vn-stage" data-in><p class="vn-info">${icon('lock')}<span>Dieses PDF enthält einen versteckten, verschlüsselten Vermerk.</span></p>
        ${pinField('vn-pin', 'PIN eingeben')}
        <div class="btn-row"><button class="btn" data-c>Schließen</button><button class="btn primary" data-ok>Entsperren</button></div></div>
      <div class="vn-stage" data-out hidden>
        <label class="vn-lbl">Entschlüsselte Notiz</label>
        <textarea class="field vn-note" rows="5" spellcheck="false" readonly data-txt></textarea>
        <div class="btn-row vn-act"><button class="btn" data-cp>Kopieren</button><button class="btn" data-ed>Ändern</button><button class="btn danger" data-rm>Entfernen</button></div>
        <div class="btn-row"><button class="btn primary" data-done>Fertig</button></div></div>`,
    onMount(el, sh) {
      const inp = el.querySelector('#vn-pin'), txt = el.querySelector('[data-txt]');
      const stageIn = el.querySelector('[data-in]'), stageOut = el.querySelector('[data-out]');
      el.querySelector('[data-c]').onclick = () => sh.close();
      el.querySelector('[data-done]').onclick = () => sh.close();
      const unlock = async () => {
        if (!inp.value) return;
        busy(el, true);
        try {
          const text = await openNote(token, inp.value);
          pin = inp.value; inp.value = '';
          txt.value = text; stageIn.hidden = true; stageOut.hidden = false; haptic();
        } catch {
          // falsche PIN (oder beschädigter Block): kurz bremsen, damit Durchprobieren am Gerät zäh bleibt
          await new Promise(r => setTimeout(r, 700));
          inp.value = ''; inp.classList.remove('vn-shake'); void inp.offsetWidth; inp.classList.add('vn-shake');
          toast('Falsche PIN', true);
        } finally { busy(el, false); }
      };
      el.querySelector('[data-ok]').onclick = unlock;
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') unlock(); });
      el.querySelector('[data-cp]').onclick = async () => {
        try { await navigator.clipboard.writeText(txt.value); haptic(); toast('Kopiert'); } catch { toast('Kopieren nicht möglich', true); }
      };
      el.querySelector('[data-ed]').onclick = () => { const note = txt.value, p = pin; sh.close(); setTimeout(() => createSheet(api, { note, pin: p }), 380); };
      el.querySelector('[data-rm]').onclick = async () => {
        if (!(await confirmDlg('Vermerk entfernen?', 'Die versteckte Notiz wird aus dem PDF gelöscht.', 'Entfernen'))) return;
        try {
          await api.replaceBytes(await writeToken(api.bytes(), null), 'Tresor-Vermerk entfernt');
          sh.close(); toast('Vermerk entfernt');
        } catch (e) { console.error(e); toast('Das hat nicht geklappt', true); }
      };
      setTimeout(() => inp.focus(), 450);
    },
    // Klartext und PIN nicht im Speicher/DOM liegen lassen
    onClose: () => { pin = ''; document.querySelectorAll('.vn-note').forEach(t => { t.value = ''; }); },
  });
}
const busy = (el, on) => el.querySelectorAll('button, input, textarea').forEach(n => { n.disabled = on; });

export function initVaultNote() {
  const host = document.querySelector('#editor .ed-bl'); if (!host) return;
  chip = document.createElement('button');
  chip.className = 'toc-chip vault-chip'; chip.hidden = true;
  chip.setAttribute('aria-label', 'Versteckter Tresor-Vermerk – PIN eingeben');
  chip.innerHTML = icon('lock');
  chip.onclick = () => { haptic(); openVaultSheet(); };
  host.prepend(chip);
  document.addEventListener('nibvion:doc', refresh);
  // Editor geschlossen: Schloss ausblenden
  new MutationObserver(() => { if (!document.getElementById('editor').classList.contains('open')) { gen++; token = null; chip.hidden = true; } })
    .observe(document.getElementById('editor'), { attributes: true, attributeFilter: ['class'] });
}
