// Unterschriften-Pad, Stempel-Generator, Symbole
import { icon, hydrateIcons } from './icons.js';
import { esc, today, sheet, haptic } from './ui.js';
import { settings } from './settings.js';
import { shine } from './fx.js';
import { smoothAt } from './inksmooth.js';

export const INK_COLORS = ['#111318', '#1d3fae', '#c62828'];

// ---------- Unterschrift zeichnen ----------
export function signaturePad(title = 'Neue Unterschrift') {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'pad-wrap';
    wrap.innerHTML = `
      <div class="pad-head">
        <button class="sheet-close" data-cancel>${icon('x')}</button>
        <div class="sheet-title">${esc(title)}</div>
        <button class="link-btn" data-clear>Löschen</button>
      </div>
      <div class="sig-pad"><canvas></canvas><div class="pad-line"></div><div class="pad-x">×</div><div class="pad-ph">Hier unterschreiben</div></div>
      <div class="pad-foot">
        <div class="colors">${INK_COLORS.map((c, i) => `<button class="color ${i ? '' : 'on'}" data-c="${c}" style="background:${c}"></button>`).join('')}</div>
        <button class="btn primary" style="width:auto;padding:14px 26px" data-save>${icon('check')} Übernehmen</button>
      </div>`;
    document.body.appendChild(wrap);
    const pad = wrap.querySelector('.sig-pad'), cv = pad.querySelector('canvas'), ph = pad.querySelector('.pad-ph');
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    let ctx, color = INK_COLORS[0], strokes = [], cur = null;
    const size = () => {
      const r = pad.getBoundingClientRect();
      cv.width = r.width * dpr; cv.height = r.height * dpr;
      ctx = cv.getContext('2d'); ctx.scale(dpr, dpr); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      redraw();
    };
    const drawStroke = s => {
      ctx.strokeStyle = s.color; ctx.fillStyle = s.color;
      const p = s.pts;
      if (p.length === 1) { ctx.beginPath(); ctx.arc(p[0].x, p[0].y, p[0].w / 2, 0, 7); ctx.fill(); return; }
      for (let i = 1; i < p.length; i++) {
        const a = p[i - 1], b = p[i];
        ctx.lineWidth = b.w; ctx.beginPath();
        if (i > 1) { const z = p[i - 2]; ctx.moveTo((z.x + a.x) / 2, (z.y + a.y) / 2); ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2); }
        else { ctx.moveTo(a.x, a.y); ctx.lineTo((a.x + b.x) / 2, (a.y + b.y) / 2); }
        ctx.stroke();
      }
    };
    const redraw = () => { ctx.clearRect(0, 0, cv.width, cv.height); strokes.forEach(drawStroke); ph.style.opacity = strokes.length ? 0 : 1; };
    // Nur die neuen Segmente zeichnen (60 FPS auch bei langen Unterschriften)
    const drawTail = (s, from) => {
      ctx.strokeStyle = s.color; const p = s.pts;
      for (let i = Math.max(1, from); i < p.length; i++) {
        const a = p[i - 1], b = p[i];
        ctx.lineWidth = b.w; ctx.beginPath();
        if (i > 1) { const z = p[i - 2]; ctx.moveTo((z.x + a.x) / 2, (z.y + a.y) / 2); ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2); }
        else { ctx.moveTo(a.x, a.y); ctx.lineTo((a.x + b.x) / 2, (a.y + b.y) / 2); }
        ctx.stroke();
      }
    };
    const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() }; };
    cv.addEventListener('pointerdown', e => {
      cv.setPointerCapture(e.pointerId);
      const p = pos(e); p.w = 2.6;
      cur = { color, pts: [p], v: 0, raw: [[p.x, p.y]] }; strokes.push(cur); ph.style.opacity = 0;
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(p.x, p.y, 1.1, 0, 7); ctx.fill();
    });
    cv.addEventListener('pointermove', e => {
      if (!cur) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      const from = cur.pts.length;
      for (const ev of evs) {
        const p = pos(ev), l = cur.pts[cur.pts.length - 1];
        cur.raw.push([p.x, p.y]); const sm = smoothAt(cur.raw); p.x = sm[0]; p.y = sm[1];   // Handschrift-Glätter
        const d = Math.hypot(p.x - l.x, p.y - l.y); if (d < 1.2) continue;
        // Füller-Effekt: geglättete Geschwindigkeit → langsam = satter, schnell = feiner Strich
        cur.v = cur.v * 0.7 + (d / Math.max(1, p.t - l.t)) * 0.3;
        const pr = ev.pressure && ev.pointerType === 'pen' ? ev.pressure : null;
        const speed = Math.max(1.15, Math.min(4.6, 4.9 - cur.v * 1.75));
        const target = pr ? (1 + pr * 3.6) * (0.75 + 0.25 * speed / 4.6) : speed;
        const ramp = Math.min(1, cur.pts.length / 6);                   // weicher Ansatz am Strichbeginn
        p.w = l.w * 0.72 + target * (0.6 + 0.4 * ramp) * 0.28;
        cur.pts.push(p);
      }
      if (cur.pts.length > from) drawTail(cur, from);
    });
    // Strichende verjüngt auslaufen lassen
    const end = () => {
      if (cur && cur.pts.length > 3) { const p = cur.pts, n = p.length; for (let k = 1; k <= Math.min(4, n - 1); k++) p[n - k].w *= 0.55 + 0.11 * k; redraw(); }
      cur = null;
    };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    wrap.querySelectorAll('[data-c]').forEach(b => b.onclick = () => {
      wrap.querySelectorAll('[data-c]').forEach(x => x.classList.remove('on')); b.classList.add('on');
      color = b.dataset.c; strokes.forEach(s => s.color = color); redraw();
    });
    wrap.querySelector('[data-clear]').onclick = () => { strokes = []; redraw(); };
    const close = v => { window.removeEventListener('resize', size); wrap.remove(); resolve(v); };
    wrap.querySelector('[data-cancel]').onclick = () => close(null);
    wrap.querySelector('[data-save]').onclick = () => {
      if (!strokes.length) return close(null);
      // Auf Inhalt zuschneiden
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      strokes.forEach(s => s.pts.forEach(p => { x0 = Math.min(x0, p.x - p.w); y0 = Math.min(y0, p.y - p.w); x1 = Math.max(x1, p.x + p.w); y1 = Math.max(y1, p.y + p.w); }));
      const pad2 = 4, sc = 3;
      const w = x1 - x0 + pad2 * 2, h = y1 - y0 + pad2 * 2;
      const out = document.createElement('canvas'); out.width = Math.ceil(w * sc); out.height = Math.ceil(h * sc);
      const o = out.getContext('2d'); o.scale(sc, sc); o.translate(-x0 + pad2, -y0 + pad2); o.lineCap = 'round'; o.lineJoin = 'round';
      const keep = ctx; ctx = o; strokes.forEach(drawStroke); ctx = keep;
      // Live-Replay: Strichpunkte mit relativer Zeit (dt in ms, Pausen zwischen Strichen gekürzt)
      let t0 = null, tPrev = 0, off = 0;
      const rec = strokes.map(s => {
        const ts = s.pts.map(p => p.t);
        if (t0 === null) t0 = ts[0];
        else { const gap = ts[0] - tPrev; off += Math.max(0, gap - 220); }
        tPrev = ts[ts.length - 1];
        return { c: s.color, pts: s.pts.map(p => [+(p.x - x0 + pad2).toFixed(1), +(p.y - y0 + pad2).toFixed(1), +p.w.toFixed(2), Math.max(0, Math.round(p.t - t0 - off))]) };
      });
      const res = { src: out.toDataURL('image/png'), w, h, rec };
      // kurzer Lichtglanz über die fertige Unterschrift, dann schließen
      wrap.querySelector('[data-save]').disabled = true; pad.classList.add('saved');
      shine(pad).then(() => close(res));
    };
    requestAnimationFrame(size);
    window.addEventListener('resize', size);
  });
}

