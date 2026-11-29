// ================= Sicher teilen (Ausweise & persönliche Dokumente) =================
// 1. Auswahl: „Sicher als geschützte Kopie teilen“ (Standard) oder „Original unverändert teilen“.
// 2. Zweckgebundenes Wasserzeichen: KOPIE · NUR FÜR [ZWECK] · [DATUM], diagonal und mehrzeilig,
//    optional in Graustufen (wie von Behörden für Ausweiskopien empfohlen).
// 3. Schwärzen: Schnell-Vorlagen je Kartentyp + Balken mit dem Finger ziehen (antippen = entfernen).
// Export: Jede Seite wird als Bild flachgerechnet (Foto + Balken + Wasserzeichen in EINEM Bild)
// und über pdf-lib zu einem neuen PDF zusammengesetzt – darunter liegt nichts mehr, was sich
// freilegen ließe. Vor dem iOS-Teilen-Fenster: kurze Scanner-Bestätigung mit haptic().
//
// secureShare({ name, cat, sides: [canvas…], labels, compose(canvases) → bytes, original() → bytes, share(bytes, name) })

import { icon } from './icons.js';
import { sheet, haptic, toast, esc, reducedMotion, today } from './ui.js';
import { settings } from './settings.js';

const PURPOSES = ['Bank / Kontoeröffnung', 'Vermieter', 'Autovermietung', 'Behörde', 'Arbeitgeber'];
// Schnell-Vorlagen: Bereiche in Anteilen der Seite [x0, y0, x1, y1] – als Startpunkt, in der Vorschau prüfbar
const PRESETS = {
  idcard: [
    [['can', 'Zugangsnummer (CAN)', [0.70, 0.85, 0.98, 0.98]], ['sig', 'Unterschrift', [0.34, 0.73, 0.72, 0.93]], ['no', 'Ausweisnummer', [0.68, 0.02, 0.98, 0.14]]],
    [['eye', 'Augenfarbe / Größe', [0.02, 0.04, 0.52, 0.32]], ['mrz', 'Maschinenzeile', [0.02, 0.64, 0.98, 0.98]]],
  ],
  driver: [
    [['no', 'Führerschein-Nr.', [0.30, 0.60, 0.82, 0.72]], ['sig', 'Unterschrift', [0.30, 0.73, 0.68, 0.91]], ['dob', 'Geburtsdatum', [0.30, 0.34, 0.75, 0.45]]],
    [['code', 'Nummern-Feld', [0.02, 0.84, 0.62, 0.98]]],
  ],
  passport: [
    [['no', 'Passnummer', [0.68, 0.03, 0.98, 0.15]], ['sig', 'Unterschrift', [0.30, 0.62, 0.72, 0.76]], ['mrz', 'Maschinenzeile', [0.02, 0.77, 0.98, 0.99]]],
  ],
  bank: [
    [['pan', 'Kartennummer', [0.06, 0.48, 0.96, 0.64]], ['iban', 'IBAN', [0.04, 0.65, 0.80, 0.78]]],
    [['cvv', 'Prüfnummer (CVV)', [0.60, 0.32, 0.94, 0.50]], ['sig', 'Unterschriftsfeld', [0.04, 0.32, 0.60, 0.50]]],
  ],
  cert: [
    [['sig', 'Unterschrift', [0.50, 0.78, 0.96, 0.93]], ['dob', 'Geburtsdatum', [0.20, 0.28, 0.80, 0.36]]],
  ],
  other: [
    [['no', 'Kartennummer', [0.04, 0.68, 0.72, 0.84]]],
    [['sig', 'Unterschrift', [0.04, 0.40, 0.62, 0.56]]],
  ],
};
const presetsFor = (cat, k) => { const p = PRESETS[cat] || PRESETS.other; return p[k] || (cat === 'cert' ? p[0] : []); };

