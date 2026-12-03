// ================= Mein Profil (Visitenkarten-Stammdaten) =================
// Eigene Stammdaten einmalig hinterlegen und im PDF-Editor per Antippen in Formularfelder einsetzen.
// Alles bleibt auf dem Gerät (localStorage) – das Profil wird weder in die Cloud noch ins Backup übernommen.
import { icon } from './icons.js';
import { sheet, toast, haptic, esc, confirmDlg } from './ui.js';

const KEY = 'nibvion.profile';

// Eingabefelder im Profil
export const PROFILE_FIELDS = [
  { k: 'first', label: 'Vorname', ac: 'given-name' },
  { k: 'last', label: 'Nachname', ac: 'family-name' },
  { k: 'company', label: 'Firma', ac: 'organization' },
  { k: 'street', label: 'Straße & Hausnummer', ac: 'street-address' },
  { k: 'zip', label: 'PLZ', ac: 'postal-code', mode: 'numeric', half: true },
  { k: 'city', label: 'Ort', ac: 'address-level2', half: true },
  { k: 'birth', label: 'Geburtsdatum', ph: 'TT.MM.JJJJ', ac: 'bday', mode: 'numeric' },
  { k: 'email', label: 'E-Mail', ac: 'email', type: 'email' },
  { k: 'phone', label: 'Telefon', ac: 'tel', type: 'tel' },
  { k: 'iban', label: 'IBAN', ph: 'DE00 0000 0000 0000 0000 00' },
  { k: 'tax', label: 'Steuernummer', ph: 'z. B. 12/345/67890' },
];

// Einfüge-Chips (auch zusammengesetzte Werte wie „Vor- und Nachname“)
const join = (...a) => a.map(s => (s || '').trim()).filter(Boolean).join(' ');
export const CHIPS = [
  { k: 'name', label: 'Name', get: p => join(p.first, p.last) },
  { k: 'first', label: 'Vorname', get: p => p.first },
  { k: 'last', label: 'Nachname', get: p => p.last },
  { k: 'company', label: 'Firma', get: p => p.company },
  { k: 'street', label: 'Straße', get: p => p.street },
  { k: 'zipcity', label: 'PLZ & Ort', get: p => join(p.zip, p.city) },
  { k: 'zip', label: 'PLZ', get: p => p.zip },
  { k: 'city', label: 'Ort', get: p => p.city },
  { k: 'birth', label: 'Geburtsdatum', get: p => p.birth },
  { k: 'email', label: 'E-Mail', get: p => p.email },
  { k: 'phone', label: 'Telefon', get: p => p.phone },
  { k: 'iban', label: 'IBAN', get: p => p.iban },
  { k: 'tax', label: 'Steuernummer', get: p => p.tax },
];
export const chipLabel = k => CHIPS.find(c => c.k === k)?.label || '';

export function loadProfile() {
  try { const p = JSON.parse(localStorage.getItem(KEY) || '{}'); return p && typeof p === 'object' ? p : {}; } catch { return {}; }
}
export function saveProfile(p) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); return true; } catch { return false; }
}
export const hasProfile = () => Object.values(loadProfile()).some(v => String(v || '').trim());

/** Wert für einen Chip-Schlüssel ('' = nicht hinterlegt) */
export function profileValue(key, p = loadProfile()) {
  const c = CHIPS.find(x => x.k === key);
  return c ? String(c.get(p) || '').trim() : '';
}
/** Nur Chips, für die ein Wert hinterlegt ist */
export const filledChips = (p = loadProfile()) => CHIPS.map(c => ({ ...c, value: profileValue(c.k, p) })).filter(c => c.value);

/** IBAN in 4er-Gruppen („DE89 3704 …“) */
export const fmtIban = s => String(s || '').replace(/\s+/g, '').toUpperCase().replace(/(.{4})/g, '$1 ').trim();

