// ================= PDF-Vorleser mit Satz-Highlight =================
// Web Speech API (window.speechSynthesis), alles lokal. Der Seitentext (oder bei Scans der OCR-Text) wird in
// Sätze zerlegt; jeder Satz ist eine eigene Äußerung. Der gerade gesprochene Satz leuchtet in Koralle auf der Seite.
import { icon } from './icons.js';
import { toast, haptic } from './ui.js';

const RATES = [0.8, 1, 1.25];
const ABBR = /(?:^|[\s(])(?:z|u|d|i|e|v|o|s|bzw|ca|usw|vgl|nr|abs|str|dr|prof|hr|fr|mr|mrs|ms|st|etc|inkl|ggf|evtl|max|min|tel|vs|no|co|inc|ltd|jr|sr)$/i;

let api = null, bar = null, st = null;
let tok = 0;                                      // veraltete Rückrufe erkennen

// ---------- Text → Sätze ----------
export function buildPageText(items) {
  let text = '', prev = null;
  const segs = [];
  for (const it of items) {
    let str = String(it.str || '').replace(/\s+/g, ' ');
    if (!str.trim()) continue;
    if (prev) {
      const same = Math.abs((prev.top + prev.h / 2) - (it.top + it.h / 2)) < Math.min(prev.h, it.h) * 0.5;
      if (!same && /\p{L}-$/u.test(prev.str) && /^\p{Ll}/u.test(str.trim())) {          // Silbentrennung am Zeilenende
        text = text.slice(0, -1); segs[segs.length - 1].e--; str = str.trimStart();
      } else if (!/\s$/.test(text) && !/^\s/.test(str)) text += ' ';
    }
    segs.push({ s: text.length, e: text.length + str.length, it });
    text += str; prev = { str, top: it.top, h: it.h };
  }
  return { text, segs };
}

export function splitSentences(text) {
  const cuts = [0], re = /[.!?…]+["')\]»“”]*\s+(?=["„“(\[A-ZÄÖÜ0-9])/g;
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 12), m.index);
    if (m[0][0] === '.' && (ABBR.test(before) || /(?:^|\s)\p{L}$/u.test(before))) continue;      // z. B., Nr. 5, einzelne Buchstaben
    cuts.push(m.index + m[0].length);
  }
  cuts.push(text.length);
  const out = [];
  for (let k = 0; k < cuts.length - 1; k++) {
    let a = cuts[k]; const b = cuts[k + 1];
    while (b - a > 220) {                                    // sehr lange Sätze in Stücke (Browser brechen lange Äußerungen ab)
      const part = text.slice(a, a + 220), c = Math.max(part.lastIndexOf(', '), part.lastIndexOf('; '), part.lastIndexOf(': '), part.lastIndexOf(' '));
      const e = a + (c > 60 ? c + 1 : 220);
      out.push([a, e]); a = e;
    }
    if (b > a) out.push([a, b]);
  }
  return out.map(([a, b]) => ({ a, b, t: text.slice(a, b).trim() })).filter(x => /[\p{L}\p{N}]/u.test(x.t));
}

// ---------- Sprache DE / EN ----------
const DE = ['der', 'die', 'das', 'und', 'ist', 'nicht', 'ein', 'eine', 'mit', 'für', 'auf', 'von', 'zu', 'den', 'dem', 'im', 'sie', 'wir', 'ich', 'auch', 'sich', 'bei', 'werden', 'oder', 'als', 'wie', 'nach', 'zum', 'zur'];
const EN = ['the', 'and', 'is', 'are', 'of', 'to', 'in', 'that', 'it', 'for', 'with', 'as', 'on', 'be', 'this', 'by', 'you', 'not', 'or', 'from', 'at', 'we', 'have', 'will', 'your', 'was'];
export function detectLang(text) {
  const w = text.toLowerCase().match(/[a-zäöüß]+/g) || [];
  if (w.length < 4) return null;
  let de = (text.match(/[äöüß]/gi) || []).length * 2, en = 0;
  const D = new Set(DE), E = new Set(EN);
  for (const x of w) { if (D.has(x)) de++; if (E.has(x)) en++; }
  return de === en ? null : de > en ? 'de' : 'en';
}

