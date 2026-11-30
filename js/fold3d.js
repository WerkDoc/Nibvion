// ================= 3D-Falt-Simulator (Flyer, Falzblätter & Klappkarten) =================
// Seite 1 des PDFs = Außenseite, Seite 2 = Innenseite (fehlt sie: blanke Rückseite).
// Das Blatt wird in Papier-Segmente geteilt; jedes Segment ist eine eigene 3D-Ebene mit
// Vorder- und Rückseite (backface-visibility: hidden) und bekommt seinen Ausschnitt der
// Seiten-Textur über background-size/-position (eine Textur je Seite, nur einmal dekodiert).
//
// Kinematik: Alle Scharniere sind parallel → die Faltung ist ein 2D-Problem in (u, z)
// (u = Richtung quer zu den Falzen, z = zum Betrachter). Jedes Segment hat Startpunkt und
// Winkel, Kinder hängen an der Kante ihres Elternteils (Scharnier = transform-origin 0 0).
// Daraus entsteht pro Bild nur transform/opacity → reine GPU-Komposition, 60 FPS.
// Papierdicke: Jedes Kind wird beim Einklappen um m·ε zur Innenseite des Elternteils versetzt
// (m = Anzahl der Lagen, die dazwischen liegen) → kein Flackern bei deckungsgleichen Lagen.
//
// Brief-Presets (DIN 5008, A4 hoch): Falzmarken bei 105/210 mm (Form B), Adressfeld bleibt außen.
// „Briefumschlag-Fenster“ legt im gefalteten Zustand einen halbtransparenten Umschlag mit
// Sichtfenster (DIN 680, Richtwerte) über das Paket und prüft per PDF-Text, ob die Adresse passt.
// Kreuzfalz (C6) hat zwei senkrechte Falzrichtungen → eigene Kinematik mit DOMMatrix.
//
// foldView({ pdf, name }) → Promise (wird beim Schließen erfüllt)

import { icon } from './icons.js';
import { haptic, reducedMotion, easeInOut, toast } from './ui.js';
import { settings } from './settings.js';

// s = +1: Kind klappt zur Innenseite (Rückseite) des Elternteils, −1: zur Außenseite
// m = Lagen-Versatz (Papierdicke), r = [Start, Ende] der Bewegung auf dem Slider (0…1)
const TYPES = {
  half: {
    name: 'Klappkarte', sub: '2-teilig · Halbfalz', widths: [0.5, 0.5], anchor: 1,
    hinges: [{ s: 1, m: 1, r: [0, 1] }, null], orient: true,
  },
  roll: {
    name: 'Wickelfalz', sub: '3-teilig · Tri-Fold', widths: [0.326, 0.337, 0.337], anchor: 2,
    // A (Einschlag, etwas schmaler) klappt zuerst ein, danach legt sich das Ganze hinter das Titelblatt
    hinges: [{ s: 1, m: 1, r: [0, 0.55] }, { s: 1, m: 2, r: [0.42, 1] }, null],
  },
  zigzag: {
    name: 'Zickzack', sub: 'Leporello · 3-teilig', widths: [1 / 3, 1 / 3, 1 / 3], anchor: 0,
    hinges: [null, { s: 1, m: 1, r: [0, 1] }, { s: -1, m: 1, r: [0, 1] }],
  },
  gate: {
    name: 'Altarfalz', sub: 'Fensterfalz · 4-teilig', widths: [0.248, 0.252, 0.252, 0.248], anchor: 1,
    // Mittelteil (B|C) bleibt flach, beide Flügel klappen leicht versetzt zur Mitte
    hinges: [{ s: 1, m: 1, r: [0, 0.9] }, null, { s: 1, m: 0, r: [0, 0], fixed: true }, { s: 1, m: 1, r: [0.1, 1] }],
    flip: true,   // Titel = Flügel-Außenseiten → von der Gegenseite betrachten
  },
  // ---- Briefe (immer waagerechte Falze, oberes Feld mit Adresse = Anker, liegt außen) ----
  // mm = Feldhöhen von oben (Rest = letztes Feld), env = Umschlag
  dlRoll: {
    name: 'DIN lang', sub: 'Wickelfalz · DL / C6/5', mm: [105, 105], anchor: 0, letter: 'DL',
    // unteres Drittel klappt zuerst nach innen, dann legt sich alles hinter das Adressfeld
    hinges: [null, { s: 1, m: 2, r: [0.42, 1] }, { s: 1, m: 1, r: [0, 0.55] }],
  },
  dlZ: {
    name: 'DIN lang', sub: 'Z-Falz · DL / C6/5', mm: [105, 105], anchor: 0, letter: 'DL',
    hinges: [null, { s: 1, m: 1, r: [0.3, 1] }, { s: -1, m: 1, r: [0, 0.7] }],
  },
  c5: {
    name: 'DIN C5', sub: 'Halbfalz · Brief', mm: [148.5], anchor: 0, letter: 'C5',
    hinges: [null, { s: 1, m: 1, r: [0, 1] }],
  },
  c6: { name: 'DIN C6', sub: 'Kreuzfalz · Brief', cross: true, anchor: 0, letter: 'C6' },
};
const ORDER = ['half', 'roll', 'zigzag', 'gate', 'dlRoll', 'dlZ', 'c5', 'c6'];
// Umschläge in mm; Fenster 90 × 45 mm, 20 mm von links (DIN 680, Richtwerte). Paket liegt mittig.
const ENV = {
  DL: { label: 'DL · 220 × 110 mm', w: 220, h: 110, win: { x: 20, y: 50, w: 90, h: 45 } },
  C5: { label: 'C5 · 229 × 162 mm', w: 229, h: 162, win: { x: 20, y: 52, w: 90, h: 45 } },
  C6: { label: 'C6 hoch · 114 × 162 mm', w: 114, h: 162, win: { x: 20, y: 52, w: 90, h: 45 } },
};
const PT = 25.4 / 72;                    // PDF-Punkt → mm
const EPS = 1.1;                         // Papierdicke in px
const LIGHT = norm3([-0.38, -0.55, 0.74]);
const deg = Math.PI / 180;