/** Passenden Chip zu einer Feldbeschriftung / einem Feldnamen raten (null = unklar) */
export function guessKey(label) {
  const t = String(label || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[_.\-/]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const has = re => re.test(t);
  if (has(/\biban\b/)) return 'iban';
  if (has(/steuer\s?(nr|nummer|id)|steuernummer|tax\s?(id|number)|\bst\s?nr\b|steuerliche/)) return 'tax';
  if (has(/e ?mail|\bmail\b/)) return 'email';
  if (has(/telefon|\btel\b|handy|mobil|phone|fon\b/)) return 'phone';
  if (has(/geburt|birth|\bgeb\b|\bdob\b/)) return 'birth';
  if (has(/plz.{0,6}(ort|stadt|wohnort)|postleitzahl.{0,6}(ort|stadt)|zip.{0,6}city|\bplz ?\/ ?ort\b/)) return 'zipcity';
  if (has(/\bplz\b|postleitzahl|\bzip\b|postal/)) return 'zip';
  if (has(/\bort\b|wohnort|stadt|\bcity\b|town/)) return 'city';
  if (has(/strasse|\bstr\b|anschrift|hausnummer|adresse|address|street/)) return 'street';
  if (has(/firma|unternehmen|company|betrieb|arbeitgeber|organisation/)) return 'company';
  if (has(/vorname|first ?name|given/)) return 'first';
  if (has(/nachname|familienname|zuname|last ?name|surname|family/)) return 'last';
  if (has(/vor.{0,6}(und|u\.?|&).{0,6}(nach|zu|familien)name|^name$|\bname\b|\bvollstandiger name\b|full ?name|antragsteller|inhaber|kontoinhaber/)) return 'name';
  return null;
}

// ---------- Profil bearbeiten ----------
export function profileSheet(onSaved) {
  const p = loadProfile();
  sheet({
    title: 'Mein Profil',
    html: `<p class="pf-intro">Deine Stammdaten – einmal eintragen, dann im PDF-Editor mit <b>„Mein Profil“</b> in Formulare einsetzen. Alles bleibt <b>nur auf diesem Gerät</b> (nicht in der Cloud, nicht im Backup).</p>
      <div class="pf-grid">${PROFILE_FIELDS.map(f => `<label class="pf-f${f.half ? ' half' : ''}"><span>${esc(f.label)}</span><input class="field" data-k="${f.k}" type="${f.type || 'text'}" ${f.mode ? `inputmode="${f.mode}"` : ''} autocomplete="${f.ac || 'off'}" autocapitalize="${f.type === 'email' ? 'none' : f.k === 'iban' ? 'characters' : 'words'}" spellcheck="false" placeholder="${esc(f.ph || '')}" value="${esc(f.k === 'iban' ? fmtIban(p[f.k]) : p[f.k] || '')}"></label>`).join('')}</div>
      <div class="btn-row"><button class="btn danger" data-clear style="flex:0 0 auto;width:56px" aria-label="Profil löschen">${icon('trash')}</button><button class="btn primary" data-ok>${icon('check')} Speichern</button></div>`,
    onMount(el, api) {
      const inp = k => el.querySelector(`[data-k="${k}"]`);
      inp('iban').addEventListener('input', e => { e.target.value = fmtIban(e.target.value); });
      el.querySelector('[data-ok]').onclick = () => {
        const out = {};
        for (const f of PROFILE_FIELDS) { const v = inp(f.k).value.trim(); if (v) out[f.k] = f.k === 'iban' ? fmtIban(v) : v; }
        if (!saveProfile(out)) return toast('Profil konnte nicht gespeichert werden', true);
        haptic(); api.close(); toast(Object.keys(out).length ? 'Profil gespeichert' : 'Profil ist leer');
        onSaved && onSaved();
      };
      el.querySelector('[data-clear]').onclick = async () => {
        if (!(await confirmDlg('Profil löschen?', 'Alle hinterlegten Stammdaten werden von diesem Gerät entfernt.', 'Löschen'))) return;
        try { localStorage.removeItem(KEY); } catch {}
        haptic(); api.close(); toast('Profil gelöscht'); onSaved && onSaved();
      };
    },
  });
}

// ---------- Chip-Menü im Editor ----------
// opts: { onPick(key, value), onAuto?(), onEdit?(), active?: key, hint?: string }
export function profileMenu({ onPick, onAuto, onEdit, active = null, hint = '' } = {}) {
  const chips = filledChips();
  if (!chips.length) {
    return sheet({
      title: 'Mein Profil',
      html: `<div class="prot-ic">${icon('user')}</div>
        <p class="pf-intro" style="text-align:center">Du hast noch keine Stammdaten hinterlegt. Trage sie einmal ein – danach setzt du Name, Adresse, IBAN & Co. mit einem Tipp ins Formular.</p>
        <div class="btn-row"><button class="btn primary" data-edit>${icon('edit')} Profil anlegen</button></div>`,
      onMount(el, api) { el.querySelector('[data-edit]').onclick = () => { api.close(); profileSheet(() => { if (hasProfile()) profileMenu({ onPick, onAuto, onEdit, active, hint }); }); }; },
    });
  }
  sheet({
    title: 'Mein Profil einfügen',
    html: `<p class="pf-intro">${esc(hint || 'Wähle einen Wert, tippe danach auf das Feld im Formular. Ein erkanntes Feld wird sauber ausgefüllt.')}</p>
      <div class="pf-chips">${chips.map(c => `<button class="pf-chip${c.k === active ? ' on' : ''}" data-k="${c.k}"><b>${esc(c.label)}</b><span>${esc(c.k === 'iban' ? c.value : c.value)}</span></button>`).join('')}</div>
      <div class="menu" style="margin-top:14px">
        ${onAuto ? `<button class="row" data-auto><span class="row-ic c-orange">${icon('wand')}</span><span class="row-main"><span class="row-title">Erkannte Felder automatisch ausfüllen</span><span class="row-sub" style="display:block">Passende Felder (Name, PLZ, IBAN …) werden per Beschriftung zugeordnet</span></span></button>` : ''}
        <button class="row" data-edit><span class="row-ic c-blue">${icon('edit')}</span><span class="row-main"><span class="row-title">Profil bearbeiten</span></span><span class="row-end">${icon('chevronRight')}</span></button>
      </div>`,
    onMount(el, api) {
      el.querySelectorAll('.pf-chip').forEach(b => b.onclick = () => { haptic(); const k = b.dataset.k; api.close(); onPick && onPick(k, profileValue(k)); });
      el.querySelector('[data-auto]')?.addEventListener('click', () => { haptic(); api.close(); onAuto(); });
      el.querySelector('[data-edit]').onclick = () => { api.close(); profileSheet(() => onEdit && onEdit()); };
    },
  });
}