// ---------- Stempel ----------
export const STAMP_PRESETS = [
  { text: 'BEZAHLT', color: '#1f9d57' },
  { text: 'ERHALTEN', color: '#1d5fd1' },
  { text: 'GEPRÜFT', color: '#1d5fd1' },
  { text: 'ERLEDIGT', color: '#1f9d57' },
  { text: 'ENTWURF', color: '#8a8f99' },
  { text: 'KOPIE', color: '#8a8f99' },
  { text: 'STORNIERT', color: '#d32f2f' },
  { text: 'ABGELEHNT', color: '#d32f2f' },
  { text: 'DRINGEND', color: '#e65100' },
  { text: 'VERTRAULICH', color: '#d32f2f' },
];
export const STAMP_COLORS = ['#d32f2f', '#1d5fd1', '#1f9d57', '#e65100', '#6a3fd1', '#111318'];

export function makeStamp({ text, color, date = true, sub = '' }) {
  const S = 4;
  const lines = [];
  const meas = document.createElement('canvas').getContext('2d');
  meas.font = `800 ${34}px Helvetica, Arial, sans-serif`;
  const tw = meas.measureText(text).width + text.length * 2.5;
  const subTxt = [sub, date ? today() : ''].filter(Boolean).join(' · ');
  meas.font = `600 15px Helvetica, Arial, sans-serif`;
  const sw = subTxt ? meas.measureText(subTxt).width : 0;
  const W = Math.max(tw, sw) + 44, H = subTxt ? 84 : 62;
  const c = document.createElement('canvas'); c.width = W * S; c.height = H * S;
  const g = c.getContext('2d'); g.scale(S, S);
  g.strokeStyle = color; g.fillStyle = color; g.globalAlpha = 0.92;
  const r = 10;
  const rr = (x, y, w, h, lw) => { g.lineWidth = lw; g.beginPath(); g.roundRect(x, y, w, h, r); g.stroke(); };
  rr(3, 3, W - 6, H - 6, 3.2); rr(8, 8, W - 16, H - 16, 1.2);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `800 34px Helvetica, Arial, sans-serif`;
  if ('letterSpacing' in g) g.letterSpacing = '2.5px';
  g.fillText(text, W / 2 + 1, subTxt ? 34 : H / 2 + 1);
  if (subTxt) { if ('letterSpacing' in g) g.letterSpacing = '0.5px'; g.font = `600 15px Helvetica, Arial, sans-serif`; g.fillText(subTxt, W / 2, 62); }
  return { src: c.toDataURL('image/png'), w: W, h: H };
}

