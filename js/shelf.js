// ================= 3D-Bücherregal =================
// PDFs stehen als Bücher auf beleuchteten Regalbrettern. Buchrücken-Breite aus der Seitenzahl
// (18 px für 1–10 Seiten bis 64 px ab 300 Seiten), Farbe aus dem Deckblatt (harmonisch abgestuft),
// Titel senkrecht, Farb-Tag als Lesezeichen-Bändchen, Seitenzahl als Prägung.
// Antippen: Das Buch gleitet als echter 3D-Körper (preserve-3d: Rücken, Deckel, Seitenblock,
// Kopfschnitt) aus dem Regal, dreht sein Cover zum Nutzer und zeigt eine Info-Karte.
// Im Regal sind nur flache Rücken im DOM – der 3D-Körper entsteht erst beim Herausziehen.
//
// renderShelf(host, docs, { openDoc(id, mode), docMenu(d) })

import { icon } from './icons.js';
import { haptic, esc, fmtSize, fmtDate, reducedMotion } from './ui.js';
import { settings } from './settings.js';

const TAGC = { red: '#ff453a', orange: '#ff9f0a', yellow: '#ffd60a', green: '#30d158', blue: '#0a84ff', purple: '#bf5af2' };
// Ruhige Einband-Farben, falls das Deckblatt kaum Farbe hat (Rechnungen, Briefe …)
const PALETTE = [[214, 40, 32], [352, 45, 34], [150, 30, 28], [28, 45, 36], [200, 22, 30], [262, 26, 34], [12, 40, 38], [188, 38, 28], [45, 40, 38], [0, 0, 26]];
const colorCache = new Map();

const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
export const spineWidth = pages => {
  const p = Math.max(1, pages || 1);
  if (p <= 10) return 18;
  return Math.round(Math.min(64, 18 + 46 * (Math.log(p) - Math.log(10)) / (Math.log(300) - Math.log(10))));
};
const hsl = ([h, s, l]) => `hsl(${h.toFixed(0)} ${s.toFixed(0)}% ${l.toFixed(0)}%)`;

// Dominante Farbe des Deckblatts: farbige Pixel nach Farbton sammeln (weiß/schwarz/grau ignorieren)
function sampleColor(url) {
  return new Promise(res => {
    if (!url) return res(null);
    const im = new Image();
    im.onload = () => {
      try {
        const c = document.createElement('canvas'), W = 24, H = 32; c.width = W; c.height = H;
        const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, W, H);
        const d = x.getImageData(0, 0, W, H).data, bins = new Array(24).fill(0).map(() => ({ n: 0, s: 0, l: 0, h: 0 }));
        let colored = 0;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dl = mx - mn;
          if (dl < 0.18 || l > 0.92 || l < 0.08) continue;
          const s = dl / (1 - Math.abs(2 * l - 1));
          let h = mx === r ? ((g - b) / dl) % 6 : mx === g ? (b - r) / dl + 2 : (r - g) / dl + 4; h = (h * 60 + 360) % 360;
          const bin = bins[Math.floor(h / 15)]; bin.n++; bin.s += s; bin.l += l; bin.h += h; colored++;
        }
        const best = bins.reduce((a, b) => b.n > a.n ? b : a);
        res({ ratio: colored / (W * H), hsl: best.n ? [best.h / best.n, best.s / best.n * 100, best.l / best.n * 100] : null, ar: im.naturalWidth / im.naturalHeight });
      } catch { res(null); }
    };
    im.onerror = () => res(null);
    im.src = url;
  });
}
async function bookColor(d) {
  const key = d.id + ':' + (d.updated || 0);
  if (colorCache.has(key)) return colorCache.get(key);
  const smp = await sampleColor(d.thumb);
  let base;
  if (smp?.hsl && smp.ratio > 0.035) {
    // Harmonisch abstufen: satt, aber gedeckt – wie ein Leineneinband
    const [h, s, l] = smp.hsl; base = [h, Math.max(28, Math.min(68, s * 0.75)), Math.max(24, Math.min(44, l * 0.62))];
  } else base = PALETTE[hash(d.id) % PALETTE.length];
  const out = { base, ar: smp?.ar || 0.707 };
  colorCache.set(key, out);
  return out;
}

