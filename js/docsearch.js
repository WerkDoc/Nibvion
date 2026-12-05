// ================= Suche im Dokument (fehlertolerant) =================
// Leiste oben im Editor. Exakte Treffer leuchten korall, ähnliche (Tippfehler, unsaubere Scans,
// OCR-Verwechslungen wie 0/O, 1/l, rn/m) bekommen einen gestrichelten korallfarbenen Rahmen.
// „Weiter/Zurück“ fährt weich zur Fundstelle (api.flyTo). Seiten ohne Text (Scans) werden gezählt.
import { icon } from './icons.js';
import { haptic } from './ui.js';
import { fuzzyFind } from './fuzzy.js';

let cur = null;
const store = { get: () => { try { return localStorage.getItem('nibvion.fzOn') !== '0'; } catch { return true; } }, set: v => { try { localStorage.setItem('nibvion.fzOn', v ? '1' : '0'); } catch {} } };

export const docSearchOpen = () => !!cur;
export function toggleDocSearch(api) { if (cur) cur.close(); else openDocSearch(api); }

export function openDocSearch(api) {
  if (cur) { cur.focus(); return; }
  if (!api.open()) return;
  const host = api.host();
  const bar = document.createElement('div');
  bar.className = 'fz-bar';
  bar.innerHTML = `
    <div class="fz-row">
      <div class="fz-in">${icon('search')}<input type="search" data-q placeholder="Im Dokument suchen" autocomplete="off" autocorrect="off" autocapitalize="off" enterkeyhint="search"></div>
      <button class="fz-b fz-mode" data-fz aria-label="Ähnliche Treffer" title="Ähnliche Treffer (Tippfehler, Scan-Fehler)">≈</button>
      <button class="fz-b" data-prev aria-label="Voriger Treffer">${icon('chevronUp')}</button>
      <button class="fz-b" data-next aria-label="Nächster Treffer">${icon('chevronDown')}</button>
      <button class="fz-b" data-x aria-label="Schließen">${icon('x')}</button>
    </div>
    <div class="fz-info" data-info></div>
    <div class="fz-act" data-act><button class="fz-pill" data-pdf>${icon('split')}<span data-pl></span></button></div>`;
  host.appendChild(bar);
  requestAnimationFrame(() => bar.classList.add('show'));
  const inp = bar.querySelector('[data-q]'), info = bar.querySelector('[data-info]'), fzBtn = bar.querySelector('[data-fz]');
  const act = bar.querySelector('[data-act]'), pill = bar.querySelector('[data-pdf]'), pillTxt = bar.querySelector('[data-pl]');
  let fuzzy = store.get(), gen = 0, hits = [], idx = -1, active = null, noText = 0, scanned = 0, t = 0;
  const data = [];                       // je Seite: { str, ranges:[{s,e,item}] }
  const layers = new Map();

  fzBtn.classList.toggle('on', fuzzy);

  const clearLayers = () => { layers.forEach(l => l.remove()); layers.clear(); };
  const layerFor = i => {
    let l = layers.get(i);
    if (l && l.isConnected) return l;
    const pe = api.pageEl(i); if (!pe) return null;
    l = document.createElement('div'); l.className = 'fz-layer'; pe.appendChild(l); layers.set(i, l); return l;
  };

  async function pageData(i) {
    if (data[i]) return data[i];
    const items = await api.searchItems(i);
    let str = '';
    const ranges = [];
    for (const it of items) {
      if (!it.str) continue;
      if (str) str += ' ';
      ranges.push({ s: str.length, e: str.length + it.str.length, it });
      str += it.str;
    }
    return (data[i] = { str, ranges, text: items.length > 0 });
  }

  // Treffer → Rechtecke (Seitenkoordinaten, ein Rechteck je betroffener Textzeile)
  function rectsOf(pd, h) {
    const out = [];
    for (const r of pd.ranges) {
      if (r.e <= h.start || r.s >= h.end) continue;
      const len = r.e - r.s, a = Math.max(h.start, r.s) - r.s, b = Math.min(h.end, r.e) - r.s;
      const it = r.it;
      out.push({ x: it.x + it.w * (a / len), y: it.top, w: Math.max(2, it.w * ((b - a) / len)), h: it.h });
    }
    return out;
  }

  function paint(page) {
    const l = layerFor(page); if (!l) return;
    const inf = api.info(page); if (!inf) return;
    l.textContent = '';
    hits.forEach(h => {
      if (h.page !== page) return;
      h.rects.forEach(r => {
        const d = document.createElement('i');
        d.className = 'fz-hit' + (h.exact ? '' : ' apx') + (h === active ? ' on' : '');
                d.style.cssText = `left:${(r.x / inf.w * 100).toFixed(3)}%;top:${(r.y / inf.h * 100).toFixed(3)}%;width:${(r.w / inf.w * 100).toFixed(3)}%;height:${(r.h / inf.h * 100).toFixed(3)}%`;
        l.appendChild(d);
      });
    });
  }

  function label() {
    const q = inp.value.trim();
    if (!q) { info.textContent = ''; info.classList.remove('show'); act.classList.remove('show'); return; }
    const n = hits.length, ex = hits.filter(h => h.exact).length;
    let s = scanned < api.count() ? `Suche … ${Math.round(scanned / api.count() * 100)} %` : '';
    if (n) {
      const h = active;
      s = `${idx + 1} von ${n}` + (h ? ` · Seite ${h.page + 1}` : '') + (n - ex ? ` · ${ex} exakt, ${n - ex} ähnlich` : '') + (scanned < api.count() ? ' · Suche läuft …' : '');
      if (h && !h.exact) s += ` · gefunden: „${h.text}“`;
    } else if (!s) s = 'Nichts gefunden' + (fuzzy ? '' : ' – „≈“ einschalten für ähnliche Treffer');
    const done = scanned >= api.count(), np = n && done ? new Set(hits.map(h => h.page)).size : 0;
    if (np) s += ` · ${n} Treffer auf ${np} Seite${np > 1 ? 'n' : ''}`;
    if (noText && done) s += ` · ${noText} Seite${noText > 1 ? 'n' : ''} ohne Text (Scan) – zuerst per OCR lesbar machen`;
    info.textContent = s; info.classList.add('show');
    // „9 Treffer-Seiten als PDF“ – sobald die Suche durch ist
    if (np) pillTxt.textContent = `${np} Treffer-Seite${np > 1 ? 'n' : ''} als PDF`;
    act.classList.toggle('show', !!np);
  }

  function activate(k, fly = true) {
    if (k < 0 || k >= hits.length) return;
    const prev = active;
    idx = k; active = hits[k];
    if (prev && prev !== active) paint(prev.page);
    paint(active.page);
    if (fly) { haptic(); api.flyTo(hits[k].page, hits[k].rects[0]); }
    label();
  }

  async function run() {
    const my = ++gen, q = inp.value.trim();
    hits = []; idx = -1; active = null; noText = 0; scanned = 0; clearLayers();
    if (!q) { label(); return; }
    const n = api.count(), start = api.current();
    label();
    // ab der aktuellen Seite zuerst suchen, damit der erste Treffer schnell da ist
    const order = Array.from({ length: n }, (_, k) => (start + k) % n);
    let jumped = false;
    for (const i of order) {
      if (my !== gen || !cur) return;
      let pd;
      try { pd = await pageData(i); } catch { pd = { str: '', ranges: [], text: false }; }
      if (my !== gen || !cur) return;
      scanned++;
      if (!pd.text) noText++;
      else {
        for (const h of fuzzyFind(pd.str, q, { fuzzy })) {
          const rects = rectsOf(pd, h);
          if (rects.length) hits.push({ page: i, start: h.start, rects, exact: h.exact, dist: h.dist, text: pd.str.slice(h.start, h.end) });
        }
        hits.sort((a, b) => a.page - b.page || a.start - b.start);
        if (active) idx = hits.indexOf(active);
        paint(i);
      }
      if (!jumped && hits.length) {
        jumped = true;
        // erster Treffer ab der aktuellen Seite (Reihenfolge ist ab „start“ rotiert)
        const first = hits.findIndex(h => h.page >= start);
        activate(first >= 0 ? first : 0);
      } else if (scanned % 4 === 0 || scanned === n) label();
      if (scanned % 6 === 0) await new Promise(r => setTimeout(r, 0));
    }
    // nach dem Durchlauf: Index auf den aktuellen Treffer nachziehen (Sortierung kann ihn verschoben haben)
    label();
  }

  const step = d => {
    if (!hits.length) return;
    activate((idx + d + hits.length) % hits.length);
  };

  inp.oninput = () => { clearTimeout(t); t = setTimeout(run, 180); label(); };
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(t); if (gen && hits.length && inp.value.trim()) step(e.shiftKey ? -1 : 1); else run(); } if (e.key === 'Escape') close(); };
  bar.querySelector('[data-next]').onclick = () => step(1);
  bar.querySelector('[data-prev]').onclick = () => step(-1);
  bar.querySelector('[data-x]').onclick = () => close();
  pill.onclick = () => {
    if (!hits.length || scanned < api.count()) return;
    haptic(); inp.blur();
    import('./hitpages.js').then(m => m.fromViewer(api, inp.value.trim(), hits.slice())).catch(e => { console.error(e); });
  };
  fzBtn.onclick = () => { fuzzy = !fuzzy; store.set(fuzzy); fzBtn.classList.toggle('on', fuzzy); haptic(); run(); };

  function close() {
    gen++; cur = null; clearTimeout(t);
    clearLayers();
    bar.classList.remove('show');
    setTimeout(() => bar.remove(), 260);
  }
  cur = { close, focus: () => inp.focus() };
  setTimeout(() => inp.focus(), 80);
}

// Beim Schließen des Dokuments aufräumen
export function closeDocSearch() { cur?.close(); }