// ---------- Zeichnen ----------
const grayCache = new WeakMap();
function grayOf(src) {
  if (grayCache.has(src)) return grayCache.get(src);
  const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  const x = c.getContext('2d'); x.drawImage(src, 0, 0);
  const im = x.getImageData(0, 0, c.width, c.height), d = im.data;
  for (let i = 0; i < d.length; i += 4) { const y = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114; d[i] = d[i + 1] = d[i + 2] = y; }
  x.putImageData(im, 0, 0);
  grayCache.set(src, c);
  return c;
}
export function wmText(purpose, date = today()) {
  const p = (purpose || '').trim().toUpperCase();
  return p ? `KOPIE · NUR FÜR ${p} · ${date}` : `KOPIE · ${date}`;
}
function drawWatermark(x, w, h, text) {
  const fs = Math.max(10, Math.round(Math.min(w, h * 1.6) * 0.042));
  x.save();
  x.translate(w / 2, h / 2); x.rotate(-Math.atan2(h, w) * 0.85);
  x.font = `800 ${fs}px -apple-system, system-ui, "Helvetica Neue", Arial, sans-serif`;
  x.textAlign = 'center'; x.textBaseline = 'middle';
  const tw = x.measureText(text).width + fs * 2.5, diag = Math.hypot(w, h), step = fs * 2.6;
  let row = 0;
  for (let y = -diag / 2; y <= diag / 2; y += step, row++) {
    const off = (row % 2) * tw / 2;
    for (let xx = -diag / 2 - tw + off; xx <= diag / 2 + tw; xx += tw) {
      x.lineWidth = Math.max(1, fs * 0.08); x.strokeStyle = 'rgba(255,255,255,.35)'; x.strokeText(text, xx, y);
      x.fillStyle = 'rgba(190,30,45,.42)'; x.fillText(text, xx, y);
    }
  }
  x.restore();
}
// Eine Seite fertig zeichnen: Foto (ggf. grau) → schwarze Balken → Wasserzeichen
function renderSide(ctx, src, w, h, { gray, bars, wm, text }) {
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(gray ? grayOf(src) : src, 0, 0, w, h);
  ctx.fillStyle = '#000';
  for (const b of bars) ctx.fillRect(Math.round(b[0] * w), Math.round(b[1] * h), Math.ceil((b[2] - b[0]) * w), Math.ceil((b[3] - b[1]) * h));
  if (wm) drawWatermark(ctx, w, h, text);
}

// ---------- Einstieg: Auswahl-Sheet ----------
export function secureShare(o) {
  sheet({
    title: 'Teilen',
    html: `<div class="menu ss-choice">
        <button class="row" data-c="safe"><span class="row-ic c-green">${icon('shieldLock')}</span><span class="row-main"><span class="row-title">Sicher als geschützte Kopie teilen <em class="ss-rec">Empfohlen</em></span><span class="row-sub">Wasserzeichen mit Zweck & Datum · sensible Bereiche schwärzen</span></span>${icon('chevronRight')}</button>
        <button class="row" data-c="orig"><span class="row-ic c-gray">${icon('file')}</span><span class="row-main"><span class="row-title">Original unverändert teilen</span><span class="row-sub">Ohne Wasserzeichen und Schwärzung</span></span>${icon('chevronRight')}</button>
      </div>`,
    onMount(el, api) {
      el.querySelector('[data-c="safe"]').onclick = () => { haptic(); api.close(); setTimeout(() => editor(o), 260); };
      el.querySelector('[data-c="orig"]').onclick = async () => {
        haptic(); api.close();
        try { o.share(await o.original(), o.name); } catch (e) { console.error(e); toast('Teilen nicht möglich', true); }
      };
    },
  });
}

