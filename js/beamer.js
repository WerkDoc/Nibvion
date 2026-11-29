// ================= Kamera-Text-Beamer =================
// Live-Kamera in einem kleinen, schwebenden Fenster: Text in den Rahmen halten,
// Tesseract (lokal) liest den Ausschnitt, erkannte Zeilen erscheinen als Chips.
// Ein Tipp auf einen Chip „beamt“ den Text in das aktive Textfeld (input/textarea).
import { icon, hydrateIcons } from './icons.js';
import { toast, esc, haptic, reducedMotion } from './ui.js';
import { beamLines } from './ocr.js';

const AUTO_KEY = 'nibvion.beamAuto';
const MAX_CHIPS = 14;
const SCAN_GAP = 700;            // Pause zwischen zwei Auto-Scans (ms)

export const beamSupported = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

/** Button-HTML für Sheets. Klick-Handler setzt der Aufrufer (data-beam). */
export function beamButton() {
  if (!beamSupported()) return '';
  return `<button type="button" class="bm-open" data-beam>${icon('camera')}<span>Text abfilmen (Beamer)</span></button>`;
}

let cur = null;
/** Schließt ein offenes Beamer-Fenster (z. B. wenn das Sheet zugeht). */
export function closeBeamer() { cur?.close(); }
export const beamActive = () => !!cur;