function pickVoice(lang) {
  const vs = (window.speechSynthesis?.getVoices?.() || []).filter(v => v.lang && v.lang.toLowerCase().startsWith(lang));
  const pref = lang === 'de' ? 'de-de' : 'en-us';
  return vs.sort((a, b) => (b.lang.toLowerCase().replace('_', '-') === pref) - (a.lang.toLowerCase().replace('_', '-') === pref) || (b.localService - a.localService))[0] || null;
}

// ---------- Highlight ----------
function layerOf(i) {
  const pe = api.pageEl(i); if (!pe) return null;
  let l = pe.querySelector(':scope > .tts-layer');
  if (!l) { l = document.createElement('div'); l.className = 'tts-layer'; pe.insertBefore(l, pe.querySelector('svg.layer')); }
  return l;
}
function clearHl() { document.querySelectorAll('.tts-layer').forEach(l => l.textContent = ''); }

function sentenceRects(p, u) {
  const rects = [];
  for (const g of p.segs) {
    const a = Math.max(u.a, g.s), b = Math.min(u.b, g.e);
    if (b <= a) continue;
    const len = Math.max(1, g.e - g.s), it = g.it;
    rects.push({ x: it.x + it.w * ((a - g.s) / len), w: Math.max(2, it.w * ((b - a) / len)), y: it.top, h: it.h });
  }
  const out = [];
  for (const r of rects) {                                    // je Zeile zusammenfassen
    const q = out[out.length - 1];
    if (q && Math.abs((q.y + q.h / 2) - (r.y + r.h / 2)) < Math.min(q.h, r.h) * 0.5 && r.x - (q.x + q.w) < r.h * 1.5) {
      const y0 = Math.min(q.y, r.y), y1 = Math.max(q.y + q.h, r.y + r.h);
      q.w = r.x + r.w - q.x; q.y = y0; q.h = y1 - y0;
    } else out.push({ ...r });
  }
  return out;
}

