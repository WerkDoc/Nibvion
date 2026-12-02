// ================= Handschrift- & Firmenstempel-Extraktor (Papier → transparenter Stempel) =================
// Foto von Unterschrift oder Stempelabdruck (Kamera oder Mediathek) → weißer Papierhintergrund wird
// lokal komplett transparent (Alpha-Kanal), nichts verlässt das Gerät.
//
// Verfahren (reine Pixel-Mathematik, ohne Bibliothek):
//  1. „Dunkelheit“ v = 0,4·Luminanz + 0,6·Minimum(R,G,B) – farbige Stempeltinte (rot/blau) zählt so voll mit.
//  2. Papier-Helligkeit je Stelle = grobes Raster aus Zellen-Maxima (Tinte fällt heraus), 3×3 aufgeweitet
//     und weich geglättet → Schatten & Licht-Verläufe werden herausgerechnet: norm = v / Papier · 255.
//  3. Alpha = weiche Schwelle um „Schwellenwert“ (±Weichheit = Anti-Aliasing der Kanten).
//  4. Tinte: Originalfarbe (auf Papierweiß normiert) oder Tiefschwarz / Königsblau / Stempelrot.
//
// extractInk({ title, place }) → Promise<{ src, w, h, place } | null>

import { icon } from './icons.js';
import { sheet, toast, pickFiles, haptic, loadImage, reducedMotion } from './ui.js';
import { normalizeImage } from './pdfcore.js';

const MAXPX = 1600;
const SOFT = 22;
export const INK_MODES = [
  { k: 'orig', label: 'Original', c: null },
  { k: 'black', label: 'Tiefschwarz', c: [11, 12, 16] },
  { k: 'blue', label: 'Königsblau', c: [29, 63, 174] },
  { k: 'red', label: 'Stempelrot', c: [198, 40, 40] },
];

// Vorbereitung: normierte Dunkelheit (0 = Tinte … 255 = Papier) + auf Papierweiß normierte Farbe
export function prepInk(src) {
  const w = src.width, h = src.height, n = w * h;
  const px = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const v = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = px[j], g = px[j + 1], b = px[j + 2];
    v[i] = 0.4 * (0.299 * r + 0.587 * g + 0.114 * b) + 0.6 * Math.min(r, g, b);
  }
  // Papier-Raster
  const cell = Math.max(6, Math.round(Math.max(w, h) / 36));
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  let grid = new Float32Array(gw * gh);
  for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
    let m = 0;
    const x1 = Math.min(w, (cx + 1) * cell), y1 = Math.min(h, (cy + 1) * cell);
    for (let y = cy * cell; y < y1; y += 2) for (let x = cx * cell; x < x1; x += 2) { const t = v[y * w + x]; if (t > m) m = t; }
    grid[cy * gw + cx] = m;
  }
  const dil = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let m = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) m = Math.max(m, grid[yy * gw + xx]); }
    dil[y * gw + x] = m;
  }
  grid = dil;
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      let s = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) { s += grid[yy * gw + xx]; c++; } }
      o[y * gw + x] = s / c;
    }
    grid = o;
  }
  const norm = new Uint8Array(n), rgb = new Uint8ClampedArray(n * 3);
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(gh - 1, y / cell - 0.5)), y0 = Math.floor(fy), y1 = Math.min(gh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, Math.min(gw - 1, x / cell - 0.5)), x0 = Math.floor(fx), x1 = Math.min(gw - 1, x0 + 1), tx = fx - x0;
      const bg = Math.max(60, (grid[y0 * gw + x0] * (1 - tx) + grid[y0 * gw + x1] * tx) * (1 - ty) + (grid[y1 * gw + x0] * (1 - tx) + grid[y1 * gw + x1] * tx) * ty);
      const i = y * w + x, f = 255 / bg;
      norm[i] = Math.min(255, v[i] * f);
      rgb[i * 3] = px[i * 4] * f; rgb[i * 3 + 1] = px[i * 4 + 1] * f; rgb[i * 3 + 2] = px[i * 4 + 2] * f;
    }
  }
  // Otsu-Schwelle als Startwert
  const hist = new Uint32Array(256); for (let i = 0; i < n; i++) hist[norm[i]]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sb = 0, wb = 0, best = 0, bt = 128;
  for (let t = 0; t < 256; t++) { wb += hist[t]; if (!wb) continue; const wf = n - wb; if (!wf) break; sb += t * hist[t]; const mb = sb / wb, mf = (sum - sb) / wf, bc = wb * wf * (mb - mf) * (mb - mf); if (bc > best) { best = bc; bt = t; } }
  return { w, h, norm, rgb, otsu: bt };
}

