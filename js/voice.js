// ================= Sprachnotiz-Pins (Audio-Kommentare) =================
// Aufnahme (MediaRecorder, kompaktes Sprachformat), lokale Ablage und schwebender Mini-Player.
// Audio liegt im IndexedDB-Store „voice“ (Schlüssel `${docId}:${pinId}`) – nur lokal, nicht in der Cloud
// (daher rawPut/rawDel). Der Pin selbst (Position, Dauer, Wellenform) steckt als Objekt `type:'voice'`
// in doc.objects und wandert so mit Undo/Cloud mit; er wird NICHT ins PDF eingebrannt.
import { db } from './db.js';
import { icon } from './icons.js';
import { sheet, toast, haptic } from './ui.js';

export const MAX_SEC = 60;
export const PIN = 36;                                    // Kantenlänge des Pins in PDF-Einheiten
const MIMES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
export const fmtTime = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

// ---------------- Ablage ----------------
const key = (docId, id) => docId + ':' + id;
export const putVoice = (docId, id, v) => db.rawPut('voice', { id: key(docId, id), doc: docId, buf: v.buf, mime: v.mime, dur: v.dur });
export const getVoice = (docId, id) => db.get('voice', key(docId, id)).catch(() => null);
export const delVoice = (docId, id) => db.rawDel('voice', key(docId, id)).catch(() => {});
/** Alle Sprachnotizen eines Dokuments löschen (endgültiges Löschen). */
export async function dropVoiceDoc(docId) {
  try { for (const k of await db.keys('voice')) if (String(k).startsWith(docId + ':')) await db.rawDel('voice', k); } catch (e) { console.warn(e); }
}
/** Audio entfernen, zu dem es keinen Pin mehr gibt (nach Löschen, ohne dass Undo es noch braucht). */
export async function sweepVoice(docId, objects) {
  try {
    const keep = new Set(objects.filter(o => o.type === 'voice').map(o => key(docId, o.id)));
    for (const k of await db.keys('voice')) if (String(k).startsWith(docId + ':') && !keep.has(k)) await db.rawDel('voice', k);
  } catch (e) { console.warn(e); }
}
export async function voiceBase64(docId, id) {
  const v = await getVoice(docId, id); if (!v) return null;
  const u = new Uint8Array(v.buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return { mime: v.mime, d: btoa(s) };
}

// ---------------- Aufnahme-Sheet ----------------
/** Öffnet das Aufnahme-Sheet. Ergebnis: { buf, mime, dur, peaks } oder null (abgebrochen). */
export function recordSheet() {
  return new Promise(resolve => {
    if (!canRecord()) { toast('Aufnahme wird auf diesem Gerät nicht unterstützt', true); return resolve(null); }
    let done = false, rec = null, stream = null, ac = null, raf = 0, tick = 0, t0 = 0, chunks = [], levels = [], saveIt = false, api = null;
    const finish = v => { if (done) return; done = true; resolve(v); };
    const cleanup = () => {
      cancelAnimationFrame(raf); clearInterval(tick);
      try { stream?.getTracks().forEach(t => t.stop()); } catch {}
      try { if (ac && ac.state !== 'closed') ac.close().catch(() => {}); } catch {}
      ac = null;
    };
    sheet({
      title: 'Sprachnotiz',
      html: `<div class="vr">
        <div class="vr-time"><b data-t>0:00</b><span> / ${fmtTime(MAX_SEC)}</span></div>
        <div class="vr-meter" data-m>${'<i></i>'.repeat(32)}</div>
        <p class="vr-msg" data-msg>Tippe auf den Knopf, um die Aufnahme zu starten.</p>
        <button class="vr-rec" data-rec aria-label="Aufnahme starten"><span></span></button>
        <div class="btn-row" style="margin-top:14px"><button class="btn" data-cancel>Abbrechen</button></div>
      </div>`,
      onClose() { if (rec && rec.state !== 'inactive' && !saveIt) { try { rec.onstop = null; rec.stop(); } catch {} } cleanup(); finish(null); },
      onMount(el, a) {
        api = a;
        const bars = [...el.querySelectorAll('[data-m] i')], tEl = el.querySelector('[data-t]'), msg = el.querySelector('[data-msg]'), btn = el.querySelector('[data-rec]');
        el.querySelector('[data-cancel]').onclick = () => a.close();
        const stop = () => {
          if (!rec || rec.state === 'inactive') return;
          saveIt = true; clearInterval(tick);
          try { rec.stop(); } catch {}
        };
        const start = async () => {
          btn.disabled = true; msg.textContent = 'Mikrofon wird gestartet …';
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
            if (done || a.closed) { cleanup(); return; }
            const mime = MIMES.find(m => MediaRecorder.isTypeSupported?.(m)) || '';
            rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 });
            const type = rec.mimeType || mime || 'audio/mp4';
            rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
            rec.onstop = async () => {
              const dur = (performance.now() - t0) / 1000;
              cleanup();
              if (!saveIt) return;
              if (dur < 0.6 || !chunks.length) { toast('Aufnahme zu kurz'); a.close(); return; }
              const blob = new Blob(chunks, { type }), buf = await blob.arrayBuffer();
              finish({ buf, mime: type.split(';')[0], dur: Math.min(MAX_SEC, dur), peaks: peaksOf(levels) });
              a.close();
            };
            // Live-Pegel
            const AC = window.AudioContext || window.webkitAudioContext;
            const an = (ac = new AC()).createAnalyser(); an.fftSize = 512; an.smoothingTimeConstant = .6;
            ac.createMediaStreamSource(stream).connect(an);
            const buf = new Uint8Array(an.fftSize), hist = new Array(bars.length).fill(0); let lastPush = 0;
            const loop = now => {
              an.getByteTimeDomainData(buf);
              let s = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; s += v * v; }
              const lvl = Math.min(1, Math.sqrt(s / buf.length) * 4.2);
              if (now - lastPush > 55) { lastPush = now; hist.push(lvl); hist.shift(); levels.push(lvl); }
              bars.forEach((b, k) => { b.style.transform = `scaleY(${(.12 + hist[k] * .88).toFixed(3)})`; });
              raf = requestAnimationFrame(loop);
            };
            raf = requestAnimationFrame(loop);
            rec.start(250); t0 = performance.now();
            btn.disabled = false; btn.classList.add('on'); btn.setAttribute('aria-label', 'Aufnahme beenden');
            msg.textContent = 'Aufnahme läuft … Tippe zum Beenden.';
            haptic();
            tick = setInterval(() => {
              const s = (performance.now() - t0) / 1000;
              tEl.textContent = fmtTime(s);
              if (s >= MAX_SEC) stop();
            }, 200);
          } catch (e) {
            console.warn(e); cleanup(); btn.disabled = false;
            msg.textContent = e?.name === 'NotAllowedError' || e?.name === 'SecurityError'
              ? 'Kein Zugriff aufs Mikrofon. Erlaube es in den Einstellungen deines Geräts (Safari/Nibvion → Mikrofon).'
              : 'Aufnahme konnte nicht gestartet werden.';
            msg.classList.add('err');
          }
        };
        btn.onclick = () => { if (rec && rec.state === 'recording') stop(); else if (!rec) start(); };
      },
    });
  });
}
// Pegelverlauf → 40 Balken (0..1)
function peaksOf(lv, n = 40) {
  if (!lv.length) return new Array(n).fill(.2);
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * lv.length / n), b = Math.max(a + 1, Math.floor((i + 1) * lv.length / n));
    let m = 0; for (let k = a; k < b && k < lv.length; k++) m = Math.max(m, lv[k]);
    out.push(m);
  }
  const mx = Math.max(.15, ...out);
  return out.map(v => +Math.max(.08, v / mx).toFixed(2));
}

