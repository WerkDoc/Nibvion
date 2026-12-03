// ================= Beleg-Dubletten-Finder =================
// Prüft gespeicherte PDFs/Belege auf Doppelte – komplett lokal:
//   · Identische Datei (SHA-256, wird wie beim Import-Check in den Metadaten zwischengespeichert)
//   · Gleicher Inhalt (Text-Fingerabdruck der ersten Seite)
//   · Gleiche Rechnungsnummer, gleicher Betrag & Datum (aus dem Text; Muster wie im Rechnungs-Radar)
//   · Gleicher Name & gleiche Dateigröße („Beleg (1).pdf“)
// Treffer erscheinen als Paare nebeneinander – die jüngere Datei gilt als Kopie und wandert mit einem Tipp
// in den Papierkorb (30 Tage wiederherstellbar). Es wird kein Canvas und keine eigene pdf.js-Instanz angelegt;
// die Textindizierung (ensureIndex) schließt ihr Dokument selbst wieder.
//
// dupeFinderTool({ docs?, ctx })   docs = Auswahl (wird mit dem ganzen Bestand verglichen), sonst Auswahl-Sheet
//   ctx: { allDocs(), renderRecents() }

import { db } from './db.js';
import { icon } from './icons.js';
import { sheet, toast, busy, haptic, esc, fmtSize } from './ui.js';
import { sha256Hex, fingerprint } from './dupes.js';
import { ensureIndex } from './search.js';
import { parseInvoice } from './radar.js';
import { moveToTrash } from './trash.js';