function norm3(v) { const l = Math.hypot(...v) || 1; return v.map(x => x / l); }
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// ---------- Texturen ----------
async function pageTexture(pdf, no, longPx) {
  const page = await pdf.getPage(no);
  const v = page.getViewport({ scale: 1 });
  const k = longPx / Math.max(v.width, v.height);
  const vp = page.getViewport({ scale: k });
  const c = document.createElement('canvas');
  c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  page.cleanup?.();
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  c.width = c.height = 0;
  if (!blob) throw new Error('Textur');
  const url = URL.createObjectURL(blob);
  // vorab dekodieren, damit der erste Frame nicht ruckelt
  try { const im = new Image(); im.src = url; await im.decode(); } catch {}
  return url;
}

// ---------- Ansicht ----------
export async function foldView({ pdf, name = '' }) {
  const still = reducedMotion();
  const p1 = await pdf.getPage(1);
  const v1 = p1.getViewport({ scale: 1 });
  const ratio = v1.width / v1.height;      // Breite/Höhe des offenen Blatts
  const hasBack = pdf.numPages >= 2;
  const pageMM = { w: v1.width * PT, h: v1.height * PT };
  const isA4 = Math.abs(pageMM.w - 210) < 4 && Math.abs(pageMM.h - 297) < 4;
  let envOn = settings.get('foldEnv') !== false;

  let type = TYPES[settings.get('foldType')] ? settings.get('foldType') : 'half';
  let vert = settings.get('foldVert');
  if (typeof vert !== 'boolean') vert = ratio < 1;   // Hochformat → oben/unten klappen

  const el = document.createElement('div');
  el.className = 'fold';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '3D-Falt-Simulator');
  el.innerHTML = `
    <div class="fold-top">
      <button class="xpl-x" data-x aria-label="Schließen">${icon('x')}</button>
      <div class="xpl-title"><b>3D-Falt-Simulator</b><span>${name ? name.replace(/[<>&"]/g, '') + ' · ' : ''}S. 1 außen · ${hasBack ? 'S. 2 innen' : 'Rückseite blanko'}</span></div>
    </div>
    <div class="fold-stage">
      <div class="fold-floor"></div>
      <div class="fold-cam"><div class="fold-sheet"></div></div>
      <div class="xpl-load"><span class="xpl-spin"></span>Seiten werden vorbereitet …</div>
      <div class="fold-hint">Zum Drehen wischen · Doppeltippen = Ansicht zurücksetzen</div>
      <div class="fold-check" data-check aria-live="polite"></div>
    </div>
    <div class="fold-panel">
      <div class="fold-types no-swipe">${ORDER.map(k => `<button data-type="${k}" class="${k === type ? 'on' : ''}"><span class="fold-ti">${typeIcon(k)}</span><b>${TYPES[k].name}</b><small>${TYPES[k].sub}</small></button>`).join('')}</div>
      <div class="fold-envrow" data-envrow hidden>
        <button class="fold-envbtn" data-env aria-pressed="false">${icon('mail')}<span>Briefumschlag-Fenster</span><i class="fold-sw"></i></button>
        <small data-envinfo></small>
      </div>
      <div class="fold-orient" data-orient>
        <span>Klapprichtung</span>
        <div class="seg"><button data-v="0">Links/Rechts</button><button data-v="1">Oben/Unten</button></div>
      </div>
      <div class="fold-sl">
        <span>Offen</span>
        <input type="range" min="0" max="1000" step="1" value="0" data-p aria-label="Faltung in Prozent">
        <span>Gefaltet</span>
        <b data-pct>0 %</b>
      </div>
      <div class="fold-btns">
        <button data-act="open">${icon('book')}<span>Aufklappen</span></button>
        <button data-act="close">${icon('foldSheet')}<span>Zuklappen</span></button>
        <button data-act="turn">${icon('swap')}<span>Umdrehen</span></button>
      </div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('xpl-open');
  requestAnimationFrame(() => el.classList.add('show'));

  const $ = s => el.querySelector(s);
  const stage = $('.fold-stage'), cam = $('.fold-cam'), sheetEl = $('.fold-sheet'), floor = $('.fold-floor');
  const slider = $('[data-p]'), pct = $('[data-pct]'), orientRow = $('[data-orient]');
  const envRow = $('[data-envrow]'), envBtn = $('[data-env]'), envInfo = $('[data-envinfo]'), checkEl = $('[data-check]');
  let envEls = null, envShown = false;

  // ---- Zustand ----
  const S = {
    p: 0, rx: -16, ry: -22,        // Faltung 0…1, Kamera
    base: 1,                        // px je normierter Einheit (größte Ansicht)
    W: 1, H: 1,                     // normierte Blattmaße (u-Achse = 1)
    panels: [], dead: false, lock: null,
  };
  let tex = { front: '', back: '' };

  // ---- Segmente aufbauen ----
  function build() {
    const T = TYPES[type];
    el.classList.toggle('v', isVert());
    orientRow.hidden = !T.orient || !!T.letter;
    orientRow.querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.v === '1') === vert));
    envRow.hidden = !T.letter;
    if (T.letter) envInfo.textContent = ENV[T.letter].label;
    sheetEl.innerHTML = '';
    envEls = null; envShown = false; el.classList.remove('env-show');
    if (T.cross) { buildCross(); return; }
    let acc = 0;
    S.panels = widthsOf(T).map((w, i) => {
      const pn = document.createElement('div');
      pn.className = 'fold-pn';
      pn.innerHTML = `<div class="fold-f front"><i class="fold-sh"></i><i class="fold-cr a"></i><i class="fold-cr b"></i></div>
        <div class="fold-f back${tex.back ? '' : ' blank'}"><i class="fold-sh"></i><i class="fold-cr a"></i><i class="fold-cr b"></i></div>`;
      sheetEl.appendChild(pn);
      const P = {
        el: pn, w, u0: acc, h: T.hinges[i],
        front: pn.querySelector('.front'), back: pn.querySelector('.back'),
        u: 0, z: 0, a: 0,
      };
      P.sh = [P.front.querySelector('.fold-sh'), P.back.querySelector('.fold-sh')];
      P.cr = [[...P.front.querySelectorAll('.fold-cr')], [...P.back.querySelectorAll('.fold-cr')]];
      acc += w;
      return P;
    });
    if (T.letter) buildEnv();
    layout(); paintTextures();
  }
  const isVert = () => !!TYPES[type].letter || (!!TYPES[type].orient && vert);
  // Feldbreiten (Anteile der Blattlänge); Brief-Presets in mm ab Oberkante
  function widthsOf(T) {
    if (!T.mm) return T.widths;
    const f = T.mm.map(x => x / pageMM.h);
    return [...f, Math.max(0.05, 1 - f.reduce((a, b) => a + b, 0))];
  }
  const panelHTML = () => `<div class="fold-f front"><i class="fold-sh"></i><i class="fold-cr a"></i><i class="fold-cr b"></i></div>
        <div class="fold-f back${tex.back ? '' : ' blank'}"><i class="fold-sh"></i><i class="fold-cr a"></i><i class="fold-cr b"></i></div>`;

  // Kreuzfalz: 4 Viertel (OL = Anker mit Adressfeld). Erst untere Hälfte nach hinten, dann rechte Hälfte nach hinten.
  function buildCross() {
    S.panels = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([c, r]) => {
      const pn = document.createElement('div');
      pn.className = 'fold-pn';
      pn.innerHTML = panelHTML();
      sheetEl.appendChild(pn);
      const P = { el: pn, c, r, w: 0.5, front: pn.querySelector('.front'), back: pn.querySelector('.back'), f: 0 };
      P.sh = [P.front.querySelector('.fold-sh'), P.back.querySelector('.fold-sh')];
      for (const x of pn.querySelectorAll('.fold-cr')) x.remove();
      return P;
    });
    buildEnv();
    layout(); paintTextures();
  }

  // ---- Briefumschlag (Vorderseite mit Fenster, Rückseite mit Klappe) ----
  function buildEnv() {
    const E = ENV[TYPES[type].letter];
    const { x, y, w, h } = E.win;
    const r = Math.min(E.w, E.h) * 0.02;
    const front = document.createElement('div'), back = document.createElement('div');
    front.className = 'fold-env front'; back.className = 'fold-env back';
    front.innerHTML = `<svg viewBox="0 0 ${E.w} ${E.h}" preserveAspectRatio="none" aria-hidden="true">
      <path fill-rule="evenodd" class="fold-env-p" d="M${r} 0H${E.w - r}Q${E.w} 0 ${E.w} ${r}V${E.h - r}Q${E.w} ${E.h} ${E.w - r} ${E.h}H${r}Q0 ${E.h} 0 ${E.h - r}V${r}Q0 0 ${r} 0Z M${x + 3} ${y}H${x + w - 3}Q${x + w} ${y} ${x + w} ${y + 3}V${y + h - 3}Q${x + w} ${y + h} ${x + w - 3} ${y + h}H${x + 3}Q${x} ${y + h} ${x} ${y + h - 3}V${y + 3}Q${x} ${y} ${x + 3} ${y}Z"/>
      <rect class="fold-env-w" x="${x}" y="${y}" width="${w}" height="${h}" rx="3"/>
      <text x="${E.w - 6}" y="${E.h - 6}" text-anchor="end">${E.label}</text></svg>`;
    back.innerHTML = `<svg viewBox="0 0 ${E.w} ${E.h}" preserveAspectRatio="none" aria-hidden="true">
      <rect class="fold-env-p" width="${E.w}" height="${E.h}" rx="${r}"/>
      <path class="fold-env-l" d="M0 0L${E.w / 2} ${E.h * 0.55}L${E.w} 0M0 ${E.h}L${E.w * 0.42} ${E.h * 0.5}M${E.w} ${E.h}L${E.w * 0.58} ${E.h * 0.5}"/></svg>`;
    sheetEl.append(front, back);
    envEls = { front, back, E };
  }
  function layoutEnv() {
    if (!envEls) return;
    const T = TYPES[type], { E } = envEls, k = S.base / pageMM.h;    // px je mm
    const pw = T.cross ? pageMM.w / 2 : pageMM.w;                    // Paket = Ankerfeld oben links
    const ph = T.cross ? pageMM.h / 2 : widthsOf(T)[0] * pageMM.h;
    const ox = (E.w - pw) / 2, oy = (E.h - ph) / 2;
    const layers = S.panels.length;
    for (const [e, z, rot] of [[envEls.front, EPS * 1.6, ''], [envEls.back, -EPS * (layers + 0.6), ' rotateX(180deg)']]) {
      e.style.width = E.w * k + 'px'; e.style.height = E.h * k + 'px';
      e.style.transform = `translate3d(${(-ox * k).toFixed(2)}px,${(-oy * k).toFixed(2)}px,${z.toFixed(2)}px)${rot}`;
    }
    // Fenster in Blatt-Koordinaten (mm ab oben links)
    envEls.win = { x: E.win.x - ox, y: E.win.y - oy, w: E.win.w, h: E.win.h };
  }

  // Ausschnitt der Seiten-Textur je Segment (Prozentwerte → unabhängig von der Pixelgröße)
  function paintTextures() {
    if (TYPES[type].cross) {
      for (const P of S.panels) {
        for (const [f, url, row] of [[P.front, tex.front, P.r], [P.back, tex.back, 1 - P.r]]) {
          if (!url) { f.style.backgroundImage = ''; continue; }
          f.style.backgroundImage = `url("${url}")`;
          f.style.backgroundSize = '200% 200%';
          f.style.backgroundPosition = `${P.c * 100}% ${row * 100}%`;
        }
        P.back.classList.toggle('blank', !tex.back);
      }
      return;
    }
    const v = isVert();
    for (const P of S.panels) {
      const span = 1 - P.w;
      const posF = span > 0 ? (P.u0 / span) * 100 : 0;
      const posB = span > 0 ? ((1 - P.u0 - P.w) / span) * 100 : 0;   // Innenseite gespiegelt
      const size = `${(100 / P.w).toFixed(4)}%`;
      for (const [f, url, pos] of [[P.front, tex.front, posF], [P.back, tex.back, posB]]) {
        if (!url) { f.style.backgroundImage = ''; continue; }
        f.style.backgroundImage = `url("${url}")`;
        f.style.backgroundSize = v ? `100% ${size}` : `${size} 100%`;
        f.style.backgroundPosition = v ? `0 ${pos.toFixed(4)}%` : `${pos.toFixed(4)}% 0`;
      }
      P.back.classList.toggle('blank', !tex.back);
    }
  }

  // ---- Größen (ändern sich nur bei Drehung des iPhones / Typwechsel) ----
  function layout() {
    const r = stage.getBoundingClientRect();
    const v = isVert();
    // normierte Maße: Länge entlang der Falz-Achse = 1
    S.W = 1; S.H = v ? ratio : 1 / ratio;    // H = Ausdehnung quer zur Achse
    // Größte Ansicht = komplett gefaltet; offen wird per Kamera-Skalierung verkleinert (bleibt scharf)
    S.fitW = r.width; S.fitH = r.height;
    if (TYPES[type].cross) {
      const aW = r.width * 0.84, aH = r.height * 0.7;
      S.base = Math.min(aW / (ratio / 2), aH / 0.5);
      S.minScale = Math.min(aW / ratio, aH) / S.base;
      for (const P of S.panels) { P.el.style.width = ratio / 2 * S.base + 'px'; P.el.style.height = 0.5 * S.base + 'px'; }
      layoutEnv(); render(); return;
    }
    const maxW = Math.max(...widthsOf(TYPES[type]));
    S.base = fitFor(maxW, 0, r);
    S.minScale = fitFor(1, 0, r) / S.base;
    for (const P of S.panels) {
      const len = P.w * S.base, cross = S.H * S.base;
      P.el.style.width = (v ? cross : len) + 'px';
      P.el.style.height = (v ? len : cross) + 'px';
    }
    layoutEnv(); render();
  }
  // Maßstab, damit ein Objekt mit Ausdehnung ext (entlang u bzw. z) und Querseite H passt
  function fitFor(ext, extZ, r = { width: S.fitW, height: S.fitH }) {
    const v = isVert();
    const along = Math.max(ext, extZ * 0.9), cross = S.H;
    const aW = r.width * 0.84, aH = r.height * 0.7;
    return v ? Math.min(aH / along, aW / cross) : Math.min(aW / along, aH / cross);
  }

  // ---- Kinematik ----
  const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : (still ? t : easeInOut(t));
  const hingeFrac = (h, p) => {
    if (!h || h.fixed) return 0;
    const [a, b] = h.r; return ease(clamp((p - a) / Math.max(1e-6, b - a), 0, 1));
  };
  function solve(p) {
    const T = TYPES[type], n = S.panels.length, k = T.anchor;
    const eps = EPS / S.base;    // normiert
    const dir = a => [Math.cos(a), -Math.sin(a)];
    const nrm = a => [Math.sin(a), Math.cos(a)];
    const A = S.panels[k]; A.u = 0; A.z = 0; A.a = 0; A.f = 0;
    for (let i = k + 1; i < n; i++) {
      const Pp = S.panels[i - 1], P = S.panels[i], h = P.h, f = hingeFrac(h, p), s = h?.s || 1;
      const d = dir(Pp.a), np = nrm(Pp.a);
      P.a = Pp.a + s * f * Math.PI; P.f = f; P.s = s;
      const off = -s * eps * (h?.m || 0) * f;
      P.u = Pp.u + Pp.w * d[0] + np[0] * off; P.z = Pp.z + Pp.w * d[1] + np[1] * off;
    }
    for (let i = k - 1; i >= 0; i--) {
      const Pp = S.panels[i + 1], P = S.panels[i], h = P.h, f = hingeFrac(h, p), s = h?.s || 1;
      const np = nrm(Pp.a);
      P.a = Pp.a - s * f * Math.PI; P.f = f; P.s = s;
      const off = -s * eps * (h?.m || 0) * f;
      const eu = Pp.u + np[0] * off, ez = Pp.z + np[1] * off, d = dir(P.a);
      P.u = eu - P.w * d[0]; P.z = ez - P.w * d[1];
    }
    // Hülle → Mitte & Ausdehnung
    let u0 = Infinity, u1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const P of S.panels) {
      const d = dir(P.a), eu = P.u + P.w * d[0], ez = P.z + P.w * d[1];
      u0 = Math.min(u0, P.u, eu); u1 = Math.max(u1, P.u, eu); z0 = Math.min(z0, P.z, ez); z1 = Math.max(z1, P.z, ez);
    }
    return { cu: (u0 + u1) / 2, cz: (z0 + z1) / 2, eu: u1 - u0, ez: z1 - z0 };
  }

  // ---- Zeichnen: nur transform & opacity ----
  // Kreuzfalz: Matrizen je Viertel, Hülle aus den Eckpunkten
  function renderCross() {
    const B = S.base, hw = ratio / 2 * B, hh = 0.5 * B;
    const f1 = ease(clamp(S.p / 0.5, 0, 1)), f2 = ease(clamp((S.p - 0.45) / 0.55, 0, 1));
    const bottom = m => m.translate(0, hh, -EPS * f1).rotate(-180 * f1, 0, 0);
    const G = new DOMMatrix().translate(hw, 0, -3 * EPS * f2).rotate(0, 180 * f2, 0);
    const M = [new DOMMatrix(), G, bottom(new DOMMatrix()), bottom(G)];
    S.panels[0].f = 0; S.panels[1].f = S.panels[3].f = f2; S.panels[2].f = f1;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const m of M) for (const [x, y] of [[0, 0], [hw, 0], [0, hh], [hw, hh]]) {
      const q = m.transformPoint(new DOMPoint(x, y, 0));
      x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z);
    }
    const zoom = clamp(Math.min(S.fitW * 0.84 / Math.max(1, x1 - x0, (z1 - z0) * 0.9), S.fitH * 0.7 / Math.max(1, y1 - y0)), S.minScale, 1);
    cam.style.transform = `scale3d(${zoom.toFixed(4)},${zoom.toFixed(4)},${zoom.toFixed(4)}) rotateX(${S.rx.toFixed(2)}deg) rotateY(${S.ry.toFixed(2)}deg)`;
    sheetEl.style.transform = `translate3d(${(-(x0 + x1) / 2).toFixed(2)}px,${(-(y0 + y1) / 2).toFixed(2)}px,${(-(z0 + z1) / 2).toFixed(2)}px)`;
    const spread = clamp((x1 - x0) * zoom / (S.fitW * 0.84), 0.2, 1.15);
    floor.style.transform = `translate3d(-50%,0,0) scale(${spread.toFixed(3)},1)`;
    floor.style.opacity = (0.35 + 0.35 * S.p).toFixed(3);
    S.panels.forEach((P, i) => {
      P.el.style.transform = M[i].toString();
      const n = M[i].transformPoint(new DOMPoint(0, 0, 1, 0));
      const nm = worldN([n.x, n.y, n.z]);
      const lit = nm[0] * LIGHT[0] + nm[1] * LIGHT[1] + nm[2] * LIGHT[2];
      P.sh[0].style.opacity = shade(lit); P.sh[1].style.opacity = shade(-lit);
    });
    return (f1 >= 0.999) + (f2 >= 0.999);
  }
  const shade = l => (0.06 + 0.5 * Math.pow(1 - clamp(l, 0, 1), 1.4)).toFixed(3);
  function worldN([x, y, z]) {
    const cx = Math.cos(S.rx * deg), sx = Math.sin(S.rx * deg), cy = Math.cos(S.ry * deg), sy = Math.sin(S.ry * deg);
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy; return [x1, y * cx - z1 * sx, y * sx + z1 * cx];
  }
  // Umschlag nur im (fast) gefalteten Zustand zeigen
  function syncEnv() {
    const show = !!(envEls && envOn && S.p >= 0.985 && S.ready);
    if (show === envShown) return;
    envShown = show; el.classList.toggle('env-show', show);
    if (show) updateCheck();
  }

  function render() {
    if (S.dead || !S.panels.length) return;
    if (TYPES[type].cross) { snap(renderCross()); syncEnv(); return; }
    const v = isVert(), B = S.base, box = solve(S.p);
    const zoom = clamp(fitFor(box.eu, box.ez) / B, S.minScale, 1);
    cam.style.transform = `scale3d(${zoom.toFixed(4)},${zoom.toFixed(4)},${zoom.toFixed(4)}) rotateX(${S.rx.toFixed(2)}deg) rotateY(${S.ry.toFixed(2)}deg)`;
    const half = S.H * B / 2;
    sheetEl.style.transform = v
      ? `translate3d(${(-half).toFixed(2)}px,${(-box.cu * B).toFixed(2)}px,${(-box.cz * B).toFixed(2)}px)`
      : `translate3d(${(-box.cu * B).toFixed(2)}px,${(-half).toFixed(2)}px,${(-box.cz * B).toFixed(2)}px)`;
    // Bodenschatten: breit = offen, kompakt & dunkler = gefaltet
    const spread = clamp((v ? S.H : box.eu) * zoom * B / (S.fitW * 0.84), 0.2, 1.15);
    floor.style.transform = `translate3d(-50%,0,0) scale(${spread.toFixed(3)},1)`;
    floor.style.opacity = (0.35 + 0.35 * S.p).toFixed(3);

    // Licht: Normale in Weltkoordinaten (Kamera Rx·Ry), Licht fest von oben links
    const world = worldN;
    const n = S.panels.length;
    S.panels.forEach((P, i) => {
      const u = P.u * B, z = P.z * B, a = P.a / deg;
      P.el.style.transform = v
        ? `translate3d(0,${u.toFixed(2)}px,${z.toFixed(2)}px) rotateX(${(-a).toFixed(3)}deg)`
        : `translate3d(${u.toFixed(2)}px,0,${z.toFixed(2)}px) rotateY(${a.toFixed(3)}deg)`;
      const sa = Math.sin(P.a), ca = Math.cos(P.a);
      const nm = world(v ? [0, sa, ca] : [sa, 0, ca]);
      const lit = nm[0] * LIGHT[0] + nm[1] * LIGHT[1] + nm[2] * LIGHT[2];
      // Vorderseite / Rückseite: Schatten je nach Winkel zum Licht
      P.sh[0].style.opacity = shade(lit); P.sh[1].style.opacity = shade(-lit);
      // Falz-Schatten: Innenseite einer Falte wird mit dem Winkel dunkler, Außenseite nur leicht
      const startH = i > 0 ? (i <= TYPES[type].anchor ? S.panels[i - 1] : P) : null;   // Scharnier am Anfang
      const endH = i < n - 1 ? (i < TYPES[type].anchor ? P : S.panels[i + 1]) : null;   // Scharnier am Ende
      const crease = (H, inner) => {
        if (!H || !H.f) return 0;
        const t = Math.sin(H.f * Math.PI / 2);
        return inner ? 0.6 * Math.pow(t, 1.3) : 0.14 * Math.sin(H.f * Math.PI);
      };
      // Innen = Rückseite, wenn das Kind zur Rückseite klappt (s = +1)
      const innerBack = H => (H?.s || 1) > 0;
      // Vorderseite: a = Anfang, b = Ende · Rückseite (gespiegelt): a = Ende, b = Anfang
      P.cr[0][0].style.opacity = crease(startH, !innerBack(startH)).toFixed(3);
      P.cr[0][1].style.opacity = crease(endH, !innerBack(endH)).toFixed(3);
      P.cr[1][0].style.opacity = crease(endH, innerBack(endH)).toFixed(3);
      P.cr[1][1].style.opacity = crease(startH, innerBack(startH)).toFixed(3);
    });
    // Einrasten: ganz offen, ganz gefaltet oder ein Scharnier ist komplett umgelegt
    snap(S.panels.filter(P => P.h && !P.h.fixed && P.f >= 0.999).length);
    syncEnv();
  }
  function snap(full) {
    const edge = S.p <= 0.001 ? 'open' : S.p >= 0.999 ? 'closed' : '';
    if (S.ready && S.lock && (full > S.lock.full || (edge && edge !== S.lock.edge))) haptic();
    S.lock = { full, edge };
  }

  // ---- Adress-Check: PDF-Text von Seite 1 gegen das Sichtfenster ----
  let textBoxes = null;
  async function loadText() {
    if (textBoxes) return textBoxes;
    try {
      const vp = p1.getViewport({ scale: 1 });
      const tc = await p1.getTextContent();
      textBoxes = tc.items.filter(it => it.str && it.str.trim()).map(it => {
        const [a, b, c, d, e, f] = it.transform;
        const h = it.height || Math.hypot(c, d), w = it.width || 0;
        const [x, y] = vp.convertToViewportPoint(e, f);
        return { x: x * PT, y: (y - h * 0.82) * PT, w: w * PT, h: h * PT, b: y * PT };
      });
    } catch (e) { console.error(e); textBoxes = []; }
    return textBoxes;
  }
  async function updateCheck() {
    const k = type, W = envEls?.win; if (!W) return;
    checkEl.className = 'fold-check'; checkEl.textContent = 'Fenster wird geprüft …';
    const boxes = await loadText();
    if (S.dead || k !== type || !envEls) return;
    const tol = 0.6;   // mm
    const hit = boxes.filter(t => t.x < W.x + W.w && t.x + t.w > W.x && t.y < W.y + W.h && t.y + t.h > W.y);
    const cut = hit.filter(t => t.x < W.x - tol || t.x + t.w > W.x + W.w + tol || t.y < W.y - tol || t.y + t.h > W.y + W.h + tol);
    const lines = new Set(hit.map(t => Math.round(t.b))).size;
    let cls = 'ok', msg;
    if (!boxes.length) { cls = 'info'; msg = 'Kein PDF-Text erkannt (Scan?) – bitte per Sichtprüfung kontrollieren'; }
    else if (!hit.length) { cls = 'warn'; msg = 'Kein Text im Sichtfenster – Adresse sitzt nicht im DIN-5008-Anschriftfeld'; }
    else if (cut.length) { cls = 'warn'; msg = `Text wird am Fensterrand abgeschnitten (${cut.length} Stelle${cut.length > 1 ? 'n' : ''})`; }
    else msg = `Adresse passt: ${lines} Zeile${lines > 1 ? 'n' : ''} vollständig im Fenster`;
    if (!isA4) msg += ' · Achtung: Seite ist nicht DIN A4';
    checkEl.className = 'fold-check ' + cls; checkEl.textContent = msg;
    if (cls === 'warn') haptic();
  }

  // ---- Animation ----
  let raf = 0, tween = null, vel = null;
  const loop = now => {
    raf = 0; if (S.dead) return;
    if (tween) {
      const t = Math.min(1, (now - tween.t0) / tween.ms), e = easeInOut(t);
      for (const k in tween.b) S[k] = tween.a[k] + (tween.b[k] - tween.a[k]) * e;
      if (t >= 1) { const d = tween.done; tween = null; d?.(); }
      syncSlider();
    } else if (vel) {
      const dt = Math.min(48, now - vel.t); vel.t = now;
      S.ry += vel.y * dt; S.rx += vel.x * dt;
      const f = Math.pow(0.94, dt / 16.7); vel.x *= f; vel.y *= f;
      if (Math.abs(vel.x) < 0.003 && Math.abs(vel.y) < 0.003) vel = null;
    }
    render();
    if (tween || vel) raf = requestAnimationFrame(loop);
  };
  const kick = () => { if (!raf && !S.dead) raf = requestAnimationFrame(loop); };
  const tweenTo = (b, ms, done) => {
    vel = null;
    if (still) { Object.assign(S, b); syncSlider(); render(); done?.(); return; }
    const a = {}; for (const k in b) a[k] = S[k];
    tween = { a, b, ms, t0: performance.now(), done }; kick();
  };
  const syncSlider = () => { slider.value = Math.round(S.p * 1000); pct.textContent = Math.round(S.p * 100) + ' %'; };
  const frame = () => { if (!raf) raf = requestAnimationFrame(t => { raf = 0; if (tween || vel) loop(t); else render(); }); };

  // ---- Schließen ----
  let resolve; const result = new Promise(r => { resolve = r; });
  let closing = false;
  const ro = new ResizeObserver(() => layout());
  const finish = () => {
    S.dead = true; ro.disconnect(); cancelAnimationFrame(raf); el.remove(); document.body.classList.remove('xpl-open');
    if (tex.front) URL.revokeObjectURL(tex.front); if (tex.back) URL.revokeObjectURL(tex.back);
    resolve();
  };
  const close = () => {
    if (closing) return; closing = true; haptic();
    removeEventListener('keydown', onKey);
    el.classList.remove('show'); setTimeout(finish, still ? 0 : 280);
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { tween = null; S.p = clamp(S.p + 0.05, 0, 1); syncSlider(); frame(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { tween = null; S.p = clamp(S.p - 0.05, 0, 1); syncSlider(); frame(); }
  };
  addEventListener('keydown', onKey);
  $('[data-x]').onclick = close;

  // ---- Start ----
  S.ry = (TYPES[type].flip ? 180 : 0) - 22;
  build();
  ro.observe(stage);

  // Texturen in hoher Auflösung (lange Kante, Pixeldichte berücksichtigt, iOS-Speicher schonen)
  const dpr = Math.min(3, window.devicePixelRatio || 2);
  const longPx = Math.round(clamp(Math.max(stage.clientWidth, stage.clientHeight) * dpr * 1.25, 1400, 2600));
  try {
    tex.front = await pageTexture(pdf, 1, longPx);
    if (hasBack) { try { tex.back = await pageTexture(pdf, 2, longPx); } catch (e) { console.error(e); } }
  } catch (e) { console.error(e); toast('Seite konnte nicht gerendert werden', true); }
  if (closing) { if (tex.front) URL.revokeObjectURL(tex.front); if (tex.back) URL.revokeObjectURL(tex.back); return result; }
  paintTextures();
  $('.xpl-load').classList.add('done');
  el.classList.add('ready');
  S.ready = true;
  // Auftritt: das Blatt faltet sich einmal zusammen
  if (still) { S.p = 1; syncSlider(); render(); }
  else setTimeout(() => tweenTo({ p: 1 }, 1700), 260);

  // ---- Bedienung ----
  slider.addEventListener('input', () => { tween = null; S.p = slider.value / 1000; pct.textContent = Math.round(S.p * 100) + ' %'; frame(); });
  slider.addEventListener('change', () => {
    // nahe an den Enden einrasten
    if (S.p < 0.03 && S.p > 0) { S.p = 0; syncSlider(); frame(); }
    else if (S.p > 0.97 && S.p < 1) { S.p = 1; syncSlider(); frame(); }
  });
  el.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
    const a = b.dataset.act; haptic();
    if (a === 'open') tweenTo({ p: 0 }, 900 * Math.max(0.35, S.p));
    if (a === 'close') tweenTo({ p: 1 }, 1300 * Math.max(0.35, 1 - S.p));
    if (a === 'turn') {
      if (isVert()) tweenTo({ rx: S.rx + 180 }, 820, () => haptic());
      else tweenTo({ ry: S.ry + 180 }, 820, () => haptic());
    }
  });
  el.querySelectorAll('[data-type]').forEach(b => b.onclick = () => {
    const k = b.dataset.type; if (k === type) return;
    haptic(); type = k; settings.set('foldType', k);
    if (TYPES[k].letter && !isA4) toast('Brief-Falzungen sind für DIN A4 Hochformat ausgelegt');
    el.querySelectorAll('[data-type]').forEach(x => x.classList.toggle('on', x === b));
    b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: still ? 'auto' : 'smooth' });
    tween = null; vel = null;
    S.lock = null; S.p = 0; S.rx = -16; S.ry = (TYPES[k].flip ? 180 : 0) - 22;
    build(); syncSlider();
    if (still) { S.p = 1; syncSlider(); render(); } else setTimeout(() => tweenTo({ p: 1 }, 1600), 120);
  });
  const syncEnvBtn = () => { envBtn.classList.toggle('on', envOn); envBtn.setAttribute('aria-pressed', String(envOn)); };
  syncEnvBtn();
  envBtn.onclick = () => {
    haptic(); envOn = !envOn; settings.set('foldEnv', envOn); syncEnvBtn();
    // Umschlag-Check braucht den gefalteten Zustand
    if (envOn && S.p < 0.985) tweenTo({ p: 1 }, 1100 * Math.max(0.35, 1 - S.p));
    envShown = null; syncEnv();
  };
  orientRow.querySelectorAll('button').forEach(b => b.onclick = () => {
    const nv = b.dataset.v === '1'; if (nv === vert) return;
    haptic(); vert = nv; settings.set('foldVert', nv);
    tween = null; vel = null; S.lock = null; S.rx = -16; S.ry = -22;
    build(); syncSlider();
  });

  // Wischen: drehen (Y) & kippen (X), mit Trägheit – frei um 360°
  let drag = null, lastTap = 0;
  stage.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    tween = null; vel = null;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), vx: 0, vy: 0, moved: 0 };
    try { stage.setPointerCapture(e.pointerId); } catch {}
    el.classList.add('touched');
  });
  stage.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const now = performance.now(), dt = Math.max(1, now - drag.t);
    const dy = (e.clientX - drag.x) * 0.45, dx = -(e.clientY - drag.y) * 0.4;
    S.ry += dy; S.rx += dx; drag.moved += Math.abs(dx) + Math.abs(dy);
    drag.vy = drag.vy * 0.6 + (dy / dt) * 0.4; drag.vx = drag.vx * 0.6 + (dx / dt) * 0.4;
    drag.x = e.clientX; drag.y = e.clientY; drag.t = now;
    frame();
  });
  const up = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (d.moved < 4) {   // Doppeltippen → Ansicht zurücksetzen
      const now = performance.now();
      if (now - lastTap < 320) { lastTap = 0; resetView(); return; }
      lastTap = now; return;
    }
    if (still || performance.now() - d.t > 90) return;
    vel = { x: d.vx, y: d.vy, t: performance.now() }; kick();
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  function resetView() {
    haptic();
    const base = (TYPES[type].flip ? 180 : 0) - 22;
    // auf die nächstgelegene Umdrehung zurück, damit es nicht wild herumwirbelt
    const ry = base + Math.round((S.ry - base) / 360) * 360, rx = -16 + Math.round((S.rx + 16) / 360) * 360;
    tweenTo({ rx, ry }, 650);
  }

  return result;
}

function typeIcon(k) {
  // kleine Falz-Schemata (Draufsicht auf die Kante)
  const P = {
    half: '<path d="M4 18 12 6l8 12"/>',
    roll: '<path d="M4 8h15l-13 4h14"/>',
    zigzag: '<path d="M3 16 9 8l6 8 6-8"/>',
    gate: '<path d="M8 8 4 16h16l-4-8"/>',
    dlRoll: '<rect x="3" y="6" width="18" height="12" rx="1.5"/><path d="M3 10h18M3 14h18"/>',
    dlZ: '<rect x="3" y="6" width="18" height="12" rx="1.5"/><path d="M3 10h18M3 14h18M6 8h6"/>',
    c5: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M3 12h18M6 8h6"/>',
    c6: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 12h16M12 4v16"/>',
  }[k];
  return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P}</svg>`;
}

// Einstieg aus „Werkzeuge“: Dokument laden (inkl. Änderungen), anzeigen, aufräumen
export async function foldTool(d, ctx) {
  const { busy } = await import('./ui.js');
  const { loadPdf, closePdf } = await import('./pdfcore.js');
  let pdf = null;
  try {
    busy(true, 'PDF wird geladen …');
    pdf = await loadPdf(await ctx.docBytes(d));
    busy(false);
    await foldView({ pdf, name: d.name.replace(/\.pdf$/i, '') });
  } catch (e) { console.error(e); busy(false); toast('Falt-Simulator konnte nicht geöffnet werden', true); }
  finally { if (pdf) setTimeout(() => closePdf(pdf), 400); }
}