export function renderShelf(host, docs, o = {}) {
  host._shelf?.destroy();
  const reduced = reducedMotion();
  const wrap = document.createElement('div'); wrap.className = 'sh';
  host.appendChild(wrap);
  // Bücher (nur Rücken)
  const books = docs.map(d => {
    const w = spineWidth(d.pages), h = 132 + (hash(d.id) % 5) * 6;
    const el = document.createElement('button');
    el.className = 'sh-book'; el.style.width = w + 'px'; el.style.height = h + 'px';
    el.setAttribute('aria-label', `${d.name} · ${d.pages || 1} Seiten`);
    const tag = d.tags?.find(t => TAGC[t]);
    const fs = Math.max(9, Math.min(13, w * 0.36));
    el.innerHTML = `<span class="sh-spine" style="--fs:${fs}px">${tag ? `<i class="sh-rib" style="--tc:${TAGC[tag]}"></i>` : ''}<span class="sh-band t"></span><span class="sh-title">${esc(d.name.replace(/\.pdf$/i, ''))}</span><span class="sh-band b"></span><span class="sh-pg">${d.pages || 1}</span></span>`;
    const b = { d, w, h, el, col: null };
    bookColor(d).then(c => { b.col = c; paint(el, c.base); });
    el.onclick = () => pull(b);
    return b;
  });
  // Auf Regalbretter verteilen
  let lastW = 0;
  const layout = () => {
    const W = wrap.clientWidth - 28; if (!W || W === lastW) return; lastW = W;
    wrap.textContent = '';
    let row = null, used = 0;
    const newRow = () => {
      const s = document.createElement('div'); s.className = 'sh-row';
      s.innerHTML = `<div class="sh-books"></div><div class="sh-board"><i></i></div>`;
      wrap.appendChild(s); row = s.firstChild; used = 0;
    };
    newRow();
    for (const b of books) {
      if (used && used + b.w + 2 > W) newRow();
      row.appendChild(b.el); used += b.w + 2;
    }
    if (!books.length) wrap.innerHTML = '';
  };
  const ro = new ResizeObserver(layout); ro.observe(wrap);
  layout();

  // ---------- Herausziehen ----------
  let ov = null;
  async function pull(b) {
    if (ov) return;
    haptic();
    const d = b.d, c = b.col || await bookColor(d), r = b.el.getBoundingClientRect();
    const w = b.w, h = b.h, D = Math.round(h * Math.min(1.1, Math.max(0.55, c.ar)));
    const vw = innerWidth, vh = innerHeight;
    const coverW = Math.min(vw * 0.56, 250, (vh * 0.42) * c.ar), s = coverW / D;
    const tx = vw / 2 - (r.left + r.width / 2), ty = Math.min(vh * 0.34, vh / 2 - 120) - (r.top + r.height / 2) + 20;
    const prog = d.bookmark && d.pages ? Math.min(1, (d.bookmark.page + 1) / d.pages) : 0;
    const flip = settings.get('shelfFlip') !== false;
    ov = document.createElement('div'); ov.className = 'sh-ov';
    ov.innerHTML = `
      <div class="sh-stage">
        <div class="sh-3d" style="left:${r.left}px;top:${r.top}px;width:${w}px;height:${h}px;--w:${w}px;--h:${h}px;--d:${D}px">
          <div class="sh-f sh-front">${b.el.firstChild.outerHTML}</div>
          <div class="sh-f sh-cover" style="${d.thumb ? `background-image:url('${d.thumb}')` : ''}"><i></i></div>
          <div class="sh-f sh-backc"></div>
          <div class="sh-f sh-edge"></div>
          <div class="sh-f sh-top"></div>
          <div class="sh-f sh-bot"></div>
        </div>
      </div>
      <div class="sh-card" role="dialog" aria-label="${esc(d.name)}">
        <div class="sh-ct"><b>${esc(d.name.replace(/\.pdf$/i, ''))}</b><button class="sh-more" data-more aria-label="Mehr">${icon('more')}</button></div>
        <div class="sh-cm">${d.pages || 1} ${(d.pages || 1) === 1 ? 'Seite' : 'Seiten'} · ${fmtSize(d.size || 0)} · ${fmtDate(d.updated)}</div>
        <div class="sh-prog"><span><i style="width:${(prog * 100).toFixed(1)}%"></i></span><small>${d.bookmark ? `Lesezeichen auf Seite ${d.bookmark.page + 1} · ${Math.round(prog * 100)} %` : 'Noch kein Lesezeichen'}</small></div>
        <label class="sh-flip"><span>${icon('book')} Im 3D-Umblättern öffnen</span><input type="checkbox" data-flip ${flip ? 'checked' : ''}></label>
        <div class="sh-btns"><button class="btn" data-x>Zurückstellen</button><button class="btn primary" data-open>${icon('book')} Buch öffnen</button></div>
      </div>`;
    document.body.appendChild(ov);
    const box = ov.querySelector('.sh-3d'), front = ov.querySelector('.sh-front');
    paint(front, c.base); paint(ov.querySelector('.sh-backc'), c.base);
    b.el.classList.add('out');
    requestAnimationFrame(() => ov.classList.add('show'));
    const end = `translate3d(${tx.toFixed(1)}px,${ty.toFixed(1)}px,0) scale(${s.toFixed(3)}) rotateX(-9deg) rotateY(-112deg)`;
    const kf = [
      { transform: 'translate3d(0,0,0) scale(1) rotateX(0deg) rotateY(0deg)' },
      { transform: `translate3d(0,-8px,70px) scale(1.04) rotateX(-4deg) rotateY(-6deg)`, offset: 0.28 },
      { transform: end },
    ];
    const anim = box.animate(kf, { duration: reduced ? 1 : 760, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'both' });
    const close = async (after) => {
      if (!ov || ov._closing) return; ov._closing = true;
      haptic();
      ov.classList.remove('show');
      if (!reduced) { anim.playbackRate = 1.35; anim.reverse(); await anim.finished.catch(() => {}); }
      b.el.classList.remove('out');
      ov.remove(); ov = null;
      after?.();
    };
    ov.addEventListener('click', e => { if (!e.target.closest('.sh-card')) close(); });
    ov.querySelector('[data-x]').onclick = () => close();
    ov.querySelector('[data-flip]').onchange = e => { haptic(); settings.set('shelfFlip', e.target.checked); };
    ov.querySelector('[data-open]').onclick = () => {
      const mode = ov.querySelector('[data-flip]').checked ? 'flip' : 'view';
      haptic(); ov.remove(); ov = null; b.el.classList.remove('out');
      o.openDoc?.(d.id, mode);
    };
    ov.querySelector('[data-more]').onclick = () => close(() => o.docMenu?.(d));
  }

  const api = { destroy() { ro.disconnect(); ov?.remove(); ov = null; wrap.remove(); host._shelf = null; } };
  host._shelf = api;
  return api;
}

// Einband-Farbe + harmonische Abstufungen setzen
function paint(el, [h, s, l]) {
  el.style.setProperty('--bc', hsl([h, s, l]));
  el.style.setProperty('--bc2', hsl([h, s * 0.9, Math.max(10, l - 12)]));
  el.style.setProperty('--bc3', hsl([(h + 8) % 360, Math.min(80, s + 10), Math.min(70, l + 22)]));
  el.style.setProperty('--bt', l > 52 ? '#1c1d20' : 'rgba(255,255,255,.92)');
}