// ---------------- Mini-Player ----------------
let cur = null;                                           // laufender Player
export function closePlayer() { cur?.close(); }

/** Schwebender iOS-Mini-Player. o = Pin-Objekt, host = Element, in dem er schwebt.
 *  opts: { docId, onDelete(), onFlip(on) } */
export async function openPlayer(o, host, opts) {
  closePlayer();
  const v = await getVoice(opts.docId, o.id);
  const root = document.createElement('div'); root.className = 'vplayer'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Sprachnotiz');
  const peaks = o.peaks?.length ? o.peaks : new Array(40).fill(.3);
  root.innerHTML = `
    <button class="vp-play" data-play aria-label="Abspielen"><svg class="i-play" viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg><svg class="i-pause" viewBox="0 0 24 24"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg></button>
    <div class="vp-mid">
      <div class="vp-wave" data-wave>${peaks.map(p => `<i style="height:${Math.round(12 + p * 88)}%"></i>`).join('')}</div>
      <div class="vp-meta"><span data-time>0:00 / ${fmtTime(o.dur || v?.dur || 0)}</span>${v ? '' : '<span class="vp-warn">Audio nur auf dem Aufnahmegerät</span>'}</div>
    </div>
    <div class="vp-side">
      <button class="vp-chip" data-speed aria-label="Geschwindigkeit">1×</button>
      <button class="vp-ic ${o.flip ? 'on' : ''}" data-flip aria-label="In Flipbook-Export einbetten" aria-pressed="${!!o.flip}" title="In Flipbook-Export einbetten">${icon('book')}</button>
      <button class="vp-ic danger" data-del aria-label="Löschen">${icon('trash')}</button>
    </div>
    <button class="vp-x" data-x aria-label="Schließen">${icon('x')}</button>`;
  host.appendChild(root);
  requestAnimationFrame(() => root.classList.add('show'));
  const $ = s => root.querySelector(s), bars = [...root.querySelectorAll('[data-wave] i')], timeEl = $('[data-time]');
  const total = () => audio?.duration && isFinite(audio.duration) ? audio.duration : (o.dur || v?.dur || 0);
  let audio = null, url = null, raf = 0, speed = 1;
  if (v) {
    url = URL.createObjectURL(new Blob([v.buf], { type: v.mime }));
    audio = new Audio(url); audio.preload = 'auto';
    audio.preservesPitch = true; audio.webkitPreservesPitch = true;
  } else $('[data-play]').disabled = true;
  const paint = () => {
    const t = audio?.currentTime || 0, T = total() || 1, f = Math.min(1, t / T), n = Math.floor(f * bars.length);
    bars.forEach((b, k) => b.classList.toggle('done', k < n));
    timeEl.textContent = fmtTime(t) + ' / ' + fmtTime(total());
    root.style.setProperty('--vp-f', f);
    if (audio && !audio.paused) raf = requestAnimationFrame(paint);
  };
  const setPlaying = on => { root.classList.toggle('playing', on); $('[data-play]').setAttribute('aria-label', on ? 'Pause' : 'Abspielen'); };
  if (audio) {
    audio.onplay = () => { setPlaying(true); cancelAnimationFrame(raf); raf = requestAnimationFrame(paint); };
    audio.onpause = () => { setPlaying(false); paint(); };
    audio.onended = () => { setPlaying(false); audio.currentTime = 0; paint(); };
    audio.onerror = () => { toast('Sprachnotiz konnte nicht abgespielt werden', true); setPlaying(false); };
  }
  $('[data-play]').onclick = () => { if (!audio) return; haptic(); if (audio.paused) audio.play().catch(() => toast('Wiedergabe nicht möglich', true)); else audio.pause(); };
  $('[data-speed]').onclick = e => {
    speed = speed === 1 ? 1.5 : 1; haptic();
    if (audio) audio.playbackRate = speed;
    e.currentTarget.textContent = speed === 1 ? '1×' : '1,5×'; e.currentTarget.classList.toggle('on', speed !== 1);
  };
  $('[data-wave]').onpointerdown = e => {                                     // Antippen = Springen
    if (!audio) return; const r = e.currentTarget.getBoundingClientRect();
    audio.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total(); paint();
  };
  $('[data-flip]').onclick = e => {
    const on = !o.flip; o.flip = on; haptic();
    e.currentTarget.classList.toggle('on', on); e.currentTarget.setAttribute('aria-pressed', on);
    opts.onFlip?.(on); toast(on ? 'Wird im 3D-Flipbook eingebettet' : 'Nicht im Flipbook');
  };
  $('[data-del]').onclick = () => { haptic(); close(); opts.onDelete?.(); };
  $('[data-x]').onclick = () => close();
  function close() {
    if (cur !== api) return; cur = null;
    cancelAnimationFrame(raf);
    try { audio?.pause(); } catch {}
    if (url) URL.revokeObjectURL(url);
    root.classList.remove('show'); setTimeout(() => root.remove(), 320);
  }
  const api = { close, id: o.id };
  cur = api;
  paint();
  if (audio) audio.play().catch(() => {});                                    // sofort abspielen (Antippen = Geste)
  return api;
}