// Schwellenwert-Regler 0…100 → Grenzwert der normierten Dunkelheit
export const cutoff = t => 70 + t * 1.5;
export const sliderFor = cut => Math.round(Math.max(0, Math.min(100, (cut - 70) / 1.5)));

// Alpha + Farbe in ImageData schreiben
export function paintInk(P, t, mode, out) {
  const { w, h, norm, rgb } = P, c = cutoff(t), lo = c - SOFT, span = 2 * SOFT;
  const col = (INK_MODES.find(m => m.k === mode) || INK_MODES[0]).c;
  const d = out.data;
  for (let i = 0, j = 0, k = 0; i < w * h; i++, j += 4, k += 3) {
    let a = (c + SOFT - norm[i]) / span;
    a = a <= 0 ? 0 : a >= 1 ? 1 : a * a * (3 - 2 * a);
    if (a === 0) { d[j] = d[j + 1] = d[j + 2] = d[j + 3] = 0; continue; }
    if (col) { d[j] = col[0]; d[j + 1] = col[1]; d[j + 2] = col[2]; }
    else { d[j] = rgb[k] * 0.82; d[j + 1] = rgb[k + 1] * 0.82; d[j + 2] = rgb[k + 2] * 0.82; }
    d[j + 3] = a * 255;
  }
}

export function extractInk({ title = 'Vom Papier abfotografieren', place = false } = {}) {
  return new Promise(resolve => {
    let started = false;
    sheet({
      title,
      html: `<p style="color:var(--text3);font-size:13px;margin:2px 2px 14px">Unterschrift oder Stempelabdruck auf weißem Papier fotografieren – der Hintergrund wird automatisch transparent. Alles passiert auf diesem Gerät.</p>
        <div class="asset-grid">
          <button class="asset add" data-src="cam">${icon('camera')}Kamera</button>
          <button class="asset add" data-src="lib">${icon('image')}Foto aus Mediathek</button>
        </div>
        <p style="color:var(--text3);font-size:12.5px;margin:14px 2px 0">Tipp: Gutes Licht, Papier flach, Kamera gerade darüber.</p>`,
      onMount(el, api) {
        el.querySelectorAll('[data-src]').forEach(b => b.onclick = async () => {
          const [f] = await pickFiles(b.dataset.src === 'cam' ? 'file-cam' : 'file-img'); if (!f) return;
          started = true; api.close();
          try { resolve(await editInk(f, place)); } catch (e) { console.error(e); toast('Bild konnte nicht verarbeitet werden', true); resolve(null); }
        });
      },
      onClose() { if (!started) resolve(null); },
    });
  });
}

