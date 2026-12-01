// ================= Quick-Dock: bis zu 3 angepinnte Dauer-PDFs ganz oben auf dem Startbildschirm =================
import { db } from './db.js';
import { icon } from './icons.js';
import { settings } from './settings.js';
import { sheet, toast, esc, haptic, fmtSize } from './ui.js';
import { isDeleted } from './trash.js';
import { isHidden, isOpenFolder, unlockFolder, folderChain } from './lock.js';
import { folders } from './files.js';

export const DOCK_MAX = 3;
let ctx = {};
export function initDock(c) { ctx = c; }

const ids = () => { const a = settings.get('dock'); return Array.isArray(a) ? a.filter(x => typeof x === 'string').slice(0, DOCK_MAX) : []; };
export const isPinned = id => ids().includes(id);

export function pinToDock(id) {
  const a = ids();
  if (a.includes(id)) return toast('Ist schon im Quick-Dock');
  if (a.length >= DOCK_MAX) return toast(`Das Quick-Dock ist voll (max. ${DOCK_MAX}) – erst eins entfernen`, true);
  settings.set('dock', [...a, id]); haptic(); toast('Im Quick-Dock angepinnt'); renderDock();
}
export function unpinFromDock(id) { settings.set('dock', ids().filter(x => x !== id)); haptic(); renderDock(); }

// Gesperrter Ordner (auch über Eltern-Ordner): erst PIN / Face ID abfragen
async function openAllowed(d) {
  if (!isHidden(d)) return true;
  const fs = await folders();
  for (const fid of [...folderChain(d.folder)].reverse()) {
    const f = fs.find(x => x.id === fid);
    if (f && !isOpenFolder(fid) && !(await unlockFolder(f))) return false;
  }
  return !isHidden(d);
}

export async function renderDock() {
  const el = document.getElementById('quick-dock'); if (!el) return;
  const docs = [];
  for (const id of ids()) { const d = await db.get('docs', id); if (d && !isDeleted(d)) docs.push(d); }
  const slots = docs.map(d => {
    const lk = isHidden(d);
    return `<button class="qd-slot" data-id="${d.id}" aria-label="${esc(d.name)}${lk ? ' (gesperrt)' : ''}">
      <span class="qd-thumb${lk ? ' locked' : ''}" style="background-image:url('${lk ? '' : (d.thumb || '')}')">${lk ? `<i class="qd-lock">${icon('lock')}</i>` : ''}</span>
      <span class="qd-name">${esc(d.name.replace(/\.pdf$/i, ''))}</span></button>`;
  });
  if (docs.length < DOCK_MAX) slots.push(`<button class="qd-slot qd-add" data-add aria-label="PDF anpinnen"><span class="qd-thumb">${icon('plus')}</span><span class="qd-name">Anpinnen</span></button>`);
  el.innerHTML = `<div class="qd-title">Schnellzugriff</div><div class="qd-row">${slots.join('')}</div>`;
  el.querySelector('[data-add]')?.addEventListener('click', () => { haptic(); pickSheet(); });
  el.querySelectorAll('[data-id]').forEach(b => {
    const d = docs.find(x => x.id === b.dataset.id);
    let timer = 0, long = false;
    const clear = () => clearTimeout(timer);
    b.addEventListener('pointerdown', () => { long = false; timer = setTimeout(() => { long = true; haptic(); slotMenu(d); }, 520); });
    ['pointerup', 'pointerleave', 'pointercancel', 'pointermove'].forEach(ev => b.addEventListener(ev, clear));
    b.addEventListener('contextmenu', e => e.preventDefault());
    b.addEventListener('click', async () => { if (long) return; haptic(); if (await openAllowed(d)) ctx.openDoc(d.id); });
  });
}

function slotMenu(d) {
  sheet({
    title: d.name,
    html: `<div class="menu">
      <button class="row" data-a="open"><span class="row-ic c-blue">${icon('eye')}</span><span class="row-main"><span class="row-title">Öffnen</span></span></button>
      <button class="row" data-a="rm"><span class="row-ic c-red">${icon('x')}</span><span class="row-main"><span class="row-title">Aus dem Quick-Dock entfernen</span></span></button></div>`,
    onMount(el, api) {
      el.querySelector('[data-a=open]').onclick = async () => { api.close(); if (await openAllowed(d)) ctx.openDoc(d.id); };
      el.querySelector('[data-a=rm]').onclick = () => { api.close(); unpinFromDock(d.id); };
    },
  });
}

async function pickSheet() {
  const taken = new Set(ids());
  const docs = (await ctx.allDocs()).filter(d => !taken.has(d.id));
  sheet({
    title: 'Im Quick-Dock anpinnen',
    html: docs.length ? `<div class="menu">${docs.slice(0, 40).map(d => `<button class="row" data-id="${d.id}"><span class="doc-thumb" style="width:34px;height:44px;background-image:url('${d.thumb || ''}')"></span><span class="row-main"><span class="row-title" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(d.name)}</span><span class="row-sub">${d.pages || 1} Seiten · ${fmtSize(d.size || 0)}</span></span></button>`).join('')}</div>`
      : `<div class="empty"><b>Keine PDFs</b>Importiere zuerst eine PDF.</div>`,
    onMount(el, api) { el.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { api.close(); pinToDock(b.dataset.id); }); },
  });
}