// ---------- Editor: Wasserzeichen + Schwärzen mit Live-Vorschau ----------
function editor({ name, cat = 'other', sides, labels = [], compose, share }) {
  const reduced = reducedMotion();
  const st = {
    wm: true, purpose: settings.get('ssPurpose') || '', gray: settings.get('ssGray') !== false,
    bars: sides.map(() => []),              // eigene Balken je Seite
    on: sides.map(() => new Set()),          // aktive Vorlagen je Seite
  };
  const el = document.createElement('div'); el.className = 'ss';
  el.innerHTML = `
    <div class="ss-top">
      <button class="ss-round" data-x aria-label="Schließen">${icon('x')}</button>
      <div class="ss-title"><b>Sicher teilen</b><span>${esc(name.replace(/\.pdf$/i, ''))}</span></div>
    </div>
    <div class="ss-body">
      <section class="ss-sec">
        <div class="ss-row"><span class="ss-h">${icon('shield')} Wasserzeichen</span><label class="ss-sw"><input type="checkbox" data-wm checked><i></i></label></div>
        <input class="field ss-in" data-p placeholder="Empfänger / Verwendungszweck" maxlength="40" value="${esc(st.purpose)}" enterkeyhint="done">
        <div class="ss-chips">${PURPOSES.map(p => `<button class="ss-chip" data-pc="${esc(p)}">${esc(p)}</button>`).join('')}</div>
        <div class="ss-prev-t" data-t></div>
        <div class="ss-row"><span class="ss-h sm">Graustufen <small>empfohlen für Ausweiskopien</small></span><label class="ss-sw"><input type="checkbox" data-g ${st.gray ? 'checked' : ''}><i></i></label></div>
      </section>
      ${sides.map((c, k) => `<section class="ss-sec ss-side" data-k="${k}">
        <div class="ss-row"><span class="ss-h">${icon('redact')} ${esc(labels[k] || (sides.length === 2 ? ['Vorderseite', 'Rückseite'][k] : `Seite ${k + 1}`))}</span><button class="ss-mini" data-clear="${k}">Balken löschen</button></div>
        <div class="ss-cv"><canvas></canvas></div>
        <div class="ss-chips">${presetsFor(cat, k).map(([id, l]) => `<button class="ss-chip pre" data-pre="${k}:${id}">${icon('redact')}${esc(l)}</button>`).join('')}</div>
      </section>`).join('')}
      <p class="ss-hint">${icon('hand')} Mit dem Finger über die Vorschau ziehen = schwarzer Balken · Balken antippen = entfernen</p>
    </div>
    <div class="ss-bar"><button class="btn primary ss-go" data-go>${icon('shieldLock')} Geschützte Kopie teilen</button></div>`;
  document.body.appendChild(el); document.body.classList.add('lt-open');
  requestAnimationFrame(() => el.classList.add('show'));
  const $ = s => el.querySelector(s);

  // Vorschau-Leinwände (max. 900 px breit)
  const views = sides.map((src, k) => {
    const cv = el.querySelector(`.ss-side[data-k="${k}"] canvas`);
    const s = Math.min(1, 900 / src.width); cv.width = Math.round(src.width * s); cv.height = Math.round(src.height * s);
    return { src, cv, ctx: cv.getContext('2d'), draft: null };
  });
  const barsOf = k => [...presetsFor(cat, k).filter(([id]) => st.on[k].has(id)).map(p => p[2]), ...st.bars[k]];
  const text = () => wmText(st.purpose);
  let raf = 0;
  const paint = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0;
    views.forEach((v, k) => {
      renderSide(v.ctx, v.src, v.cv.width, v.cv.height, { gray: st.gray, bars: barsOf(k), wm: st.wm, text: text() });
      if (v.draft) { const [a, b, c, d] = v.draft; v.ctx.fillStyle = 'rgba(0,0,0,.75)'; v.ctx.fillRect(a * v.cv.width, b * v.cv.height, (c - a) * v.cv.width, (d - b) * v.cv.height); v.ctx.strokeStyle = '#ff6a5b'; v.ctx.lineWidth = 2; v.ctx.strokeRect(a * v.cv.width, b * v.cv.height, (c - a) * v.cv.width, (d - b) * v.cv.height); }
    });
    $('[data-t]').textContent = st.wm ? `„${text()}“` : 'Ohne Wasserzeichen';
  }); };
  paint();

  // Wasserzeichen-Einstellungen
  const pIn = $('[data-p]');
  const markChips = () => el.querySelectorAll('[data-pc]').forEach(b => b.classList.toggle('on', b.dataset.pc.toUpperCase() === st.purpose.trim().toUpperCase()));
  pIn.addEventListener('input', () => { st.purpose = pIn.value; markChips(); paint(); });
  pIn.addEventListener('keydown', e => { if (e.key === 'Enter') pIn.blur(); });
  el.querySelectorAll('[data-pc]').forEach(b => b.onclick = () => { haptic(); st.purpose = pIn.value = b.dataset.pc; markChips(); paint(); });
  markChips();
  $('[data-wm]').onchange = e => { haptic(); st.wm = e.target.checked; el.classList.toggle('nowm', !st.wm); paint(); };
  $('[data-g]').onchange = e => { haptic(); st.gray = e.target.checked; paint(); };
  // Vorlagen + Löschen
  el.querySelectorAll('[data-pre]').forEach(b => b.onclick = () => {
    const [k, id] = b.dataset.pre.split(':'), set = st.on[+k];
    set.has(id) ? set.delete(id) : set.add(id); haptic();
    b.classList.toggle('on', set.has(id)); paint();
  });
  el.querySelectorAll('[data-clear]').forEach(b => b.onclick = () => {
    const k = +b.dataset.clear; haptic(); st.bars[k] = []; st.on[k].clear();
    el.querySelectorAll(`[data-pre^="${k}:"]`).forEach(x => x.classList.remove('on')); paint();
  });

  // Balken ziehen / antippen = entfernen
  views.forEach((v, k) => {
    let g = null;
    const pt = e => { const r = v.cv.getBoundingClientRect(); return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))]; };
    v.cv.addEventListener('pointerdown', e => { g = { id: e.pointerId, a: pt(e) }; try { v.cv.setPointerCapture(e.pointerId); } catch {} });
    v.cv.addEventListener('pointermove', e => {
      if (!g || e.pointerId !== g.id) return;
      const b = pt(e); v.draft = [Math.min(g.a[0], b[0]), Math.min(g.a[1], b[1]), Math.max(g.a[0], b[0]), Math.max(g.a[1], b[1])]; paint();
    });
    const up = e => {
      if (!g || e.pointerId !== g.id) return;
      const d = v.draft; g = null; v.draft = null;
      if (d && (d[2] - d[0]) * v.cv.width > 10 && (d[3] - d[1]) * v.cv.height > 6) { st.bars[k].push(d); haptic(); }
      else if (e.type !== 'pointercancel') {
        // Antippen: oberster Balken an dieser Stelle weg (eigene zuerst, dann Vorlagen)
        const [x, y] = pt(e), hit = b => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
        const i = st.bars[k].map(hit).lastIndexOf(true);
        if (i >= 0) { st.bars[k].splice(i, 1); haptic(); }
        else { const p = presetsFor(cat, k).find(([id, , r]) => st.on[k].has(id) && hit(r)); if (p) { st.on[k].delete(p[0]); el.querySelector(`[data-pre="${k}:${p[0]}"]`)?.classList.remove('on'); haptic(); } }
      }
      paint();
    };
    v.cv.addEventListener('pointerup', up); v.cv.addEventListener('pointercancel', up);
  });

  // Schließen
  const close = () => { el.classList.remove('show'); document.body.classList.remove('lt-open'); setTimeout(() => el.remove(), reduced ? 0 : 260); };
  $('[data-x]').onclick = () => { haptic(); close(); };

  // Exportieren: flachrechnen → neues PDF → Scanner-Bestätigung → Teilen
  $('[data-go]').onclick = async () => {
    haptic();
    settings.set('ssPurpose', st.purpose.trim()); settings.set('ssGray', st.gray);
    const make = (async () => {
      const out = sides.map((src, k) => {
        const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
        renderSide(c.getContext('2d'), src, c.width, c.height, { gray: st.gray, bars: barsOf(k), wm: st.wm, text: text() });
        return c;
      });
      return compose(out);
    })();
    const p = st.purpose.trim().replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ');
    const outName = `${name.replace(/\.pdf$/i, '')} – geschützte Kopie${p ? ` (${p})` : ''}.pdf`;
    const done = await scanConfirm(el, views[0].cv, make, reduced);
    if (!done) return toast('Kopie konnte nicht erstellt werden', true);
    close();
    shareReady(done, outName, share);
  };
}