// ---------- Symbole (✓ / ✗ / •) ----------
export function makeSymbol(kind, color = '#111318') {
  const S = 6, W = 24;
  const c = document.createElement('canvas'); c.width = c.height = W * S;
  const g = c.getContext('2d'); g.scale(S, S);
  g.strokeStyle = color; g.fillStyle = color; g.lineWidth = 3; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  if (kind === 'check') { g.moveTo(4, 12.5); g.lineTo(9.5, 18); g.lineTo(20, 5.5); g.stroke(); }
  else if (kind === 'cross') { g.moveTo(5, 5); g.lineTo(19, 19); g.moveTo(19, 5); g.lineTo(5, 19); g.stroke(); }
  else { g.arc(12, 12, 5, 0, 7); g.fill(); }
  return { src: c.toDataURL('image/png'), w: W, h: W };
}

// ---------- Platzhalter für Empfänger (Signatur-Laufzettel) ----------
// Drei Bausteine, die im Editor als korallfarbene Slots erscheinen und beim Export zu echten
// PDF-Formularfeldern (AcroForm) werden – der Empfänger tippt sie auf jedem Gerät an und füllt aus.
export const SLOT_KINDS = {
  sig:  { title: 'Hier unterschreiben', sub: 'Signaturfeld zum Unterschreiben', ic: 'sign', w: 150, h: 48, tip: 'Hier unterschreiben' },
  date: { title: 'Datum / Ort', sub: 'Textfeld für Datum und Ort', ic: 'calendar', w: 120, h: 26, tip: 'Datum / Ort eintragen' },
  init: { title: 'Initialen', sub: 'Kleines Feld für Kürzel', ic: 'user', w: 54, h: 38, tip: 'Initialen eintragen' },
};
export const SLOT_LABELS = ['Kunde', 'Mieter', 'Vermieter', 'Käufer', 'Verkäufer'];

/** onPick({ slot, label, w, h }) – Baustein antippen fügt ihn ein; Label (z. B. „Kunde“) ist optional. */
export function recipientSlotsSheet(onPick) {
  return sheet({
    title: 'Platzhalter für Empfänger',
    html: `<p style="color:var(--text2);font-size:13.5px;line-height:1.45;margin:0 2px 12px">Lege Felder fest, die der Empfänger selbst ausfüllt. Beim Teilen oder Sichern werden sie zu ausfüllbaren PDF-Formularfeldern.</p>
      <div class="lbl" style="margin-top:0">Empfänger (optional)</div>
      <input class="field" data-label maxlength="30" placeholder="z. B. Kunde oder Mieter" value="${esc(settings.get('slotLabel') || '')}">
      <div class="chips" data-chips>${SLOT_LABELS.map(l => `<button class="chip" data-l="${esc(l)}">${esc(l)}</button>`).join('')}</div>
      <div class="menu" style="margin-top:14px">${Object.entries(SLOT_KINDS).map(([k, d]) => `<button class="row" data-k="${k}">
        <span class="row-ic c-orange">${icon(d.ic)}</span><span class="row-main"><span class="row-title">${esc(d.title)}</span><span class="row-sub">${esc(d.sub)}</span></span>${icon('plus')}</button>`).join('')}</div>`,
    onMount(el, api) {
      const inp = el.querySelector('[data-label]');
      el.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { haptic(); inp.value = inp.value === b.dataset.l ? '' : b.dataset.l; });
      el.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
        const label = inp.value.trim(); settings.set('slotLabel', label); haptic();
        const d = SLOT_KINDS[b.dataset.k]; api.close();
        onPick({ slot: b.dataset.k, label, w: d.w, h: d.h });
      });
    },
  });
}

export { hydrateIcons };
