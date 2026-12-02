// ================= Suche: Dateinamen + Text in den PDFs =================
import { db } from './db.js';
import { icon } from './icons.js';
import { sheet, esc, fmtDate } from './ui.js';
import { loadPdf, closePdf } from './pdfcore.js';
import { fuzzyFind } from './fuzzy.js';

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');

// Text aller Seiten (für die Volltextsuche)
export async function extractText(pdf) {
  const pages = [];
  const n = Math.min(pdf.numPages, 300);
  for (let i = 1; i <= n; i++) {
    try {
      const tc = await (await pdf.getPage(i)).getTextContent();
      let t = '';
      for (const it of tc.items) { if (it.str) t += it.str; t += it.hasEOL ? '\n' : ' '; }
      pages.push(t.replace(/[ \t]+/g, ' ').slice(0, 30000));
    } catch { pages.push(''); }
  }
  return pages;
}

export async function ensureIndex(d) {
  if (d.textIdx && d.textIdx.size === d.size) return;
  let pages = [];
  try {
    const f = await db.get('files', d.id);
    if (f) { const pdf = await loadPdf(f.data); pages = await extractText(pdf); closePdf(pdf); }
  } catch {}
  const fresh = await db.get('docs', d.id); if (!fresh) return;
  fresh.textIdx = { size: fresh.size, pages };
  await db.put('docs', fresh);
  d.textIdx = fresh.textIdx;
}

function snippet(text, q) {
  const n = norm(text), i = n.indexOf(q);
  if (i < 0) return '';
  const a = Math.max(0, i - 40), b = Math.min(text.length, i + q.length + 60);
  const pre = (a ? '…' : '') + text.slice(a, i), hit = text.slice(i, i + q.length), post = text.slice(i + q.length, b) + (b < text.length ? '…' : '');
  return `${esc(pre)}<mark>${esc(hit)}</mark>${esc(post)}`.replace(/\n/g, ' ');
}

// Ausschnitt um eine Fundstelle; ähnliche Treffer gestrichelt (mark.fz)
function snipAt(text, h) {
  const a = Math.max(0, h.start - 40), b = Math.min(text.length, h.end + 60);
  return `${a ? '…' : ''}${esc(text.slice(a, h.start))}<mark${h.exact ? '' : ' class="fz"'}>${esc(text.slice(h.start, h.end))}</mark>${esc(text.slice(h.end, b))}${b < text.length ? '…' : ''}`.replace(/\n/g, ' ');
}