// ---------- Erkennung: besondere Werte ----------
const IBAN_LEN = { DE: 22, AT: 20, CH: 21, LI: 21, LU: 20, NL: 18, BE: 16, FR: 27, IT: 27, ES: 24, PL: 28, CZ: 24, DK: 18, SE: 24, GB: 22, IE: 22, PT: 25 };
function ibanOk(s) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  if (IBAN_LEN[s.slice(0, 2)] && IBAN_LEN[s.slice(0, 2)] !== s.length) return false;
  const r = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, c => c.charCodeAt(0) - 55);
  let m = 0;
  for (const ch of r) m = (m * 10 + +ch) % 97;
  return m === 1;
}
// Typische Lesefehler in Ziffernbereichen
const toDigits = s => s.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
function findIban(t) {
  const m = t.toUpperCase().match(/\b[A-Z]{2}\s?[0-9O]{2}(?:\s?[A-Z0-9]{2,4}){3,8}\b/);
  if (!m) return null;
  let s = m[0].replace(/\s/g, '');
  const cc = s.slice(0, 2);
  // deutsche/österreichische IBAN bestehen nach dem Ländercode nur aus Ziffern
  s = cc + (['DE', 'AT', 'CH', 'LU', 'PL', 'CZ', 'DK', 'SE', 'BE', 'PT'].includes(cc) ? toDigits(s.slice(2)) : toDigits(s.slice(2, 4)) + s.slice(4));
  if (!ibanOk(s)) return null;
  return s.replace(/(.{4})/g, '$1 ').trim();
}
const NR_LABEL = [
  [/rechnungs?[-\s.]?(?:nr|nummer|no)|re[.\-\s]?nr|invoice\s?(?:no|number|#)/i, 'Rechnungsnr.'],
  [/kunden[-\s.]?(?:nr|nummer)/i, 'Kundennr.'],
  [/bestell[-\s.]?(?:nr|nummer)|order\s?(?:no|number|#)/i, 'Bestellnr.'],
  [/auftrags?[-\s.]?(?:nr|nummer)/i, 'Auftragsnr.'],
  [/beleg[-\s.]?(?:nr|nummer)/i, 'Belegnr.'],
  [/vertrags?[-\s.]?(?:nr|nummer)/i, 'Vertragsnr.'],
  [/steuer[-\s.]?(?:nr|nummer)/i, 'Steuernr.'],
];
export function smartValues(lines) {
  const out = [];
  const add = (label, t, kind) => { t = t.trim(); if (t && !out.some(o => o.t === t)) out.push({ t, label, kind }); };
  lines.forEach((l, i) => {
    const t = l.t;
    const iban = findIban(t); if (iban) add('IBAN', iban, 'iban');
    if (/\bBIC|SWIFT/i.test(t)) {
      const b = (t.toUpperCase().match(/\b[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?\b/g) || []).find(x => !/^(SWIFT|BIC)/.test(x));
      if (b) add('BIC', b, 'bic');
    }
    for (const [re, label] of NR_LABEL) {
      const m = t.match(new RegExp(`(?:${re.source})\\.?\\s*[:#]?\\s*([A-Z0-9][A-Z0-9\\-/._]{2,})`, 'i'));
      if (m && /\d/.test(m[1])) { add(label, m[1].replace(/[.:]+$/, ''), 'nr'); break; }
    }
    const ust = t.match(/\b(?:DE|ATU)\s?\d{8,9}\b/); if (ust && /ust|umsatz|vat/i.test(t)) add('USt-IdNr.', ust[0].replace(/\s/g, ''), 'ust');
    const amt = t.match(/(?:€\s?)?-?\d{1,3}(?:[.\s]\d{3})*,\d{2}(?:\s?(?:€|EUR))?/);
    if (amt && (/€|EUR/.test(amt[0]) || /summe|betrag|gesamt|total|brutto|netto|zahl|endbetrag|preis/i.test(t))) {
      const n = amt[0].replace(/€|EUR/g, '').replace(/\s/g, '').trim();
      add('Betrag', n + ' €', 'amt');
    }
    const d = t.match(/\b(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})\b/);
    if (d && +d[1] >= 1 && +d[1] <= 31 && +d[2] >= 1 && +d[2] <= 12) {
      const y = d[3].length === 2 ? '20' + d[3] : d[3];
      add('Datum', `${d[1].padStart(2, '0')}.${d[2].padStart(2, '0')}.${y}`, 'date');
    }
    const mail = t.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/); if (mail) add('E-Mail', mail[0].toLowerCase(), 'mail');
    if (/tel|fon|mobil|handy|☎/i.test(t) || /^\s*\+\d/.test(t)) {
      const ph = t.match(/(?:\+|\b0)\d[\d\s/().-]{5,}\d/);
      if (ph && ph[0].replace(/\D/g, '').length >= 7) add('Telefon', ph[0].replace(/\s{2,}/g, ' '), 'tel');
    }
    // Adresse: „Straße 12“ + „12345 Ort“
    const plz = t.match(/\b(\d{5})\s+([A-ZÄÖÜ][\p{L}.\- ]{1,40})/u);
    if (plz) {
      const city = `${plz[1]} ${plz[2].trim()}`;
      const prev = lines[i - 1]?.t || '';
      const street = /^[\p{L}][\p{L}.\- ]{2,40}\s\d{1,4}\s?[a-zA-Z]?(?:[-/]\d{1,4})?$/u.test(prev.trim()) ? prev.trim() : '';
      add('Adresse', street ? `${street}, ${city}` : city, 'addr');
    }
  });
  return out;
}

// ---------- Bild aufbereiten ----------
function grayStretch(c) {
  const x = c.getContext('2d', { willReadFrequently: true });
  const img = x.getImageData(0, 0, c.width, c.height), d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) { const v = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; d[i] = v; hist[v]++; }
  const n = d.length / 4; let lo = 0, hi = 255, acc = 0;
  for (; lo < 255; lo++) { acc += hist[lo]; if (acc > n * 0.02) break; }
  acc = 0;
  for (; hi > 0; hi--) { acc += hist[hi]; if (acc > n * 0.02) break; }
  const k = 255 / Math.max(24, hi - lo);
  for (let i = 0; i < d.length; i += 4) { const v = Math.max(0, Math.min(255, (d[i] - lo) * k)); d[i] = d[i + 1] = d[i + 2] = v; }
  x.putImageData(img, 0, 0);
}

/**
 * Öffnet das Beamer-Fenster.
 * target: input/textarea oder Funktion, die das gerade aktive Feld liefert (Formular-Panel wechselt das Feld).
 */
export function openBeamer({ target } = {}) {
  if (!beamSupported()) { toast('Kamera wird hier nicht unterstützt', true); return null; }
  cur?.close();
  const getTarget = typeof target === 'function' ? target : () => target;

  // Cursorposition merken – das Feld verliert den Fokus, damit die Tastatur zugeht
  const carets = new WeakMap();
  const remember = el => { if (el && 'selectionStart' in el) try { carets.set(el, [el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length]); } catch {} };
  const onFocusOut = e => { if (e.target.matches?.('input, textarea')) remember(e.target); };
  document.addEventListener('focusout', onFocusOut, true);
  const t0 = getTarget();
  if (t0 && document.activeElement === t0) { remember(t0); t0.blur(); }

  let auto = true;
  try { auto = localStorage.getItem(AUTO_KEY) !== '0'; } catch {}

  const win = document.createElement('div');
  win.className = 'bm-win';
  win.innerHTML = `
    <div class="bm-head" data-drag><span class="bm-grip"></span><span class="bm-title">${icon('camera')} Text-Beamer</span>
      <button class="bm-x" data-x aria-label="Schließen">${icon('x')}</button></div>
    <div class="bm-view">
      <video playsinline muted autoplay></video>
      <div class="bm-reticle"><i></i><i></i><i></i><i></i><b class="bm-laser"></b><span class="bm-cross"></span></div>
      <div class="bm-status" data-st>Kamera startet …</div>
      <div class="bm-chips no-swipe" data-chips></div>
    </div>
    <div class="bm-fix" data-fix hidden></div>
    <div class="bm-foot">
      <button class="bm-pill ${auto ? 'on' : ''}" data-auto>${icon('sparkles')}<span>Auto-Scan</span></button>
      <button class="bm-shutter" data-shot aria-label="Jetzt lesen"></button>
      <button class="bm-pill" data-torch hidden>${icon('flash')}<span>Licht</span></button>
      <span class="bm-pill-ph" data-ph></span>
    </div>`;
  document.body.appendChild(win);
  hydrateIcons(win);
  document.body.classList.add('bm-on');

  const $ = s => win.querySelector(s);
  const video = $('video'), st = $('[data-st]'), chipsEl = $('[data-chips]'), fix = $('[data-fix]'), reticle = $('.bm-reticle'), shot = $('[data-shot]');
  let stream = null, track = null, closed = false, scanning = false, loopT = null, prevSig = null, firstRun = true, torch = false;
  let chips = [];                 // { key, t, label, kind, hits, used, el }
  let last = null;                // letzter Beam (für Rückgängig/Korrigieren)
  const say = s => { st.textContent = s; st.hidden = !s; };

  // ---------- Kamera ----------
  const stopStream = () => { try { stream?.getTracks().forEach(t => t.stop()); } catch {} stream = track = null; video.srcObject = null; };
  const startStream = async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
    } catch (e) {
      console.warn(e);
      say(e?.name === 'NotAllowedError' ? 'Kamerazugriff nicht erlaubt – in den iPhone-Einstellungen freigeben' : 'Kamera konnte nicht gestartet werden');
      return;
    }
    if (closed) return stopStream();
    track = stream.getVideoTracks()[0];
    try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch {}
    try { if (track.getCapabilities?.().torch) { $('[data-torch]').hidden = false; $('[data-ph]').hidden = true; } } catch {}
    video.srcObject = stream;
    try { await video.play(); } catch {}
    say('Text in den Rahmen halten');
    schedule(400);
  };

  // ---------- Ausschnitt lesen ----------
  const grab = () => {
    const VW = video.videoWidth, VH = video.videoHeight;
    if (!VW || !VH) return null;
    const vr = video.getBoundingClientRect(), rr = reticle.getBoundingClientRect();
    const sc = Math.max(vr.width / VW, vr.height / VH);
    const ox = (VW * sc - vr.width) / 2, oy = (VH * sc - vr.height) / 2;
    const sx = (rr.left - vr.left + ox) / sc, sy = (rr.top - vr.top + oy) / sc, sw = rr.width / sc, sh = rr.height / sc;
    const out = Math.min(1600, Math.max(1000, sw)) / sw;
    const c = document.createElement('canvas');
    c.width = Math.round(sw * out); c.height = Math.round(sh * out);
    c.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c;
  };
  // Kleine Signatur des Bilds – bewegt sich die Kamera noch?
  const signature = c => {
    const t = document.createElement('canvas'); t.width = 40; t.height = Math.max(4, Math.round(40 * c.height / c.width));
    const x = t.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0, t.width, t.height);
    const d = x.getImageData(0, 0, t.width, t.height).data, s = new Uint8Array(d.length / 4);
    for (let i = 0; i < s.length; i++) s[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
    return s;
  };
  const moving = s => {
    const p = prevSig; prevSig = s;
    if (!p || p.length !== s.length) return true;
    let diff = 0; for (let i = 0; i < s.length; i++) diff += Math.abs(s[i] - p[i]);
    return diff / s.length > 9;
  };

  const scan = async (manual = false) => {
    if (scanning || closed || !stream) return;
    const c = grab(); if (!c) return schedule(300);
    const sig = signature(c);
    if (!manual && moving(sig)) { say('Ruhig halten …'); c.width = 0; return schedule(250); }
    scanning = true; reticle.classList.add('scan'); shot.classList.add('busy');
    if (firstRun) say('Texterkennung wird geladen …'); else if (manual) say('Lese …');
    try {
      grayStretch(c);
      const lines = (await beamLines(c)).sort((a, b) => a.y - b.y);
      if (closed) return;
      firstRun = false;
      const found = [...smartValues(lines), ...lines.map(l => ({ t: l.t, label: '', kind: 'line' }))];
      const n = merge(found);
      if (n) { say(''); haptic(); }
      else if (!chips.length) say(manual ? 'Keine Schrift erkannt – näher ran oder mehr Licht' : 'Text in den Rahmen halten');
      else say('');
    } catch (e) {
      console.warn(e);
      say('Texterkennung fehlgeschlagen');
    } finally {
      c.width = c.height = 0;
      scanning = false; reticle.classList.remove('scan'); shot.classList.remove('busy');
      if (!closed) schedule(SCAN_GAP);
    }
  };
  function schedule(ms) {
    clearTimeout(loopT);
    if (closed || !auto) return;
    loopT = setTimeout(() => { if (!document.hidden) scan(false); else schedule(1000); }, ms);
  }

  // ---------- Chips ----------
  const norm = t => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  function merge(found) {
    let added = 0;
    for (const f of found) {
      const key = norm(f.t); if (key.length < 3) continue;
      // reine Zeile, die schon als besonderer Wert da ist → überspringen
      if (f.kind === 'line' && chips.some(c => c.kind !== 'line' && key === norm(c.t))) continue;
      const ex = chips.find(c => c.key === key);
      if (ex) { ex.hits++; if (f.kind !== 'line' && ex.kind === 'line') Object.assign(ex, f, { key }); continue; }
      chips.push({ ...f, key, hits: 1, used: false, born: Date.now() });
      added++;
    }
    // zu viele? Einmalig gesehene, einfache Zeilen zuerst entfernen
    while (chips.length > MAX_CHIPS) {
      let i = chips.findIndex(c => c.kind === 'line' && c.hits < 2 && !c.used);
      if (i < 0) i = chips.findIndex(c => c.kind === 'line');
      chips.splice(Math.max(0, i), 1);
    }
    if (added) renderChips();
    return added;
  }
  function renderChips() {
    const ordered = [...chips.filter(c => c.kind !== 'line'), ...chips.filter(c => c.kind === 'line')];
    const known = new Set([...chipsEl.querySelectorAll('[data-k]')].map(b => b.dataset.k));
    chipsEl.innerHTML = ordered.map(c => `<button class="bm-chip ${c.used ? 'used' : ''} ${known.has(c.key) ? '' : 'new'} ${c.kind !== 'line' ? 'smart' : ''}" data-k="${esc(c.key)}">${c.label ? `<small>${esc(c.label)}</small>` : ''}${esc(c.t)}</button>`).join('')
      + (chips.length ? `<button class="bm-clear" data-clear>${icon('trash')} Leeren</button>` : '');
    hydrateIcons(chipsEl);
  }
  chipsEl.addEventListener('click', e => {
    if (e.target.closest('[data-clear]')) { chips = []; renderChips(); say('Text in den Rahmen halten'); return; }
    const b = e.target.closest('[data-k]'); if (!b) return;
    const c = chips.find(x => x.key === b.dataset.k); if (!c) return;
    const el = getTarget();
    if (!el || !el.isConnected) return toast('Kein Textfeld aktiv', true);
    haptic();
    if (insert(el, c.t)) { c.used = true; b.classList.add('used'); beamFx(b, el); }
  });

  // ---------- Einfügen ----------
  function insert(el, text) {
    const v = el.value;
    let [s, e] = carets.get(el) || [v.length, v.length];
    s = Math.max(0, Math.min(v.length, s)); e = Math.max(s, Math.min(v.length, e));
    const multi = el.tagName === 'TEXTAREA';
    const pre = s > 0 && !/\s$/.test(v.slice(0, s)) ? (multi ? '\n' : ' ') : '';
    let ins = pre + text;
    if (el.maxLength > 0) {
      const room = el.maxLength - (v.length - (e - s));
      if (ins.length > room) ins = (pre + text.replace(/\s/g, '')).slice(0, Math.max(0, room));   // z. B. IBAN in Kästchenfeld
      if (!ins.trim()) { toast('Das Feld ist schon voll', true); return false; }
    }
    el.value = v.slice(0, s) + ins + v.slice(e);
    const end = s + ins.length;
    carets.set(el, [end, end]);
    last = { el, before: v, caret: [s, e], start: s + pre.length, end };
    el.dispatchEvent(new Event('input', { bubbles: true }));
    showFix(ins.trim());
    return true;
  }
  function showFix(t) {
    fix.innerHTML = `<span class="bm-fix-t">${icon('check')}<span class="bm-fix-q">„${esc(t)}“</span><span class="bm-fix-s">eingefügt</span></span>
      <button class="bm-pill" data-edit>${icon('edit')}<span>Korrigieren</span></button><button class="bm-pill" data-undo aria-label="Rückgängig">${icon('undo')}</button>`;
    hydrateIcons(fix);
    fix.hidden = false;
    fix.classList.remove('pop'); void fix.offsetWidth; fix.classList.add('pop');
  }
  fix.addEventListener('click', e => {
    if (!last) return;
    if (e.target.closest('[data-undo]')) {
      const { el, before, caret } = last; last = null;
      if (el.isConnected) { el.value = before; carets.set(el, caret); el.dispatchEvent(new Event('input', { bubbles: true })); }
      fix.hidden = true; haptic();
    } else if (e.target.closest('[data-edit]')) {
      const { el, start, end } = last;
      close();
      // synchron im Tipp fokussieren – sonst öffnet iOS die Tastatur nicht
      try { el.focus({ preventScroll: true }); } catch { el.focus(); }
      try { el.setSelectionRange(start, end); } catch {}
    }
  });

  // ---------- Beam-Animation ----------
  function beamFx(chip, el) {
    const pulse = () => { el.classList.remove('bm-hit'); void el.offsetWidth; el.classList.add('bm-hit'); setTimeout(() => el.classList.remove('bm-hit'), 700); };
    if (reducedMotion() || !chip.animate) return pulse();
    const a = chip.getBoundingClientRect(), b = el.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    const bx = b.left + Math.min(b.width / 2, 120), by = b.top + Math.min(b.height / 2, 26);
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    const ray = document.createElement('div'); ray.className = 'bm-ray';
    Object.assign(ray.style, { left: ax + 'px', top: ay + 'px', width: len + 'px', transform: `rotate(${Math.atan2(dy, dx)}rad)` });
    const g = chip.cloneNode(true); g.className = 'bm-chip smart bm-ghost';
    Object.assign(g.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px' });
    document.body.append(ray, g);
    const rot = `rotate(${Math.atan2(dy, dx)}rad)`;
    ray.animate([{ transform: `${rot} scaleX(0)`, opacity: 0.2 }, { transform: `${rot} scaleX(1)`, opacity: 1, offset: 0.45 }, { transform: `${rot} scaleX(1)`, opacity: 0 }],
      { duration: 560, easing: 'cubic-bezier(.3,0,.2,1)' }).onfinish = () => ray.remove();
    g.animate([
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
      { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 24}px) scale(.92)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${dx}px, ${dy}px) scale(.3)`, opacity: 0 },
    ], { duration: 520, easing: 'cubic-bezier(.5,0,.25,1)' }).onfinish = () => { g.remove(); pulse(); };
  }

  // ---------- Bedienung ----------
  shot.onclick = () => { haptic(); prevSig = null; scan(true); };
  $('[data-auto]').onclick = e => {
    auto = !auto; e.currentTarget.classList.toggle('on', auto); haptic();
    try { localStorage.setItem(AUTO_KEY, auto ? '1' : '0'); } catch {}
    if (auto) schedule(200); else clearTimeout(loopT);
  };
  $('[data-torch]').onclick = async e => {
    torch = !torch;
    try { await track?.applyConstraints({ advanced: [{ torch }] }); e.currentTarget.classList.toggle('on', torch); } catch { torch = false; }
  };
  $('[data-x]').onclick = () => close();

  // Fenster verschieben (nur transform – flüssig in Safari)
  let ox = 0, oy = 0;
  const head = $('[data-drag]');
  head.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    const sx = e.clientX - ox, sy = e.clientY - oy, r = win.getBoundingClientRect(), bx = r.left - ox, by = r.top - oy;
    head.setPointerCapture(e.pointerId);
    const mv = ev => {
      ox = Math.max(-bx + 4, Math.min(innerWidth - r.width - bx - 4, ev.clientX - sx));
      oy = Math.max(-by, Math.min(innerHeight - 120 - by, ev.clientY - sy));
      win.style.transform = `translate(${ox}px, ${oy}px)`;
    };
    const up = () => { head.removeEventListener('pointermove', mv); head.removeEventListener('pointerup', up); head.removeEventListener('pointercancel', up); };
    head.addEventListener('pointermove', mv); head.addEventListener('pointerup', up); head.addEventListener('pointercancel', up);
  });

  const onVis = () => { if (document.hidden) { clearTimeout(loopT); stopStream(); } else if (!closed && !stream) startStream(); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('visibilitychange', onVis);
  document.addEventListener('keydown', onKey);

  function close() {
    if (closed) return;
    closed = true; cur = null;
    clearTimeout(loopT); stopStream();
    document.removeEventListener('visibilitychange', onVis);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('focusout', onFocusOut, true);
    document.body.classList.remove('bm-on');
    win.classList.add('out');
    setTimeout(() => win.remove(), reducedMotion() ? 0 : 260);
  }

  startStream();
  cur = { close };
  return cur;
}