// Kurze Scanner-Bestätigung: Lichtbalken fährt über die geschützte Kopie, dann Haken
async function scanConfirm(root, preview, make, reduced) {
  const ov = document.createElement('div'); ov.className = 'ss-scan';
  ov.innerHTML = `<div class="ss-scan-card"><img alt=""><i class="ss-beam"></i><span class="ss-ok">${icon('check')}</span></div><b>Geschützte Kopie wird erstellt …</b>`;
  ov.querySelector('img').src = preview.toDataURL('image/jpeg', 0.8);
  root.appendChild(ov);
  haptic();
  const minT = new Promise(r => setTimeout(r, reduced ? 0 : 950));
  let bytes = null;
  try { [bytes] = await Promise.all([make, minT]); } catch (e) { console.error(e); ov.remove(); return null; }
  ov.classList.add('ok'); ov.querySelector('b').textContent = 'Geschützt – nicht wieder entfernbar';
  haptic();
  await new Promise(r => setTimeout(r, reduced ? 150 : 520));
  return bytes;
}

// Teilen-Fenster öffnen; hat Safari den Tipp inzwischen „vergessen“ (NotAllowedError), bekommt man einen frischen Knopf
async function shareReady(bytes, name, fallback) {
  const file = new File([bytes], name, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) {
      if (e.name === 'AbortError') return;
      if (e.name === 'NotAllowedError') {
        return sheet({
          title: 'Geschützte Kopie bereit',
          html: `<p class="ss-ready">${icon('shieldLock')}<span>${esc(name)}</span></p><div class="btn-row"><button class="btn primary" data-s>${icon('share')} Teilen</button></div>`,
          onMount(el, api) { el.querySelector('[data-s]').onclick = () => { api.close(); navigator.share({ files: [file], title: name }).catch(() => {}); }; },
        });
      }
    }
  }
  fallback(bytes, name);
}
