// ================= Viewer-Werkzeuge: Sonar · Fachbegriff-Erklärer · Mini-Notizblock =================
// Alles lokal, ohne Netz:
//  1. Sonar: Koralle-Welle über der sichtbaren Seite, markiert URLs, E-Mails, Telefonnummern & IBANs
//     mit pulsierenden Rahmen. Tipp auf einen Treffer → Link öffnen, Anrufen, Mail schreiben, IBAN kopieren.
//  2. Fachbegriff-Erklärer: Kürzel antippen oder markieren → Infokarte aus js/lexicon.js.
//  3. Mini-Notizblock: schmales Koralle-Tab am rechten Rand, Notizen pro Dokument (doc.scratch).
import { viewerApi, tselHooks } from './editor.js';
import { icon } from './icons.js';
import { toast, haptic, esc } from './ui.js';
import { lookup } from './lexicon.js';

const $ = id => document.getElementById(id);
const api = () => viewerApi();
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  try {
    const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0;top:0';
    document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok;
  } catch { return false; }
}
async function copyToast(text, msg = 'Kopiert') { haptic(); toast(await copy(text) ? msg : 'Kopieren nicht möglich', false); }

// ---------------------------------------------------------------------------------
// 1. Sonar – Erkennung
// ---------------------------------------------------------------------------------
const TLD = 'de|com|net|org|eu|io|info|biz|shop|store|app|dev|at|ch|nl|fr|it|es|pl|uk|co|me|tv|online|site|tech|cloud|email';
const RE = {
  mail: /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi,
  url: new RegExp(String.raw`(?:https?:\/\/|www\.)[^\s<>"']+|\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:${TLD})(?:\/[^\s<>"']*)?(?![\w.-]*@)(?![\w-])`, 'gi'),
  iban: /[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?/g,
  tel: /(?<![\d-])(?:\+|00)\d{1,3}[\d\s\/().-]{6,}\d|(?<![\d-])\(?0\d{2,5}\)?[\d\s\/.-]{5,}\d/g,
};
const mod97 = s => {
  const r = s.slice(4) + s.slice(0, 4); let rem = 0;
  for (const ch of r) { const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55); for (const d of v) rem = (rem * 10 + +d) % 97; }
  return rem === 1;
};
const ibanOk = c => c.length >= 15 && c.length <= 34 && /^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(c) && mod97(c);
const trimUrl = s => {
  let u = s.replace(/[.,;:!?»«"'„“”]+$/, '');
  while (u.endsWith(')') && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) u = u.slice(0, -1);
  return u;
};

/** Treffer in einem Text: [{ kind, text, start, end }] ohne Überschneidungen (IBAN > Mail > URL > Telefon) */
export function findHits(text) {
  const out = [], taken = (a, b) => out.some(h => a < h.end && b > h.start);
  const add = (kind, start, str) => { if (str && !taken(start, start + str.length)) out.push({ kind, text: str, start, end: start + str.length }); };
  let m;
  RE.iban.lastIndex = 0;
  while ((m = RE.iban.exec(text))) {
    const before = text[m.index - 1]; if (before && /[A-Z0-9]/i.test(before)) continue;
    const cand = m[0], compact = cand.replace(/ /g, '');
    for (let n = compact.length; n >= 15; n--) {
      if (!ibanOk(compact.slice(0, n))) continue;
      let seen = 0, end = 0; while (end < cand.length && seen < n) { if (cand[end] !== ' ') seen++; end++; }
      add('iban', m.index, cand.slice(0, end)); break;
    }
  }
  RE.mail.lastIndex = 0; while ((m = RE.mail.exec(text))) add('mail', m.index, m[0]);
  RE.url.lastIndex = 0; while ((m = RE.url.exec(text))) { const u = trimUrl(m[0]); if (!/^\d+(\.\d+)+$/.test(u)) add('url', m.index, u); }
  RE.tel.lastIndex = 0;
  while ((m = RE.tel.exec(text))) {
    const t = m[0].replace(/[\s.\-/]+$/, ''), digits = t.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15 || /^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(t)) continue;
    add('tel', m.index, t);
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Zeilen aus den Textstücken einer Seite; Zeichenposition → Rechteck (Seiteneinheiten) */
function lines(items) {
  const rows = [];
  [...items].sort((a, b) => a.top - b.top).forEach(it => {
    const r = rows.find(r => Math.abs(r.mid - (it.top + it.h / 2)) < Math.min(r.h, it.h) * 0.5);
    if (r) r.items.push(it); else rows.push({ mid: it.top + it.h / 2, h: it.h, items: [it] });
  });
  return rows.map(r => {
    r.items.sort((a, b) => a.x - b.x);
    let text = '', segs = [];
    r.items.forEach((it, k) => {
      if (k) text += ' ';
      segs.push({ it, from: text.length, to: text.length + it.str.length }); text += it.str;
    });
    return { text, segs };
  });
}
function rectOf(line, a, b) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of line.segs) {
    const lo = Math.max(a, s.from), hi = Math.min(b, s.to); if (lo >= hi) continue;
    const L = s.it.str.length || 1;
    x0 = Math.min(x0, s.it.x + s.it.w * (lo - s.from) / L); x1 = Math.max(x1, s.it.x + s.it.w * (hi - s.from) / L);
    y0 = Math.min(y0, s.it.top); y1 = Math.max(y1, s.it.top + s.it.h);
  }
  return x1 > x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}
export async function scanPage(a, i) {
  const items = await a.searchItems(i);
  const res = [];
  for (const ln of lines(items)) for (const h of findHits(ln.text)) { const r = rectOf(ln, h.start, h.end); if (r) res.push({ ...h, ...r, page: i }); }
  return res;
}

function act(h) {
  haptic();
  if (h.kind === 'iban') return copyToast(h.text.replace(/\s+/g, ' ').trim(), 'IBAN kopiert');
  if (h.kind === 'mail') return void (location.href = 'mailto:' + h.text);
  if (h.kind === 'tel') return void (location.href = 'tel:' + h.text.replace(/[^\d+]/g, '').replace(/^00/, '+'));
  const u = /^https?:\/\//i.test(h.text) ? h.text : 'https://' + h.text;
  window.open(u, '_blank', 'noopener');
}
const KIND = { url: 'Link öffnen', mail: 'Mail schreiben', tel: 'Anrufen', iban: 'IBAN kopieren' };

let sonarOn = false;
function clearSonar() {
  document.querySelectorAll('.sonar-hit, .sonar-wave').forEach(n => n.remove());
  sonarOn = false; $('sonar-chip')?.classList.remove('on');
}
async function runSonar() {
  const a = api(); if (!a.open()) return;
  if (sonarOn && document.querySelector('.sonar-hit')) { clearSonar(); haptic(); return; }
  clearSonar(); haptic(); sonarOn = true; $('sonar-chip').classList.add('on');
  const host = a.host(), sc = a.scrollEl(), sr = sc.getBoundingClientRect(), hr = host.getBoundingClientRect();
  const btn = $('sonar-chip').getBoundingClientRect(), ox = btn.left + btn.width / 2, oy = btn.top + btn.height / 2;
  if (!reduced()) {
    const w = document.createElement('div'); w.className = 'sonar-wave';
    w.style.cssText = `left:${ox - hr.left}px;top:${oy - hr.top}px`; host.appendChild(w);
    w.addEventListener('animationend', () => w.remove());
  }
  const vis = [];
  for (let i = 0; i < a.count(); i++) { const r = a.pageEl(i)?.getBoundingClientRect(); if (r && r.bottom > sr.top && r.top < sr.bottom) vis.push(i); }
  let n = 0;
  for (const i of vis) {
    const el = a.pageEl(i), inf = a.info(i); if (!el || !inf) continue;
    for (const h of await scanPage(a, i)) {
      const b = document.createElement('button');
      b.className = 'sonar-hit k-' + h.kind; b.setAttribute('aria-label', `${KIND[h.kind]}: ${h.text}`);
      const pad = 1.5;
      b.style.cssText = `left:${(h.x - pad) / inf.w * 100}%;top:${(h.y - pad) / inf.h * 100}%;width:${(h.w + pad * 2) / inf.w * 100}%;height:${(h.h + pad * 2) / inf.h * 100}%`;
      const r = el.getBoundingClientRect();
      const dist = Math.hypot(r.left + (h.x + h.w / 2) / inf.w * r.width - ox, r.top + (h.y + h.h / 2) / inf.h * r.height - oy);
      b.style.animationDelay = reduced() ? '0s' : Math.min(1.1, dist / 900) + 's';
      b.innerHTML = `<span>${KIND[h.kind]}</span>`;
      b.addEventListener('pointerdown', e => e.stopPropagation());
      b.addEventListener('click', e => { e.stopPropagation(); act(h); });
      el.appendChild(b); n++;
    }
  }
  if (!n) { toast('Keine Links, Nummern oder IBANs auf dieser Seite'); clearSonar(); }
  else toast(`${n} Treffer – antippen zum Ausführen`);
}

// ---------------------------------------------------------------------------------
// 2. Fachbegriff-Karte
// ---------------------------------------------------------------------------------
let card, cardT;
function showCard(hit) {
  const host = api().host();
  if (!card) {
    card = document.createElement('div'); card.className = 'vk-card'; card.setAttribute('role', 'dialog');
    card.addEventListener('pointerdown', e => e.stopPropagation());
    card.addEventListener('click', e => { if (e.target.closest('[data-x]')) hideCard(); else if (e.target.closest('[data-cp]')) copyToast(`${card.dataset.term}: ${card.dataset.text}`); });
    host.appendChild(card);
  }
  clearTimeout(cardT);
  card.dataset.term = hit.term; card.dataset.text = `${hit.long} – ${hit.text}`;
  card.innerHTML = `<div class="vk-h"><b>${esc(hit.term)}</b><span>${esc(hit.long)}</span><button data-cp aria-label="Erklärung kopieren">${icon('copy')}</button><button data-x aria-label="Schließen">${icon('x')}</button></div><p>${esc(hit.text)}</p>`;
  card.classList.remove('show'); void card.offsetWidth; card.classList.add('show'); haptic();
  cardT = setTimeout(hideCard, 12000);
}
function hideCard() { clearTimeout(cardT); card?.classList.remove('show'); }

function initTerms() {
  const a = api, sc = () => a().scrollEl();
  let tapT = 0, last = 0;
  document.addEventListener('click', async e => {
    const s = sc(); if (!s || !a().open() || a().mode() !== 'view' || !s.contains(e.target) || e.target.closest('.sonar-hit, .vk-card, .tselbar, [data-tsh]')) return;
    const now = Date.now(); if (now - last < 320) { clearTimeout(tapT); last = 0; return; }   // Doppeltipp = Zoom
    last = now;
    const cx = e.clientX, cy = e.clientY;
    clearTimeout(tapT);
    tapT = setTimeout(async () => {
      const w = await a().wordAtClient(cx, cy);
      const hit = w && lookup(w.s);
      if (hit) showCard(hit); else hideCard();
    }, 330);
  }, true);
  // Markierter Text: Kürzel in der Auswahl erklären (Kette mit Umrechner js/unitfx.js)
  const place = tselHooks.place, hide = tselHooks.hide;
  tselHooks.place = (pos, text) => {
    place?.(pos, text);
    const t = String(text || '').trim(), hit = t.length <= 40 && (lookup(t) || lookup(t.split(/\s+/)[0]));
    if (hit && (card?.dataset.term !== hit.term || !card.classList.contains('show'))) showCard(hit);
  };
  tselHooks.hide = () => { hide?.(); hideCard(); };
}

// ---------------------------------------------------------------------------------
// 3. Mini-Notizblock
// ---------------------------------------------------------------------------------
function initPad() {
  const host = $('editor');
  const tab = document.createElement('button');
  tab.className = 'pad-tab'; tab.setAttribute('aria-label', 'Notizblock'); tab.innerHTML = '<span>Notizen</span>';
  const pad = document.createElement('div'); pad.className = 'pad'; pad.setAttribute('aria-hidden', 'true');
  pad.innerHTML = `<div class="pad-h"><b>Notizblock</b><span class="pad-st" data-st></span><button data-x aria-label="Einklappen">${icon('x')}</button></div>
    <textarea spellcheck="false" autocapitalize="off" placeholder="Seriennummern, IBANs, Zwischenergebnisse …" aria-label="Notiz zum Dokument"></textarea>
    <div class="pad-b"><button data-cp>${icon('copy')}<span>Kopieren</span></button><button data-sv>${icon('check')}<span>Speichern</span></button><button data-cl>${icon('x')}<span>Leeren</span></button></div>`;
  host.append(tab, pad);
  [tab, pad].forEach(n => n.addEventListener('pointerdown', e => e.stopPropagation()));
  const ta = pad.querySelector('textarea'), st = pad.querySelector('[data-st]');
  const drafts = new Map(); let docId = null;
  const load = () => {
    const d = api().doc(); if (!d) return;
    if (d.id !== docId) { docId = d.id; ta.value = drafts.get(d.id) ?? d.scratch ?? ''; st.textContent = d.scratch ? 'gespeichert' : ''; tab.classList.toggle('has', !!d.scratch); }
  };
  const open = on => {
    if (on) load();
    pad.classList.toggle('open', on); tab.classList.toggle('shift', on); pad.setAttribute('aria-hidden', String(!on)); haptic();
    if (!on) ta.blur();
  };
  tab.onclick = () => open(!pad.classList.contains('open'));
  ta.addEventListener('input', () => { drafts.set(docId, ta.value); st.textContent = 'ungespeichert'; });
  const save = async () => {
    const d = api().doc(); if (!d) return;
    d.scratch = ta.value.trim() ? ta.value : undefined; if (!d.scratch) delete d.scratch;
    drafts.delete(d.id); await api().save();
    st.textContent = d.scratch ? 'gespeichert' : ''; tab.classList.toggle('has', !!d.scratch);
  };
  pad.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-x')) return open(false);
    if (b.hasAttribute('data-cp')) { if (!ta.value.trim()) return toast('Nichts zu kopieren'); return copyToast(ta.value); }
    if (b.hasAttribute('data-sv')) { haptic(); await save(); return toast('Zum Dokument gespeichert'); }
    if (b.hasAttribute('data-cl')) { haptic(); ta.value = ''; await save(); }
  });
  // Dokumentwechsel (z. B. über Dokument-Tabs) prüfen – der Takt läuft nur bei offenem Viewer im Vordergrund
  let iv = 0;
  const poll = () => {
    const on = host.classList.contains('open') && !document.hidden;
    if (on && !iv) iv = setInterval(() => { if (host.classList.contains('open')) load(); }, 1500);
    else if (!on && iv) { clearInterval(iv); iv = 0; }
  };
  // Dokumentwechsel / Editor öffnen: Zustand zurücksetzen
  new MutationObserver(() => { poll(); if (!host.classList.contains('open')) { pad.classList.remove('open'); tab.classList.remove('shift'); docId = null; clearSonar(); hideCard(); } else if (docId !== api().doc()?.id) { docId = null; load(); } })
    .observe(host, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', poll);   // einmalig (initPad läuft nur beim Start)
  poll();
}

export function initViewerKit() {
  $('sonar-chip')?.addEventListener('click', runSonar);
  initTerms();
  initPad();
}
