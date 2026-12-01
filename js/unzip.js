// ================= ZIP entpacken (ohne Bibliothek) =================
// Schlanker Entpacker für ZIP-Archive direkt im Browser: liest das zentrale Verzeichnis,
// entpackt DEFLATE-Einträge mit der nativen DecompressionStream('deflate-raw') und
// STORE-Einträge (unkomprimiert) direkt. ZIP64 (große Archive) und ZIPs im ZIP werden
// unterstützt. Systemmüll (__MACOSX, .DS_Store, „._“-Dateien, Thumbs.db) wird übersprungen.
// Alles bleibt auf dem Gerät.
//
// expandFiles(files, { images, onProgress }) → { files: File[], zips, fromZip, skipped, locked }
//   Normale Dateien gehen unverändert durch, ZIPs werden durch ihre PDFs (und Bilder) ersetzt.

const PDF_RE = /\.pdf$/i, IMG_RE = /\.(jpe?g|png)$/i;
const JUNK = /(^|\/)(__MACOSX|\.[^/]*|Thumbs\.db|desktop\.ini)(\/|$)/i;   // versteckte Ordner/Dateien
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
const MAX_DEPTH = 3;                                                     // ZIP im ZIP im ZIP …

// Windows-ZIPs ohne UTF-8-Kennung: Dateinamen in Codepage 437 (ä = 0x84 …)
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

export const isZip = f => /\.zip$/i.test(f?.name || '') || /^application\/(x-)?zip/.test(f?.type || '');
export const zipSupported = () => typeof DecompressionStream === 'function' && (() => { try { new DecompressionStream('deflate-raw'); return true; } catch { return false; } })();

function decodeName(bytes, utf8) {
  let s;
  if (utf8) s = new TextDecoder().decode(bytes);
  else {
    try { s = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }        // macOS: UTF-8 ohne Kennung
    catch { s = Array.from(bytes, b => b < 128 ? String.fromCharCode(b) : CP437[b - 128]).join(''); }
  }
  return s.replace(/\\/g, '/').normalize('NFC');                                 // macOS speichert NFD
}

const u64 = (v, o) => v.getUint32(o, true) + v.getUint32(o + 4, true) * 2 ** 32;