export function searchSheet(openDoc) {
  let docs = [], q = '', indexing = 0;
  sheet({
    title: 'Suchen',
    html: `
      <div class="search-box">${icon('search')}<input class="search-in" data-q type="search" placeholder="Name oder Text in PDFs" autocomplete="off" enterkeyhint="search"><button class="search-clr" data-clr>${icon('x')}</button></div>
      <div class="search-info" data-info></div>
      <div class="search-res" data-res></div>`,
    async onMount(el, api) {
      const inp = el.querySelector('[data-q]'), res = el.querySelector('[data-res]'), info = el.querySelector('[data-info]');
      setTimeout(() => inp.focus(), 350);
      let gen = 0;
      const scanPages = (d, raw, fuzzy) => {
        let page = -1, hit = null, count = 0;
        (d.textIdx?.pages || []).forEach((t, i) => {
          const hs = fuzzyFind(t, raw, { fuzzy }); if (!hs.length) return;
          count += hs.length; if (page < 0) { page = i; hit = { ...hs[0], t }; }
        });
        return { page, hit, count };
      };
      const run = () => {
        const raw = q.trim(), my = ++gen;
        el.querySelector('[data-clr]').style.visibility = q ? 'visible' : 'hidden';
        if (!raw) {
          res.innerHTML = docs.length ? '' : `<div class="empty" style="border:0">${icon('file')}<b>Noch keine PDFs</b></div>`;
          info.textContent = indexing ? `Inhalte werden vorbereitet … (${indexing} übrig)` : docs.length ? `${docs.length} PDF(s) durchsuchbar` : '';
          return;
        }
        const hits = [], pending = [];
        for (const d of docs) {
          const ne = fuzzyFind(d.name, raw, { fuzzy: false })[0], nn = ne || fuzzyFind(d.name, raw)[0];
          const r = scanPages(d, raw, false);
          if (r.page < 0 && raw.length >= 3) pending.push(d);
          if (nn || r.page >= 0) hits.push({ d, nameHit: nn, ...r, exact: !!ne || r.page >= 0 });
        }
        const draw = () => {
          hits.sort((a, b) => (b.exact - a.exact) || (!!b.nameHit - !!a.nameHit) || (b.count - a.count));
          const apx = hits.filter(h => !h.exact).length;
          info.textContent = `${hits.length} Treffer` + (apx ? ` · ${apx} ähnlich` : '') + (indexing ? ` · Inhalte werden noch vorbereitet (${indexing})` : '');
          res.innerHTML = hits.length ? hits.slice(0, 60).map((h, k) => `
            <button class="row search-hit" data-k="${k}" style="animation-delay:${Math.min(k, 10) * 25}ms">
              <span class="doc-thumb" style="width:38px;height:50px;background-image:url('${h.d.thumb || ''}')"></span>
              <span class="row-main">
                <span class="row-title" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${h.nameHit ? snipAt(h.d.name, h.nameHit) : esc(h.d.name)}</span>
                ${h.hit ? `<span class="search-snip">${snipAt(h.hit.t, h.hit)}</span>` : ''}
                <span class="row-sub">${h.page >= 0 ? `Seite ${h.page + 1}${h.count > 1 ? ` · ${h.count}× gefunden` : ''} · ` : ''}${h.exact ? '' : 'ähnlich · '}${fmtDate(h.d.updated)}</span>
              </span>
            </button>`).join('') : `<div class="empty" style="border:0">${icon('search')}<b>Nichts gefunden</b>Versuche einen anderen Begriff.</div>`;
          res.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { const h = hits[+b.dataset.k]; api.close(); openDoc(h.d.id, 'view', Math.max(0, h.page)); });
        };
        draw();
        // Ähnliche Treffer im Text (Tippfehler, Scan-Fehler) nur für PDFs ohne exakten Treffer – in Scheiben, damit die Tastatur flüssig bleibt
        if (!pending.length) return;
        (async () => {
          let t0 = performance.now(), dirty = false;
          for (const d of pending) {
            if (my !== gen || api.closed) return;
            const r = scanPages(d, raw, true);
            if (r.page >= 0) {
              const ex = hits.find(h => h.d === d);
              if (ex) Object.assign(ex, r, { exact: false }); else hits.push({ d, nameHit: null, ...r, exact: false });
              dirty = true;
            }
            if (performance.now() - t0 > 14) { await new Promise(r2 => setTimeout(r2, 0)); t0 = performance.now(); if (dirty && my === gen) { dirty = false; draw(); } }
          }
          if (dirty && my === gen) draw();
        })();
      };
      let t;
      inp.oninput = () => { q = inp.value; clearTimeout(t); t = setTimeout(run, 120); };
      inp.onkeydown = e => { if (e.key === 'Enter') inp.blur(); };
      el.querySelector('[data-clr]').onclick = () => { inp.value = q = ''; run(); inp.focus(); };
      const { isHidden } = await import('./lock.js');
      docs = (await db.all('docs')).filter(d => !d.deletedAt && !isHidden(d)).sort((a, b) => (b.updated || 0) - (a.updated || 0));
      const todo = docs.filter(d => !(d.textIdx && d.textIdx.size === d.size));
      indexing = todo.length; run();
      for (const d of todo) { if (api.closed) break; await ensureIndex(d); indexing--; run(); }
    },
  });
}
