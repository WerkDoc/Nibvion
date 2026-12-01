// ================= Tresor-Backup (.nibvion): verschlüsseltes Komplett-Backup =================
// Sichert ALLES aus IndexedDB (docs inkl. Tags/Favoriten/Lesefortschritt/Papierkorb, files = PDF-Bytes
// und Ausweis-Fotos, assets = Ordner/Unterordner inkl. Sperr-Metadaten, Unterschriften, Stempel,
// scans = Scan-Originale) plus die Einstellungen (Quick-Dock-Pins, Workflows, Favoriten-Werkzeuge …).
//
// Krypto (nur Web Crypto API):
//   Schlüssel = PBKDF2-SHA-256(Passwort, Zufalls-Salt 16 B, ITER Runden) → AES-256-GCM.
//   Der Klartext wird in Blöcken (CHUNK) verschlüsselt – so bleibt der Speicherbedarf auf dem iPhone
//   klein und der Fortschrittsbalken ehrlich. Jeder Block hat eine eigene Nonce (8 B Zufall + 4 B Zähler)
//   und als AAD den kompletten Header + Blocknummer + „letzter Block“-Flag → Header-Manipulation,
//   Vertauschen, Weglassen oder Anhängen von Blöcken fällt beim GCM-Tag auf.
//
// Dateiaufbau (Big Endian):
//   Header 64 B: „NIBVAULT“ | fmt u8 | kdf u8 | cipher u8 | 0 | iter u32 | chunk u32 | salt 16 B |
//                nonce-Präfix 8 B | 0 u32 | Klartext-Länge u64 | Blockanzahl u32 | 0 u32
//   danach die Blöcke: je (Blocklänge + 16 B GCM-Tag)
// Klartext: „NBPL“ | Manifest-Länge u32 | Manifest (JSON) | Binärbereich (Blobs/ArrayBuffer hintereinander)
import { db } from './db.js';
import { icon } from './icons.js';
import { sheet, toast, busy, esc, haptic, confirmDlg, fmtSize, fmtDate } from './ui.js';
import { lockSvg, vaultLock } from './vaultlock.js';
import { downloadBytes } from './editor.js';

const MAGIC = 'NIBVAULT', FMT = 1, KDF_PBKDF2 = 1, CIPHER_GCM_CHUNKED = 1;
const HEAD = 64, TAG = 16, CHUNK = 4 * 1024 * 1024;
const ITER = 400000, ITER_MIN = 200000, ITER_MAX = 5000000;
const STORES = ['docs', 'files', 'assets', 'scans'];
const SETTINGS_KEY = 'nibvion.settings';
// Gerätebezogenes bleibt auf dem Gerät: Cloud-Zugang/-Status, Absturz-/Notfall-Infos, Backup-Zeitstempel
const SKIP_SETTINGS = new Set(['cloudUrl', 'cloudAnon', 'cloudLast', 'lastCrash', 'safeDocs', 'lastBackup', 'lastVault']);
const EXTRA_LS = ['nibvion.ttsRate'];
const BIN = '$nb';
const TYPED = { Uint8Array, Int8Array, Uint8ClampedArray, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array };
const te = new TextEncoder(), td = new TextDecoder();

export class VaultError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