/** Zentrales Verzeichnis lesen → [{ name, method, flags, csize, usize, off }] */
function entries(buf) {
  const v = new DataView(buf), n = buf.byteLength;
  // Ende des zentralen Verzeichnisses (EOCD) von hinten suchen (Kommentar max. 64 KB)
  let e = -1;
  for (let i = n - 22; i >= Math.max(0, n - 22 - 65535); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Keine gültige ZIP-Datei');
  let count = v.getUint16(e + 10, true), cdOff = v.getUint32(e + 16, true);
  // ZIP64: Werte stehen im ZIP64-EOCD (Locator direkt davor)
  if ((count === 0xffff || cdOff === 0xffffffff) && e >= 20 && v.getUint32(e - 20, true) === 0x07064b50) {
    const z = u64(v, e - 12);
    if (v.getUint32(z, true) === 0x06064b50) { count = u64(v, z + 32); cdOff = u64(v, z + 48); }
  }
  const out = [];
  let p = cdOff;
  for (let k = 0; k < count && p + 46 <= n; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
    let csize = v.getUint32(p + 20, true), usize = v.getUint32(p + 24, true), off = v.getUint32(p + 42, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
    let name = decodeName(new Uint8Array(buf, p + 46, nl), flags & 0x800);
    // Zusatzfelder: ZIP64-Größen (0x0001) und Unicode-Pfad (0x7075)
    for (let x = p + 46 + nl, end = x + xl; x + 4 <= end;) {
      const id = v.getUint16(x, true), sz = v.getUint16(x + 2, true);
      let q = x + 4;
      if (id === 0x0001) {
        if (usize === 0xffffffff) { usize = u64(v, q); q += 8; }
        if (csize === 0xffffffff) { csize = u64(v, q); q += 8; }
        if (off === 0xffffffff) { off = u64(v, q); }
      } else if (id === 0x7075 && sz > 5) {
        name = decodeName(new Uint8Array(buf, x + 9, sz - 5), true);
      }
      x += 4 + sz;
    }
    out.push({ name, method, flags, csize, usize, off });
    p += 46 + nl + xl + cl;
  }
  return out;
}

async function inflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** Daten eines Eintrags (Lokaler Header bestimmt den Start der Daten) */
async function read(buf, en) {
  const v = new DataView(buf);
  if (v.getUint32(en.off, true) !== 0x04034b50) throw new Error('Defekter ZIP-Eintrag');
  const start = en.off + 30 + v.getUint16(en.off + 26, true) + v.getUint16(en.off + 28, true);
  const raw = new Uint8Array(buf, start, en.csize);
  if (en.method === 0) return raw.slice();                       // STORE
  if (en.method === 8) return inflate(raw);                      // DEFLATE
  throw new Error('Nicht unterstützte Kompression');
}

/**
 * Alle PDFs (und auf Wunsch JPG/PNG) aus einem ZIP – rekursiv, auch aus ZIPs im ZIP.
 * → { items: [{ name, path, data }], skipped, locked }
 */
export async function unzip(buf, { images = true, depth = 0, onEntry } = {}) {
  const res = { items: [], skipped: 0, locked: 0 };
  const list = entries(buf)
    .filter(en => !en.name.endsWith('/') && !JUNK.test(en.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
  for (const en of list) {
    const nested = /\.zip$/i.test(en.name) && depth < MAX_DEPTH;
    const want = PDF_RE.test(en.name) || (images && IMG_RE.test(en.name));
    if (!nested && !want) { res.skipped++; continue; }
    if (en.flags & 1) { res.locked++; continue; }                // verschlüsselter Eintrag
    let data;
    try { data = await read(buf, en); } catch (e) { console.warn(en.name, e); res.skipped++; continue; }
    if (nested) {
      try {
        const sub = await unzip(data.buffer, { images, depth: depth + 1, onEntry });
        sub.items.forEach(it => { it.path = en.name + '/' + it.path; });
        res.items.push(...sub.items); res.skipped += sub.skipped; res.locked += sub.locked;
      } catch (e) { console.warn(en.name, e); res.skipped++; }
      continue;
    }
    const name = en.name.split('/').pop();
    res.items.push({ name, path: en.name, data });
    onEntry?.(res.items.length);
  }
  return res;
}

/** Dateiliste aufbereiten: ZIPs durch ihren Inhalt ersetzen */
export async function expandFiles(files, { images = true, onProgress } = {}) {
  const out = [], zips = files.filter(isZip);
  let fromZip = 0, skipped = 0, locked = 0, z = 0;
  if (zips.length && !zipSupported()) throw new Error('Dieses Gerät kann ZIP-Archive nicht entpacken (ab iOS 16.4)');
  for (const f of files) {
    if (!isZip(f)) { out.push(f); continue; }
    z++;
    const tag = zips.length > 1 ? `ZIP ${z} von ${zips.length}` : 'ZIP';
    onProgress?.(`${tag} wird entpackt …`);
    const r = await unzip(await f.arrayBuffer(), { images, onEntry: n => onProgress?.(`${tag} wird entpackt … ${n} ${n === 1 ? 'Datei' : 'Dateien'}`) });
    for (const it of r.items) {
      const ext = (it.name.split('.').pop() || '').toLowerCase();
      out.push(new File([it.data], it.name, { type: MIME[ext] || 'application/octet-stream', lastModified: f.lastModified }));
    }
    fromZip += r.items.length; skipped += r.skipped; locked += r.locked;
  }
  return { files: out, zips: zips.length, fromZip, skipped, locked };
}