const pad = n => String(n).padStart(2, '0');
const isoOf = dt => dt ? `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}` : '';
const fmtIso = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? `${m[3]}.${m[2]}.${m[1]}` : ''; };
const fmtEur = c => (c / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const isPdf = d => !d.type || d.type === 'pdf' || /\.pdf$/i.test(d.name) || d.pages;
const textOf = d => (d.textIdx?.pages || []).slice(0, 3).join('\n');
const normNo = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const nameKey = n => String(n || '').toLowerCase().replace(/\.pdf$/, '').replace(/[\s_-]*(\(\d+\)|kopie|copy)$/, '').trim();

// ---------------------------------------------------------------------------------
// Kennzahlen je Dokument (reine Funktion – ohne Datenbank, gut testbar)
// ---------------------------------------------------------------------------------
export function profileDoc(d, { hash = d.hash || '', fp = d.fp || '' } = {}) {
  let inv = null;
  try { const t = textOf(d); if (t.trim()) inv = parseInvoice(t, d.name); } catch (e) { console.warn(e); }
  const no = normNo(inv?.no);
  return {
    d, hash, fp, size: d.size || 0, nameKey: nameKey(d.name),
    no: no.length >= 3 && /\d/.test(no) ? no : '', noRaw: inv?.no || '',
    date: isoOf(inv?.date), gross: inv?.gross != null ? Math.round(inv.gross * 100) : null,
    issuer: inv?.issuer ? String(inv.issuer).toLowerCase().replace(/[^a-z0-9äöüß]/g, '') : '', issuerSure: !!inv?.issuerSure,
    scan: !textOf(d).trim(),
  };
}

/** Zwei Dokumente vergleichen → { score, why: [Gründe] } oder null (unter der Schwelle) */
export function compare(a, b) {
  if (a.hash && a.hash === b.hash) return { score: 100, why: ['Identische Datei'] };
  const why = []; let score = 0, content = false;
  if (a.size && a.size === b.size && a.nameKey && a.nameKey === b.nameKey) { why.push('Gleicher Name & Größe'); score = 80; content = true; }
  if (a.fp && a.fp === b.fp) { why.push('Gleicher Inhalt'); score = Math.max(score, 92); content = true; }
  const sameNo = !!a.no && a.no === b.no, sameAmt = a.gross != null && a.gross === b.gross, sameDate = !!a.date && a.date === b.date;
  if (sameNo) { why.push('Gleiche Rechnungsnummer'); score = Math.max(score, sameAmt || sameDate ? 88 : 58); }
  if (sameAmt && sameDate) { why.push('Gleicher Betrag & Datum'); score = Math.max(score, 70); }
  if (!why.length) return null;
  if (!content) {
    // Verschiedene, sicher erkannte Aussteller → vermutlich nur Zufall (zwei Belege à 5,00 € am selben Tag)
    if (a.issuer && b.issuer && a.issuerSure && b.issuerSure) score += a.issuer === b.issuer ? 10 : -25;
  }
  return score >= 55 ? { score: Math.min(99, score), why } : null;
}

/** Alle Paare finden. scope (Set von IDs) = mindestens ein Partner muss darin liegen. */
export function findPairs(recs, scope = null) {
  const out = [];
  for (let i = 0; i < recs.length; i++) {
    for (let j = i + 1; j < recs.length; j++) {
      const a = recs[i], b = recs[j];
      if (scope && !scope.has(a.d.id) && !scope.has(b.d.id)) continue;
      const r = compare(a, b);
      if (!r) continue;
      // Ältere Datei = Original, jüngere = Kopie
      const aOrig = (a.d.created || 0) <= (b.d.created || 0);
      out.push({ orig: aOrig ? a : b, copy: aOrig ? b : a, ...r });
    }
  }
  return out.sort((x, y) => y.score - x.score);
}

// ---------------------------------------------------------------------------------
// Einlesen: Text + Hash je Dokument (nacheinander, damit der Speicher klein bleibt)
// ---------------------------------------------------------------------------------
async function prepare(docs) {
  const recs = [];
  for (let k = 0; k < docs.length; k++) {
    busy(true, `Belege werden geprüft … ${k + 1} von ${docs.length}`, { progress: k / docs.length });
    let d = docs[k], hash = d.hash || '', fp = d.fp || '';
    try {
      if (!d.textIdx) { await ensureIndex(d); d = (await db.get('docs', d.id)) || d; }
      if (!(d.hash && d.hashAt === d.updated)) {
        const f = await db.get('files', d.id);
        if (f?.data) {
          hash = await sha256Hex(f.data);
          fp = await fingerprint(d.textIdx?.pages?.[0] || '');
          const cur = await db.get('docs', d.id);
          if (cur) { cur.hash = hash; cur.fp = fp; cur.hashAt = cur.updated; await db.rawPut('docs', cur); }   // nur lokal zwischenspeichern
        } else { hash = ''; }
      }
    } catch (e) { console.warn('Dubletten-Check', d.name, e); }
    recs.push(profileDoc(d, { hash, fp }));
  }
  busy(false);
  return recs;
}

// ---------------------------------------------------------------------------------
// Oberfläche
// ---------------------------------------------------------------------------------
export async function dupeFinderTool({ docs = null, ctx }) {
  const all = (await ctx.allDocs()).filter(isPdf);
  if (docs?.length) return run(all, new Set(docs.map(d => d.id)), ctx);
  pick(all, ctx);
}

function pick(all, ctx) {
  const sel = new Set();
  sheet({
    title: 'Beleg-Dubletten-Finder',
    html: `<div class="rr">
      <p class="rr-intro">Findet doppelte Rechnungen und Belege – an <b>identischer Datei</b>, <b>Rechnungsnummer</b> sowie <b>Betrag &amp; Datum</b>. Alles passiert lokal auf dem iPhone.</p>
      <button class="btn primary df-all" data-all ${all.length < 2 ? 'disabled' : ''}>${icon('copy')} Gesamten Bestand prüfen <em>${all.length}</em></button>
      ${all.length > 1 ? `<div class="rr-lh" style="margin-top:20px"><div class="lbl" style="margin:0">Nur bestimmte Belege prüfen</div><button class="rr-all" data-sall>Alle wählen</button></div>
      <p class="rr-intro" style="margin-bottom:8px">Gewählte Belege werden mit dem gesamten Bestand verglichen.</p>
      <div class="menu rr-list">${all.map(d => `<button class="row rr-it" data-id="${d.id}"><span class="doc-thumb" style="width:30px;height:40px;background-image:url('${d.thumb || ''}')"></span><span class="row-main"><span class="row-title rr-nm">${esc(d.name)}</span><span class="row-sub">${fmtSize(d.size || 0)}${d.pages ? ` · ${d.pages} ${d.pages === 1 ? 'Seite' : 'Seiten'}` : ''}</span></span><span class="rr-ck">${icon('check')}</span></button>`).join('')}</div>
      <div class="rr-go"><button class="btn primary" data-go disabled>${icon('search')} <span data-gl>Belege wählen</span></button></div>`
      : `<p class="rr-intro">Du brauchst mindestens zwei PDFs, um Dubletten zu finden.</p>`}
    </div>`,
    onMount(el, api) {
      const paint = () => {
        el.querySelectorAll('.rr-it').forEach(b => b.classList.toggle('on', sel.has(b.dataset.id)));
        const go = el.querySelector('[data-go]'); if (!go) return;
        go.disabled = !sel.size;
        el.querySelector('[data-gl]').textContent = sel.size ? `${sel.size} ${sel.size === 1 ? 'Beleg' : 'Belege'} prüfen` : 'Belege wählen';
        el.querySelector('[data-sall]').textContent = sel.size === all.length ? 'Keine' : 'Alle wählen';
      };
      el.querySelectorAll('.rr-it').forEach(b => b.onclick = () => { const id = b.dataset.id; sel.has(id) ? sel.delete(id) : sel.add(id); haptic(); paint(); });
      el.querySelector('[data-sall]')?.addEventListener('click', () => { const none = sel.size === all.length; sel.clear(); if (!none) all.forEach(d => sel.add(d.id)); haptic(); paint(); });
      el.querySelector('[data-all]').onclick = () => { api.close(); run(all, null, ctx); };
      el.querySelector('[data-go]')?.addEventListener('click', () => { if (!sel.size) return; api.close(); run(all, new Set(sel), ctx); });
      paint();
    },
  });
}

async function run(all, scope, ctx) {
  let recs;
  try { recs = await prepare(all); } catch (e) { console.error(e); busy(false); return toast('Prüfung fehlgeschlagen', true); }
  const pairs = findPairs(recs, scope);
  results(pairs, { total: recs.length, noText: recs.filter(r => r.scan).length, scoped: scope?.size || 0 }, ctx);
}

const level = s => s >= 90 ? ['Sehr sicher', 'hi'] : s >= 75 ? ['Wahrscheinlich', 'mid'] : ['Möglich', 'lo'];

function results(pairs, info, ctx) {
  let removed = 0;
  const side = (r, other, role) => {
    const same = (a, b) => a != null && a !== '' && a === b;
    const rows = [
      r.no ? [`Nr. ${esc(r.noRaw || r.no)}`, same(r.no, other.no)] : null,
      r.date ? [fmtIso(r.date), same(r.date, other.date)] : null,
      r.gross != null ? [fmtEur(r.gross), same(r.gross, other.gross)] : null,
      [fmtSize(r.size), same(r.size, other.size)],
    ].filter(Boolean);
    return `<div class="df-side ${role}"><span class="df-tag">${role === 'copy' ? 'Kopie' : 'Original'}</span>
      <span class="df-th" style="background-image:url('${r.d.thumb || ''}')"></span>
      <b class="df-nm">${esc(r.d.name)}</b>
      <span class="df-meta">${rows.map(([t, ok]) => `<i class="${ok ? 'same' : ''}">${t}</i>`).join('')}</span></div>`;
  };
  sheet({
    title: 'Dubletten',
    html: `<div class="df" data-df></div>`,
    onClose: () => { if (removed) ctx.renderRecents?.(); },
    onMount(el) {
      const host = el.querySelector('[data-df]');
      const paint = () => {
        const n = pairs.length;
        const stats = `${info.total} ${info.total === 1 ? 'Dokument' : 'Dokumente'} geprüft${info.noText ? ` · ${info.noText} ohne Text (nur Dateivergleich)` : ''}`;
        host.innerHTML = n ? `<p class="df-sum"><b>${n} ${n === 1 ? 'mögliches Dubletten-Paar' : 'mögliche Dubletten-Paare'}</b><small>${stats}</small></p>
          ${pairs.map((p, i) => { const [lt, lc] = level(p.score); return `<div class="df-pair" data-i="${i}">
            <div class="df-why"><span class="df-lv ${lc}">${lt}</span><b>${esc(p.why.join(' · '))}</b></div>
            <div class="df-sides">${side(p.orig, p.copy, 'orig')}${side(p.copy, p.orig, 'copy')}</div>
            <div class="df-acts"><button class="btn primary" data-rm>${icon('trash')} Kopie entfernen</button><button class="btn" data-keep>Beide behalten</button></div></div>`; }).join('')}
          <p class="df-note">Entfernte Dateien liegen 30 Tage im Papierkorb. Als Kopie gilt die jüngere Datei.</p>`
          : `<div class="df-empty"><div class="prot-ic">${icon('check')}</div><b>${removed ? 'Aufgeräumt' : 'Keine Dubletten gefunden'}</b><p>${removed ? `${removed} ${removed === 1 ? 'Kopie' : 'Kopien'} entfernt.` : 'Deine Belege sind sauber.'}</p><small>${stats}</small></div>`;
        host.querySelectorAll('.df-pair').forEach(card => {
          const p = pairs[+card.dataset.i];
          const drop = () => { card.classList.add('out'); setTimeout(() => paint(), 280); };
          card.querySelector('[data-keep]').onclick = () => { haptic(); pairs.splice(pairs.indexOf(p), 1); drop(); };
          card.querySelector('[data-rm]').onclick = async e => {
            e.currentTarget.disabled = true;
            const id = p.copy.d.id;
            try { await moveToTrash(id); } catch (err) { console.error(err); e.currentTarget.disabled = false; return toast('Konnte nicht entfernt werden', true); }
            haptic(); removed++;
            // Alle Paare mit dieser Kopie sind erledigt
            for (let k = pairs.length - 1; k >= 0; k--) if (pairs[k].copy.d.id === id || pairs[k].orig.d.id === id) pairs.splice(k, 1);
            toast('Kopie in den Papierkorb verschoben');
            drop();
          };
        });
      };
      paint();
    },
  });
}