// ---------- kleine Helfer ----------
const u32 = (v, o, n) => v.setUint32(o, n >>> 0);
const u64 = (v, o, n) => { v.setUint32(o, Math.floor(n / 2 ** 32)); v.setUint32(o + 4, n >>> 0); };
const r64 = (v, o) => v.getUint32(o) * 2 ** 32 + v.getUint32(o + 4);
const pad = n => String(n).padStart(2, '0');
export function vaultName(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_Nibvion_Tresor.nibvion`; }
const tick = () => new Promise(r => setTimeout(r, 0));

async function deriveKey(pw, salt, iter) {
  const base = await crypto.subtle.importKey('raw', te.encode(pw.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
function chunkIv(prefix, i) { const iv = new Uint8Array(12); iv.set(prefix, 0); new DataView(iv.buffer).setUint32(8, i); return iv; }
function chunkAad(head, i, last) { const a = new Uint8Array(HEAD + 5); a.set(head, 0); const v = new DataView(a.buffer); v.setUint32(HEAD, i); v.setUint8(HEAD + 4, last ? 1 : 0); return a; }

// ---------- Serialisieren: Binärdaten aus den Datensätzen herauslösen ----------
function packer() {
  const parts = [], bins = []; let off = 0;
  const add = (part, t, m, n) => { bins.push([off, n]); parts.push(part); off += n; return { [BIN]: 'bin', i: bins.length - 1, t, m }; };
  const pack = v => {
    if (v === null || typeof v !== 'object') return typeof v === 'number' && !isFinite(v) ? null : v;
    if (v instanceof Blob) return add(v, 'blob', v.type || '', v.size);
    if (v instanceof ArrayBuffer) return add(v, 'ab', '', v.byteLength);
    if (ArrayBuffer.isView(v)) {
      const t = v.constructor?.name in TYPED ? v.constructor.name : 'Uint8Array';
      return add(new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice(), t, '', v.byteLength);
    }
    if (v instanceof Date) return { [BIN]: 'date', v: v.getTime() };
    if (v instanceof Map) return { [BIN]: 'map', v: [...v].map(pack) };
    if (v instanceof Set) return { [BIN]: 'set', v: [...v].map(pack) };
    if (Array.isArray(v)) return v.map(pack);
    const o = {}; for (const k of Object.keys(v)) o[k] = pack(v[k]); return o;
  };
  return { pack, parts, bins, size: () => off };
}

function unpacker(plain, base, bins) {
  const unpack = async v => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) { const a = []; for (const x of v) a.push(await unpack(x)); return a; }
    const tag = v[BIN];
    if (tag === 'bin') {
      const [o, n] = bins[v.i] || [];
      if (o === undefined || base + o + n > plain.size) throw new VaultError('corrupt', 'Binärdaten fehlen');
      const b = plain.slice(base + o, base + o + n, v.m || '');
      if (v.t === 'blob') return b;
      const ab = await b.arrayBuffer();
      return v.t === 'ab' ? ab : new (TYPED[v.t] || Uint8Array)(ab);
    }
    if (tag === 'date') return new Date(v.v);
    if (tag === 'map') return new Map(await unpack(v.v));
    if (tag === 'set') return new Set(await unpack(v.v));
    const o = {}; for (const k of Object.keys(v)) o[k] = await unpack(v[k]); return o;
  };
  return unpack;
}

function readSettings() {
  let s = {}; try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; } catch {}
  const out = {}; for (const k of Object.keys(s)) if (!SKIP_SETTINGS.has(k)) out[k] = s[k];
  return out;
}

// ---------- Export ----------
export async function summarize() {
  const docs = await db.all('docs'), assets = await db.all('assets');
  const live = docs.filter(d => !d.deletedAt);
  return {
    docs: live.length, trashed: docs.length - live.length,
    folders: assets.filter(a => a.kind === 'folder').length,
    locked: assets.filter(a => a.kind === 'folder' && a.lock?.hash).length,
    sigs: assets.filter(a => a.kind === 'sig' || a.kind === 'stamp').length,
    tagged: live.filter(d => d.tags?.length).length,
  };
}

export async function createVault(password, version, onProgress = () => {}) {
  if (!password) throw new VaultError('pw', 'Kein Passwort');
  const P = packer(), stores = {}, counts = {};
  // 1) Alle Datensätze einzeln lesen (Dateien nacheinander → kein riesiges getAll im Speicher)
  const keys = {}; let total = 0, done = 0;
  for (const s of STORES) { keys[s] = await db.keys(s).catch(() => []); total += keys[s].length; }
  for (const s of STORES) {
    stores[s] = [];
    for (const k of keys[s]) {
      const rec = await db.get(s, k);
      if (rec) stores[s].push(P.pack(rec));
      if (++done % 4 === 0 || done === total) { onProgress(0.35 * done / Math.max(1, total), `Daten werden gelesen … ${done} / ${total}`); await tick(); }
    }
    counts[s] = stores[s].length;
  }
  const local = {}; for (const k of EXTRA_LS) { try { const v = localStorage.getItem(k); if (v !== null) local[k] = v; } catch {} }
  const manifest = {
    app: 'Nibvion', kind: 'tresor', fmt: FMT, version, created: Date.now(),
    counts, binBytes: P.size(), bins: P.bins, stores, settings: readSettings(), local,
  };
  const mBytes = te.encode(JSON.stringify(manifest));
  const pre = new Uint8Array(8); pre.set(te.encode('NBPL')); new DataView(pre.buffer).setUint32(4, mBytes.length);
  const plain = new Blob([pre, mBytes, ...P.parts]);
  stores.docs = stores.files = null;   // Referenzen freigeben

  // 2) Schlüssel ableiten
  onProgress(0.37, 'Schlüssel wird abgeleitet …'); await tick();
  const salt = crypto.getRandomValues(new Uint8Array(16)), prefix = crypto.getRandomValues(new Uint8Array(8));
  const n = Math.max(1, Math.ceil(plain.size / CHUNK));
  const head = new Uint8Array(HEAD), hv = new DataView(head.buffer);
  head.set(te.encode(MAGIC), 0); hv.setUint8(8, FMT); hv.setUint8(9, KDF_PBKDF2); hv.setUint8(10, CIPHER_GCM_CHUNKED);
  u32(hv, 12, ITER); u32(hv, 16, CHUNK); head.set(salt, 20); head.set(prefix, 36); u64(hv, 48, plain.size); u32(hv, 56, n);
  const key = await deriveKey(password, salt, ITER);

  // 3) Blockweise verschlüsseln
  const out = [head];
  for (let i = 0; i < n; i++) {
    const pt = await plain.slice(i * CHUNK, Math.min(plain.size, (i + 1) * CHUNK)).arrayBuffer();
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: chunkIv(prefix, i), additionalData: chunkAad(head, i, i === n - 1), tagLength: 128 }, key, pt);
    out.push(new Uint8Array(ct));
    onProgress(0.4 + 0.6 * (i + 1) / n, `Wird verschlüsselt … ${Math.round(100 * (i + 1) / n)} %`);
    await tick();
  }
  const blob = new Blob(out, { type: 'application/octet-stream' });
  return { blob, name: vaultName(), size: blob.size, counts };
}

export async function shareVault(blob, name) {
  const file = new File([blob], name, { type: 'application/octet-stream' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  downloadBytes(blob, name, 'application/octet-stream');
  return true;
}
export function saveVault(blob, name) { downloadBytes(blob, name, 'application/octet-stream'); return true; }

// ---------- Import ----------
// Schritt 1: Header prüfen (ohne Passwort)
export async function openVault(file) {
  if (!file || file.size < HEAD + TAG) throw new VaultError('format', 'Keine Nibvion-Tresor-Datei');
  const head = new Uint8Array(await file.slice(0, HEAD).arrayBuffer()), hv = new DataView(head.buffer);
  if (td.decode(head.subarray(0, 8)) !== MAGIC) throw new VaultError('format', 'Keine Nibvion-Tresor-Datei');
  const fmt = hv.getUint8(8);
  if (fmt > FMT || hv.getUint8(9) !== KDF_PBKDF2 || hv.getUint8(10) !== CIPHER_GCM_CHUNKED) throw new VaultError('version', 'Diese Tresor-Datei stammt aus einer neueren Nibvion-Version – bitte erst die App aktualisieren');
  const iter = hv.getUint32(12), chunk = hv.getUint32(16), plainSize = r64(hv, 48), n = hv.getUint32(56);
  if (iter < ITER_MIN || iter > ITER_MAX || chunk < 1024 || chunk > 64 * 1024 * 1024 || !n || n !== Math.max(1, Math.ceil(plainSize / chunk))) throw new VaultError('corrupt', 'Die Tresor-Datei ist beschädigt');
  if (file.size !== HEAD + plainSize + n * TAG) throw new VaultError('corrupt', 'Die Tresor-Datei ist unvollständig oder beschädigt');
  return { file, head, iter, chunk, plainSize, n, salt: head.slice(20, 36), prefix: head.slice(36, 44) };
}

const ctRange = (v, i) => { const s = HEAD + i * (v.chunk + TAG); const len = Math.min(v.chunk, v.plainSize - i * v.chunk) + TAG; return [s, s + len]; };
async function decChunk(v, key, i) {
  const [a, b] = ctRange(v, i);
  const ct = await v.file.slice(a, b).arrayBuffer();
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: chunkIv(v.prefix, i), additionalData: chunkAad(v.head, i, i === v.n - 1), tagLength: 128 }, key, ct);
}

// Schritt 2: Passwort prüfen – entschlüsselt nur den ersten Block. null = falsches Passwort.
export async function unlockVault(v, password) {
  const key = await deriveKey(password, v.salt, v.iter);
  try { const first = await decChunk(v, key, 0); return { key, first }; }
  catch { return null; }
}

// Schritt 3: Alles entschlüsseln (jeder GCM-Tag wird geprüft) und Manifest lesen. Es wird NICHTS geschrieben.
export async function decryptVault(v, unlocked, onProgress = () => {}) {
  const parts = [unlocked.first];
  for (let i = 1; i < v.n; i++) {
    try { parts.push(await decChunk(v, unlocked.key, i)); }
    catch { throw new VaultError('corrupt', 'Die Tresor-Datei ist beschädigt (Prüfsumme stimmt nicht) – es wurde nichts verändert'); }
    onProgress(i / v.n, `Wird entschlüsselt … ${Math.round(100 * i / v.n)} %`);
    if (i % 2 === 0) await tick();
  }
  onProgress(1, 'Wird geprüft …');
  const plain = new Blob(parts); parts.length = 0;
  const pre = new DataView(await plain.slice(0, 8).arrayBuffer());
  if (td.decode(new Uint8Array(pre.buffer, 0, 4)) !== 'NBPL') throw new VaultError('corrupt', 'Unbekannter Inhalt');
  const mLen = pre.getUint32(4);
  if (8 + mLen > plain.size) throw new VaultError('corrupt', 'Die Tresor-Datei ist beschädigt');
  let m; try { m = JSON.parse(await plain.slice(8, 8 + mLen).text()); } catch { throw new VaultError('corrupt', 'Die Tresor-Datei ist beschädigt'); }
  if (m?.app !== 'Nibvion' || m.kind !== 'tresor' || !m.stores) throw new VaultError('format', 'Keine Nibvion-Tresor-Datei');
  if (8 + mLen + (m.binBytes || 0) !== plain.size) throw new VaultError('corrupt', 'Die Tresor-Datei ist unvollständig');
  return { manifest: m, plain, base: 8 + mLen };
}

export function vaultSummary({ manifest: m }) {
  const docs = m.stores.docs || [], assets = m.stores.assets || [];
  const live = docs.filter(d => !d.deletedAt);
  return {
    created: m.created, version: m.version, bytes: m.binBytes || 0,
    docs: live.length, trashed: docs.length - live.length,
    folders: assets.filter(a => a.kind === 'folder').length,
    sigs: assets.filter(a => a.kind === 'sig' || a.kind === 'stamp').length,
  };
}

const arrKey = x => (x && typeof x === 'object' && 'id' in x) ? 'id:' + x.id : JSON.stringify(x);
const union = (a, b) => { const seen = new Set(a.map(arrKey)), out = [...a]; for (const x of b) if (!seen.has(arrKey(x))) { seen.add(arrKey(x)); out.push(x); } return out; };

// Schritt 4: Einspielen. mode = 'merge' (bestehende IDs bleiben, Duplikate werden übersprungen)
// oder 'full' (Stand der Sicherung herstellen). Bei 'full' wird ERST alles geschrieben und DANACH
// Überzähliges entfernt – bricht etwas ab, geht nichts Bestehendes verloren.
export async function restoreVault(data, mode, onProgress = () => {}) {
  const { manifest: m, plain, base } = data;
  const unpack = unpacker(plain, base, m.bins || []);
  const put = (s, v) => s === 'scans' ? db.rawPut(s, v) : db.put(s, v);   // Scan-Originale sind nur lokal (keine Cloud)
  const local = {}, keep = {}; for (const s of STORES) { local[s] = new Set(await db.keys(s).catch(() => [])); keep[s] = new Set(); }
  const total = STORES.reduce((n, s) => n + (m.stores[s]?.length || 0), 0);
  const res = { added: 0, replaced: 0, skipped: 0, removed: 0, docs: 0 };
  let done = 0;
  // Reihenfolge: Ordner/Assets zuerst, dann Dateien, zuletzt Dokument-Metadaten (kein Dokument ohne PDF)
  for (const s of ['assets', 'files', 'scans', 'docs']) {
    for (const raw of m.stores[s] || []) {
      done++;
      const id = raw?.id;
      if (id === undefined || id === null) continue;
      keep[s].add(id);
      if (mode === 'merge' && local[s].has(id)) { res.skipped++; }
      else {
        await put(s, await unpack(raw));
        local[s].has(id) ? res.replaced++ : res.added++;
        if (s === 'docs') res.docs++;
      }
      if (done % 3 === 0 || done === total) { onProgress(0.92 * done / Math.max(1, total), `Wird wiederhergestellt … ${done} / ${total}`); await tick(); }
    }
  }
  if (mode === 'full') {
    onProgress(0.94, 'Alter Stand wird aufgeräumt …');
    const prefs = new Set((await db.all('assets')).filter(a => a.kind === 'prefs').map(a => a.id));   // Cloud-Zugang bleibt
    for (const s of ['docs', 'files', 'scans', 'assets']) {
      for (const id of local[s]) {
        if (keep[s].has(id) || (s === 'assets' && prefs.has(id))) continue;
        await (s === 'scans' ? db.rawDel(s, id) : db.del(s, id)); res.removed++;
      }
    }
  }
  // Einstellungen (Quick-Dock-Pins, Workflows, Werkzeug-Favoriten …)
  onProgress(0.98, 'Einstellungen …');
  let cur = {}; try { cur = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; } catch {}
  const bs = m.settings || {};
  if (mode === 'full') {
    const next = {};
    for (const k of Object.keys(cur)) if (SKIP_SETTINGS.has(k)) next[k] = cur[k];
    for (const k of Object.keys(bs)) if (!SKIP_SETTINGS.has(k)) next[k] = bs[k];
    cur = next;
  } else {
    for (const k of Object.keys(bs)) {
      if (SKIP_SETTINGS.has(k)) continue;
      if (cur[k] === undefined) cur[k] = bs[k];
      else if (Array.isArray(cur[k]) && Array.isArray(bs[k])) cur[k] = union(cur[k], bs[k]);
    }
  }
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(cur)); } catch {}
  for (const [k, v] of Object.entries(m.local || {})) { if (!EXTRA_LS.includes(k)) continue; try { if (mode === 'full' || localStorage.getItem(k) === null) localStorage.setItem(k, v); } catch {} }
  onProgress(1, 'Fertig');
  return res;
}

// ======================= Oberfläche =======================
function strength(pw) {
  let s = 0;
  if (pw.length >= 8) s++; if (pw.length >= 12) s++; if (pw.length >= 16) s++;
  if (/[a-zäöü]/.test(pw) && /[A-ZÄÖÜ]/.test(pw)) s++; if (/\d/.test(pw)) s++; if (/[^\wäöüÄÖÜß]/.test(pw)) s++;
  return Math.min(4, Math.floor(s * 4 / 6));
}
const STRENGTH = ['Sehr schwach', 'Schwach', 'Okay', 'Gut', 'Sehr stark'];

// Export-Dialog: Passwort wählen → packen → Fertig-Karte mit Teilen/Sichern (frische Nutzer-Geste für navigator.share)
export async function vaultExportFlow({ version, cloud = false, onDone } = {}) {
  const sum = await summarize();
  if (!sum.docs && !sum.trashed && !sum.folders && !sum.sigs) return toast('Es gibt noch nichts zu sichern', true);
  sheet({
    title: '', noHead: true,
    html: `<div class="pin pw tv">
      <div class="pin-lock">${lockSvg()}</div>
      <h3 class="pin-t">Tresor-Backup</h3>
      <p class="pin-s">Alles in einer verschlüsselten Datei: ${sum.docs} Dokument(e)${sum.trashed ? `, ${sum.trashed} im Papierkorb` : ''}, ${sum.folders} Ordner${sum.locked ? ` (${sum.locked} gesperrt)` : ''}, ${sum.sigs} Unterschrift(en)/Stempel, Tags, Quick-Dock & Einstellungen.</p>
      <span class="vl-field" data-wrap><input class="field" type="password" data-pw placeholder="Backup-Passwort (mind. 8 Zeichen)" autocomplete="new-password"></span>
      <input class="field tv-pw2" type="password" data-pw2 placeholder="Passwort wiederholen" autocomplete="new-password">
      <div class="tv-meter" data-meter><i></i><i></i><i></i><i></i><span></span></div>
      <p class="cloud-warn tv-warn">⚠︎ Ohne dieses Passwort lässt sich das Backup nicht öffnen – auch nicht von uns. Gut merken!</p>
      <div class="btn-row"><button class="btn" data-c>Abbrechen</button><button class="btn primary" data-ok disabled>${icon('lock')} Verschlüsseln</button></div>
    </div>`,
    onMount(el, api) {
      const pw = el.querySelector('[data-pw]'), pw2 = el.querySelector('[data-pw2]'), ok = el.querySelector('[data-ok]');
      const wrap = el.querySelector('[data-wrap]'), meter = el.querySelector('[data-meter]'), lk = vaultLock(el);
      let last = 0;
      setTimeout(() => pw.focus(), 350);
      const upd = () => {
        const v = pw.value, st = strength(v);
        lk.progress(Math.min(1, v.length / 12));
        if (v.length > last) lk.tick(wrap); last = v.length;
        meter.dataset.s = v ? st : '';
        meter.querySelector('span').textContent = v ? STRENGTH[st] : '';
        ok.disabled = v.length < 8 || v !== pw2.value;
      };
      pw.oninput = upd; pw2.oninput = upd;
      pw2.onkeydown = e => { if (e.key === 'Enter' && !ok.disabled) ok.click(); };
      el.querySelector('[data-c]').onclick = () => api.close();
      ok.onclick = async () => {
        if (pw.value.length < 8) return toast('Passwort: mindestens 8 Zeichen', true);
        if (pw.value !== pw2.value) { lk.fail(wrap); return toast('Passwörter sind nicht gleich', true); }
        const pass = pw.value; haptic();
        await lk.success(); api.close();
        busy(true, 'Tresor wird gepackt …', { progress: 0 });
        let r;
        try { r = await createVault(pass, version, (p, t) => busy(true, t, { progress: p })); }
        catch (e) { console.error(e); busy(false); return toast(e?.name === 'QuotaExceededError' ? 'Zu wenig Speicher für das Backup' : 'Tresor-Backup fehlgeschlagen', true); }
        busy(false); haptic();
        doneSheet(r, cloud, onDone);
      };
    },
  });
}

function doneSheet(r, cloud, onDone) {
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(1)], 'x.nibvion', { type: 'application/octet-stream' })] }));
  sheet({
    title: '', noHead: true,
    html: `<div class="pin pw tv">
      <div class="pin-lock tv-ok">${icon('check')}</div>
      <h3 class="pin-t">Tresor ist bereit</h3>
      <p class="pin-s"><b>${esc(r.name)}</b><br>${fmtSize(r.size)} · AES-256-GCM verschlüsselt</p>
      <p class="cloud-note" style="text-align:center;margin-top:6px">Sichere die Datei in „Dateien“, iCloud Drive oder auf einem Stick${cloud ? ' – unabhängig von der Nibvion-Cloud' : ''}.</p>
      <div class="btn-row" style="width:100%">${canShare ? `<button class="btn" data-dl>${icon('download')} Laden</button><button class="btn primary" data-sh>${icon('share')} Teilen / Sichern</button>` : `<button class="btn primary" data-dl>${icon('download')} Sichern</button>`}</div>
    </div>`,
    onMount(el, api) {
      const fin = ok => { if (!ok) return; haptic(); onDone?.(); toast('Tresor-Backup gesichert 🔒'); api.close(); };
      el.querySelector('[data-sh]')?.addEventListener('click', async () => fin(await shareVault(r.blob, r.name)));
      el.querySelector('[data-dl]').onclick = () => fin(saveVault(r.blob, r.name));
    },
  });
}

// Passwortabfrage mit Tresor-Schloss. Gibt { key, first } zurück oder null (abgebrochen).
function askVaultPassword(v, name) {
  return new Promise(res => {
    let out = null, fails = 0;
    sheet({
      title: '', noHead: true,
      html: `<div class="pin pw">
        <div class="pin-lock">${lockSvg()}</div>
        <h3 class="pin-t">Tresor öffnen</h3>
        <p class="pin-s" data-sub>„${esc(name)}“ (${fmtSize(v.file.size)}) ist verschlüsselt. Gib das Backup-Passwort ein. Deine Daten bleiben unangetastet, bis du die Wiederherstellung bestätigst.</p>
        <span class="vl-field" data-wrap><input class="field" type="password" data-in placeholder="Backup-Passwort" autocomplete="current-password"></span>
        <div class="btn-row"><button class="btn" data-c>Abbrechen</button><button class="btn primary" data-ok>${icon('unlock')} Öffnen</button></div></div>`,
      onMount(el, api) {
        const inp = el.querySelector('[data-in]'), wrap = el.querySelector('[data-wrap]'), sub = el.querySelector('[data-sub]');
        const okBtn = el.querySelector('[data-ok]'), lk = vaultLock(el);
        let working = false, last = 0;
        setTimeout(() => inp.focus(), 350);
        inp.oninput = () => { const n = inp.value.length; lk.progress(Math.min(1, n / 8)); if (n > last) lk.tick(wrap); last = n; sub.classList.remove('err'); };
        const ok = async () => {
          if (!inp.value || working) return;
          working = true; okBtn.disabled = true; lk.busy(true);
          sub.textContent = 'Schlüssel wird abgeleitet …'; sub.classList.remove('err');
          let r = null; try { r = await unlockVault(v, inp.value); } catch (e) { console.warn(e); }
          if (api.closed) return;
          if (r) { out = r; lk.progress(1); sub.textContent = 'Entsperrt'; haptic(); await lk.success(); api.close(); return; }
          fails++;
          sub.textContent = `Falsches Passwort${fails > 2 ? ` (${fails}. Versuch)` : ''} – oder die Datei ist beschädigt. Es wurde nichts verändert.`;
          sub.classList.add('err');
          await lk.fail(wrap);
          inp.value = ''; last = 0; working = false; okBtn.disabled = false; inp.focus();
        };
        inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
        el.querySelector('[data-c]').onclick = () => api.close();
        okBtn.onclick = ok;
      },
      onClose: () => res(out),
    });
  });
}

function chooseMode(s, cloud) {
  return new Promise(res => {
    let out = null;
    sheet({
      title: 'Tresor wiederherstellen',
      html: `<div class="tv-sum">
          <div class="tv-sum-ic">${icon('archive')}</div>
          <div><b>Sicherung vom ${fmtDate(s.created)}</b><span>${s.docs} Dokument(e)${s.trashed ? ` · ${s.trashed} im Papierkorb` : ''} · ${s.folders} Ordner · ${s.sigs} Unterschrift(en)/Stempel · ${fmtSize(s.bytes)}${s.version ? ` · Nibvion ${esc(s.version)}` : ''}</span></div>
        </div>
        <div class="menu">
          <button class="row" data-m="merge"><span class="row-ic c-green">${icon('plus')}</span><span class="row-main"><span class="row-title">Mit bestehenden Daten zusammenführen</span><span class="row-sub" style="display:block">Neues kommt dazu, vorhandene Dokumente & Ordner bleiben – Duplikate werden übersprungen</span></span><span class="row-end">${icon('chevronRight')}</span></button>
          <button class="row" data-m="full"><span class="row-ic c-red">${icon('restore')}</span><span class="row-main"><span class="row-title">Komplett wiederherstellen</span><span class="row-sub" style="display:block">Exakt den Stand der Sicherung herstellen – was nicht darin ist, wird entfernt${cloud ? ' (auch in der Cloud)' : ''}</span></span><span class="row-end">${icon('chevronRight')}</span></button>
        </div>`,
      onMount(el, api) {
        el.querySelectorAll('[data-m]').forEach(b => b.onclick = async () => {
          haptic();
          if (b.dataset.m === 'full' && !(await confirmDlg('Komplett wiederherstellen?', `Dokumente, Ordner, Unterschriften und Stempel, die nicht in der Sicherung sind, werden entfernt${cloud ? ' – auch in der Nibvion-Cloud' : ''}. Das lässt sich nicht rückgängig machen.`, 'Wiederherstellen'))) return;
          out = b.dataset.m; api.close();
        });
      },
      onClose: () => res(out),
    });
  });
}

// Import-Ablauf: Datei → Header prüfen → Passwort → komplett entschlüsseln & prüfen → Modus wählen → einspielen
export async function vaultImportFlow(file, { cloud = false } = {}) {
  let v;
  try { v = await openVault(file); }
  catch (e) { return toast(e instanceof VaultError ? e.message : 'Datei kann nicht gelesen werden', true); }
  const un = await askVaultPassword(v, file.name);
  if (!un) return;
  busy(true, 'Wird entschlüsselt …', { progress: 0 });
  let data;
  try { data = await decryptVault(v, un, (p, t) => busy(true, t, { progress: p })); }
  catch (e) { console.error(e); busy(false); return toast(e instanceof VaultError ? e.message : 'Tresor konnte nicht geöffnet werden – es wurde nichts verändert', true); }
  busy(false);
  const mode = await chooseMode(vaultSummary(data), cloud);
  if (!mode) return;
  busy(true, 'Wird wiederhergestellt …', { progress: 0 });
  try {
    const r = await restoreVault(data, mode, (p, t) => busy(true, t, { progress: p }));
    busy(false); haptic();
    toast(mode === 'merge'
      ? `${r.docs} Dokument(e) hinzugefügt${r.skipped ? ` · ${r.skipped} Duplikat(e) übersprungen` : ''}`
      : `Wiederhergestellt · ${r.docs} Dokument(e)`);
    setTimeout(() => location.reload(), 1100);
  } catch (e) {
    console.error(e); busy(false);
    toast(e?.name === 'QuotaExceededError' ? 'Zu wenig Speicher auf dem Gerät – bitte Platz schaffen' : 'Wiederherstellen fehlgeschlagen', true);
  }
}