function showHl(page, u) {
  clearHl();
  const l = layerOf(page.no), info = api.info(page.no); if (!l || !info) return;
  let first = null;
  for (const r of sentenceRects(page, u)) {
    const d = document.createElement('i');
    d.style.cssText = `left:${(r.x - 1) / info.w * 100}%;top:${(r.y - 1) / info.h * 100}%;width:${(r.w + 2) / info.w * 100}%;height:${(r.h + 2) / info.h * 100}%`;
    l.appendChild(d); first ||= d;
  }
  if (first) {
    const sc = api.scrollEl().getBoundingClientRect(), r = first.getBoundingClientRect();
    if (r.top < sc.top + 70 || r.bottom > sc.bottom - 110) first.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
}

// ---------- Wiedergabe ----------
async function loadPage(no) {
  setBusy(true);
  const items = await api.items(no, on => setBusy(on, 'Text wird erkannt …'));
  const { text, segs } = buildPageText(items);
  const units = splitSentences(text);
  setBusy(false);
  return { no, text, segs, units, lang: detectLang(text) };
}

async function playFrom(no, idx = 0) {
  const my = ++tok;
  speechSynthesis.cancel();
  st.playing = true; ui();
  await new Promise(r => setTimeout(r, 70));              // Safari/Chrome verschlucken ein speak() direkt nach cancel()
  while (my === tok && no < api.count()) {
    if (!st.page || st.page.no !== no) {
      st.page = await loadPage(no);
      if (my !== tok) return;
    }
    const p = st.page;
    if (!p.units.length) { no++; idx = 0; st.page = null; if (no < api.count()) api.goto(no); continue; }
    if (idx >= p.units.length) { no++; idx = 0; st.page = null; if (no < api.count()) api.goto(no); continue; }
    st.idx = idx;
    await speakUnit(p, idx, my);
    if (my !== tok) return;
    idx++;
  }
  if (my === tok) { stop(); toast('Vorlesen beendet'); }
}

function speakUnit(p, idx, my) {
  return new Promise(res => {
    const u = p.units[idx];
    const lang = p.lang || st.lastLang || 'de';
    st.lastLang = lang; ui();
    showHl(p, u);
    const ut = new SpeechSynthesisUtterance(u.t);
    ut.lang = lang === 'de' ? 'de-DE' : 'en-US';
    const v = pickVoice(lang); if (v) ut.voice = v;
    ut.rate = RATES[st.rate];
    let done = false;
    const fin = () => { if (!done) { done = true; res(); } };
    ut.onend = fin;
    ut.onerror = e => { if (e.error === 'canceled' || e.error === 'interrupted') { if (my === tok) { /* von außen gestoppt */ tok++; st.playing = false; ui(); } } else console.warn(e.error); fin(); };
    speechSynthesis.speak(ut);
  });
}

function stop() {
  tok++; try { speechSynthesis.cancel(); } catch {}
  if (st) { st.playing = false; st.page = null; }
  clearHl(); ui();
}
function pause() { tok++; try { speechSynthesis.cancel(); } catch {} st.playing = false; ui(); }
function resume() { haptic(); playFrom(st.page ? st.page.no : st.start, st.idx || 0); }
function skip(d) {
  haptic();
  const p = st.page; if (!p) return;
  let i = st.idx + d;
  if (i < 0) i = 0;
  if (i >= p.units.length) return playFrom(Math.min(p.no + 1, api.count() - 1), 0);
  st.page = p; playFrom(p.no, i);
}
function close() { stop(); bar?.classList.remove('show'); setTimeout(() => { bar?.remove(); bar = null; }, 250); st = null; }

// ---------- Oberfläche ----------
const PAUSE = '<svg class="ico" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="4.5" width="4" height="15" rx="1.2"/><rect x="14" y="4.5" width="4" height="15" rx="1.2"/></svg>';
function ui() {
  if (!bar || !st) return;
  bar.querySelector('[data-p]').innerHTML = st.playing ? PAUSE : icon('play');
  bar.querySelector('[data-p]').setAttribute('aria-label', st.playing ? 'Pause' : 'Abspielen');
  bar.querySelector('[data-r]').textContent = String(RATES[st.rate]).replace('.', ',') + '×';
  bar.querySelector('[data-l]').textContent = (st.lastLang || '–').toUpperCase();
}
function setBusy(on, msg = '') { bar?.classList.toggle('tts-busy', !!on); const m = bar?.querySelector('[data-m]'); if (m) m.textContent = on ? msg : ''; }

export function openSpeaker(a) {
  if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') return toast('Vorlesen wird auf diesem Gerät nicht unterstützt', true);
  api = a;
  if (bar) return resume();
  const r = Number(localStorage.getItem('nibvion.ttsRate'));
  st = { rate: RATES.includes(r) ? RATES.indexOf(r) : 1, playing: false, page: null, idx: 0, start: api.current(), lastLang: null };
  bar = document.createElement('div'); bar.className = 'tts-bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Vorleser');
  bar.innerHTML = `<button data-b aria-label="Satz zurück">${icon('chevronLeft')}</button><button class="tts-play" data-p></button><button data-f aria-label="Nächster Satz">${icon('chevronRight')}</button>
    <button class="tts-chip" data-r aria-label="Tempo"></button><span class="tts-chip lang" data-l></span><span class="tts-msg" data-m></span><button data-x aria-label="Schließen">${icon('x')}</button>`;
  api.host().appendChild(bar);
  bar.querySelector('[data-p]').onclick = () => { haptic(); st.playing ? pause() : resume(); };
  bar.querySelector('[data-b]').onclick = () => skip(-1);
  bar.querySelector('[data-f]').onclick = () => skip(1);
  bar.querySelector('[data-x]').onclick = () => { haptic(); close(); };
  bar.querySelector('[data-r]').onclick = () => {
    haptic(); st.rate = (st.rate + 1) % RATES.length;
    try { localStorage.setItem('nibvion.ttsRate', RATES[st.rate]); } catch {}
    ui(); if (st.playing) playFrom(st.page.no, st.idx);                // gleich mit neuem Tempo weiter
  };
  requestAnimationFrame(() => bar.classList.add('show'));
  ui(); playFrom(st.start, 0);
}

window.addEventListener('nib-tts-stop', () => { if (st && (!document.body.classList.contains('in-editor') || !api.open())) return close(); if (st) { tok++; st.playing = false; clearHl(); ui(); } });
