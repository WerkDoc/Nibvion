// ================= Zeitreise: Versions-Snapshots =================
// Schlanke Zwischenstände pro Dokument – nur lokal (IndexedDB), nie in der Cloud:
//   versions:  { id, doc, t, label, hash, objs (JSON), size, orig }      – klein (Metadaten + Objekte)
//   verblobs:  { id: doc + ':' + hash, doc, data, gz }                    – PDF-Bytes, gzip-komprimiert
// Gleiche PDF-Bytes werden nur einmal abgelegt (Objekt-Änderungen kosten fast keinen Platz).
// Max. MAX Versionen pro Dokument; die älteste wird automatisch bereinigt (das „Original“ bleibt, solange es geht).
// Schreiben nur mit db.rawPut/rawDel → kein Cloud-Sync-Hook.
import { db, uid } from './db.js';

export const MAX = 8;

// ---------- Hilfen ----------
const u8 = b => b instanceof Uint8Array ? b : new Uint8Array(b);
async function hashOf(bytes) {
  const a = u8(bytes);
  try {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', a));
    return Array.from(d.slice(0, 12), x => x.toString(16).padStart(2, '0')).join('');
  } catch {
    // Fallback ohne WebCrypto: FNV-1a über Stichproben + Länge
    let h = 2166136261; const step = Math.max(1, Math.floor(a.length / 65536));
    for (let i = 0; i < a.length; i += step) { h ^= a[i]; h = Math.imul(h, 16777619); }
    return 'f' + (h >>> 0).toString(16) + a.length.toString(16);
  }
}
const canGz = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
async function pipe(bytes, Stream) {
  const s = new Blob([u8(bytes)]).stream().pipeThrough(new Stream('gzip'));
  return await new Response(s).arrayBuffer();
}
async function pack(bytes) {
  if (canGz) {
    try { const z = await pipe(bytes, CompressionStream); if (z.byteLength < u8(bytes).byteLength * 0.97) return { data: z, gz: true }; } catch {}
  }
  const a = u8(bytes); return { data: a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength), gz: false };
}
async function unpack(rec) { return rec.gz ? await pipe(rec.data, DecompressionStream) : rec.data; }

// ---------- Kurzbeschreibung aus dem Unterschied ----------
const NAMES = {
  stamp: 'Stempel', sig: 'Unterschrift', image: 'Bild', ink: 'Zeichnung', text: 'Text', highlight: 'Markierung',
  underline: 'Unterstreichung', strike: 'Durchstreichung', note: 'Notiz', whiteout: 'Abdeckung',
  measure: 'Messung', voice: 'Sprachnotiz', slot: 'Empfängerfeld',
};
const kindOf = o => o.stamp ? 'stamp' : o.kindTag === 'sig' ? 'sig' : o.type;
const nameOf = k => NAMES[k] || 'Element';
export function describe(prevObjs, curObjs) {
  const A = new Map((prevObjs || []).map(o => [o.id, o])), B = new Map((curObjs || []).map(o => [o.id, o]));
  const add = {}, del = {}, mod = {};
  const inc = (m, k) => { m[k] = (m[k] || 0) + 1; };
  for (const [id, o] of B) { const p = A.get(id); if (!p) inc(add, kindOf(o)); else if (JSON.stringify(p) !== JSON.stringify(o)) inc(mod, kindOf(o)); }
  for (const [id, o] of A) if (!B.has(id)) inc(del, kindOf(o));
  const parts = [];
  const say = (m, verb) => Object.entries(m).sort((a, b) => b[1] - a[1]).forEach(([k, n]) => parts.push(`${nameOf(k)}${n > 1 ? ` ×${n}` : ''} ${verb}`));
  say(add, 'hinzugefügt'); say(mod, 'geändert'); say(del, 'entfernt');
  if (!parts.length) return '';
  return parts.slice(0, 2).join(' · ') + (parts.length > 2 ? ' …' : '');
}

// ---------- Lesen ----------
export async function list(docId) {
  const all = await db.all('versions').catch(() => []);
  return all.filter(v => v.doc === docId).sort((a, b) => a.t - b.t);
}
export async function bytesOf(v) {
  const rec = await db.get('verblobs', v.doc + ':' + v.hash);
  if (!rec) throw new Error('Version nicht gefunden');
  return await unpack(rec);
}

// ---------- Schreiben (strikt nacheinander) ----------
let chain = Promise.resolve();
const queue = fn => (chain = chain.then(fn, fn).catch(e => { console.warn('Versionen:', e); }));

/**
 * Stand sichern. objs: Array oder JSON-String. label: Kurzbeschreibung (leer → aus dem Unterschied
 * zur letzten Version bzw. „Original“). Gleicher Stand wie die neueste Version → wird übersprungen.
 */
export function save(docId, bytes, objs, label = '') {
  if (!docId || !bytes) return Promise.resolve();
  const json = typeof objs === 'string' ? objs : JSON.stringify(objs || []);
  return queue(async () => {
    const hash = await hashOf(bytes);
    const vs = await list(docId);
    const last = vs[vs.length - 1];
    if (last && last.hash === hash && last.objs === json) return;
    if (!label) {
      if (!last) label = 'Original';
      else {
        label = describe(JSON.parse(last.objs || '[]'), JSON.parse(json));
        if (!label) label = last.hash !== hash ? 'PDF geändert' : 'Bearbeitet';
      }
    }
    const key = docId + ':' + hash;
    if (!(await db.has('verblobs', key))) {           // nur prüfen, nicht das ganze PDF laden
      const p = await pack(bytes);
      await db.rawPut('verblobs', { id: key, doc: docId, ...p });
    }
    const v = { id: 'v' + uid(), doc: docId, t: Date.now(), label, hash, objs: json, size: u8(bytes).byteLength, orig: !last };
    await db.rawPut('versions', v);
    await prune(docId);
    return v;
  });
}

async function prune(docId) {
  let vs = await list(docId);
  while (vs.length > MAX) {
    // Älteste zuerst bereinigen – das Original möglichst behalten
    const victim = vs.find(v => !v.orig && v !== vs[vs.length - 1]) || vs[0];
    await db.rawDel('versions', victim.id);
    vs = vs.filter(v => v !== victim);
  }
  const used = new Set(vs.map(v => v.doc + ':' + v.hash));
  const blobs = await db.keys('verblobs').catch(() => []);
  for (const k of blobs) if (typeof k === 'string' && k.startsWith(docId + ':') && !used.has(k)) await db.rawDel('verblobs', k);
}

export function remove(v) {
  return queue(async () => { await db.rawDel('versions', v.id); await prune(v.doc); });
}

// Aufräumen beim Start: Versionen von Dokumenten, die es nicht mehr gibt
export function sweep() {
  return queue(async () => {
    const docs = new Set(await db.keys('docs'));
    const vs = await db.all('versions').catch(() => []);
    for (const v of vs) if (!docs.has(v.doc)) await db.rawDel('versions', v.id);
    const blobs = await db.keys('verblobs').catch(() => []);
    for (const k of blobs) { const d = String(k).slice(0, String(k).lastIndexOf(':')); if (!docs.has(d)) await db.rawDel('verblobs', k); }
  });
}