async function editInk(file, place) {
  const im = await normalizeImage(file, MAXPX);
  const img = await loadImage(im.url);
  let work = document.createElement('canvas'); work.width = im.w; work.height = im.h;
  work.getContext('2d').drawImage(img, 0, 0);
  let P = prepInk(work);
  const S = { t: sliderFor(Math.max(90, Math.min(215, P.otsu + 12))), mode: 'orig', crop: { x: 0.04, y: 0.04, w: 0.92, h: 0.92 } };

  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'ix'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Vom Papier abfotografieren');
    el.innerHTML = `
      <div class="ix-head">
        <button class="sheet-close" data-x aria-label="Abbrechen">${icon('x')}</button>
        <div class="sheet-title">Freistellen</div>
        <button class="link-btn" data-rot>${icon('rotate')} Drehen</button>
      </div>
      <div class="ix-stage" data-stage>
        <div class="ix-fit" data-fit>
          <img class="ix-orig" data-orig alt="">
          <div class="ix-res" data-res><canvas data-cv></canvas></div>
          <div class="ix-beam" data-beam></div>
          <div class="ix-crop" data-crop>${['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(h => `<i data-h="${h}"></i>`).join('')}</div>
        </div>
      </div>
      <div class="ix-ctl">
        <div class="ix-row"><span>Schwellenwert</span><b data-tv></b></div>
        <input type="range" class="range" min="0" max="100" step="1" data-t aria-label="Schwellenwert">
        <div class="ix-hint">Mehr Tinte erkennen ↔ Schatten & Papierstruktur ausblenden</div>
        <div class="ix-row" style="margin-top:12px"><span>Farbe der Tinte</span></div>
        <div class="ix-cols" data-cols>${INK_MODES.map(m => `<button data-m="${m.k}" class="${m.k === S.mode ? 'on' : ''}"><i style="${m.c ? `background:rgb(${m.c})` : 'background:conic-gradient(#c62828,#1d3fae,#111318,#c62828)'}"></i>${m.label}</button>`).join('')}</div>
        <div class="btn-row">
          <button class="btn ${place ? '' : 'primary'}" data-save>${icon('check')} Speichern</button>
          ${place ? `<button class="btn primary" data-place>${icon('stamp')} Speichern &amp; platzieren</button>` : ''}
        </div>
      </div>`;
    document.body.appendChild(el);
    const $ = s => el.querySelector(s);
    const cv = $('[data-cv]'), fit = $('[data-fit]'), res = $('[data-res]'), crop = $('[data-crop]'), beam = $('[data-beam]'), orig = $('[data-orig]');
    let imgData = null, raf = 0, alive = true;

    const setup = () => {
      cv.width = P.w; cv.height = P.h; imgData = cv.getContext('2d').createImageData(P.w, P.h);
      orig.src = work.toDataURL('image/jpeg', 0.85);
      // Anzeigegröße: ganzes Bild in die Bühne einpassen
      const st = $('[data-stage]').getBoundingClientRect(), k = Math.min((st.width - 24) / P.w, (st.height - 24) / P.h);
      fit.style.width = Math.floor(P.w * k) + 'px'; fit.style.height = Math.floor(P.h * k) + 'px';
      $('[data-t]').value = S.t; $('[data-tv]').textContent = S.t + ' %';
      draw(); placeCrop();
    };
    const draw = () => { paintInk(P, S.t, S.mode, imgData); cv.getContext('2d').putImageData(imgData, 0, 0); };
    const later = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; if (alive) draw(); }); };
    const placeCrop = () => { const c = S.crop; crop.style.cssText = `left:${c.x * 100}%;top:${c.y * 100}%;width:${c.w * 100}%;height:${c.h * 100}%`; };

    // Scanner-Welle: Balken fährt von oben nach unten, dahinter erscheint das freigestellte Ergebnis
    const sweep = () => {
      if (reducedMotion()) { orig.style.opacity = 0; beam.style.display = 'none'; res.style.clipPath = 'none'; return; }
      beam.style.display = ''; orig.style.opacity = 1; res.style.clipPath = 'inset(0 0 100% 0)'; crop.style.opacity = 0;
      const t0 = performance.now(), D = 1100;
      const step = now => {
        if (!alive) return;
        const p = Math.min(1, (now - t0) / D), e = p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        res.style.clipPath = `inset(0 0 ${(1 - e) * 100}% 0)`; beam.style.top = e * 100 + '%'; beam.style.opacity = p < 1 ? 1 : 0;
        if (p < 1) requestAnimationFrame(step);
        else { res.style.clipPath = 'none'; orig.style.opacity = 0; beam.style.display = 'none'; crop.style.opacity = 1; haptic(); }
      };
      requestAnimationFrame(step);
    };

    $('[data-t]').oninput = e => { S.t = +e.target.value; $('[data-tv]').textContent = S.t + ' %'; later(); };
    el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { S.mode = b.dataset.m; el.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('on', x === b)); haptic(); later(); });
    $('[data-rot]').onclick = () => {
      const r = document.createElement('canvas'); r.width = work.height; r.height = work.width;
      const g = r.getContext('2d'); g.translate(r.width, 0); g.rotate(Math.PI / 2); g.drawImage(work, 0, 0);
      work = r; P = prepInk(work); S.crop = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 }; haptic(); setup();
    };

    // Zuschneide-Rahmen: Ecken/Kanten ziehen, Fläche = verschieben
    let drag = null;
    crop.addEventListener('pointerdown', e => {
      const hnd = e.target.dataset.h || 'move'; const r = fit.getBoundingClientRect();
      crop.setPointerCapture(e.pointerId); drag = { hnd, r, x: e.clientX, y: e.clientY, c: { ...S.crop } }; e.preventDefault();
    });
    crop.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = (e.clientX - drag.x) / drag.r.width, dy = (e.clientY - drag.y) / drag.r.height, o = drag.c, M = 0.06;
      let { x, y, w, h } = o; const hd = drag.hnd;
      if (hd === 'move') { x = Math.max(0, Math.min(1 - w, o.x + dx)); y = Math.max(0, Math.min(1 - h, o.y + dy)); }
      else {
        if (hd.includes('w')) { x = Math.max(0, Math.min(o.x + o.w - M, o.x + dx)); w = o.x + o.w - x; }
        if (hd.includes('e')) w = Math.max(M, Math.min(1 - o.x, o.w + dx));
        if (hd.includes('n')) { y = Math.max(0, Math.min(o.y + o.h - M, o.y + dy)); h = o.y + o.h - y; }
        if (hd.includes('s')) h = Math.max(M, Math.min(1 - o.y, o.h + dy));
      }
      S.crop = { x, y, w, h }; placeCrop();
    });
    const endDrag = () => { drag = null; };
    crop.addEventListener('pointerup', endDrag); crop.addEventListener('pointercancel', endDrag);

    // Ergebnis: Ausschnitt → auf Tinte zuschneiden → PNG
    const finish = async (andPlace) => {
      draw();
      const c = S.crop, x0 = Math.round(c.x * P.w), y0 = Math.round(c.y * P.h), cw = Math.max(1, Math.round(c.w * P.w)), ch = Math.max(1, Math.round(c.h * P.h));
      const d = cv.getContext('2d').getImageData(x0, y0, cw, ch), a = d.data;
      let ax = cw, ay = ch, bx = -1, by = -1;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (a[(y * cw + x) * 4 + 3] > 24) { if (x < ax) ax = x; if (x > bx) bx = x; if (y < ay) ay = y; if (y > by) by = y; }
      if (bx < 0 || (bx - ax) < 3 || (by - ay) < 3) return toast('Keine Tinte erkannt – Schwellenwert erhöhen oder Rahmen anpassen', true);
      const pad = 6; ax = Math.max(0, ax - pad); ay = Math.max(0, ay - pad); bx = Math.min(cw - 1, bx + pad); by = Math.min(ch - 1, by + pad);
      const tw = bx - ax + 1, th = by - ay + 1;
      const tmp = document.createElement('canvas'); tmp.width = cw; tmp.height = ch; tmp.getContext('2d').putImageData(d, 0, 0);
      const out = document.createElement('canvas'); out.width = tw; out.height = th; out.getContext('2d').drawImage(tmp, ax, ay, tw, th, 0, 0, tw, th);
      close({ src: out.toDataURL('image/png'), w: tw, h: th, place: andPlace });
    };
    $('[data-save]').onclick = () => finish(false);
    $('[data-place]')?.addEventListener('click', () => finish(true));
    const onResize = () => setup();
    const close = v => { alive = false; cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); el.classList.remove('in'); setTimeout(() => el.remove(), 220); resolve(v); };
    $('[data-x]').onclick = () => close(null);
    window.addEventListener('resize', onResize);
    requestAnimationFrame(() => { el.classList.add('in'); setup(); sweep(); });
  });
}

