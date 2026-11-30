// ================= „Zurück zur Lesestelle“ (Smart Back-Pill) =================
// Vor einem Sprung (Inhaltsverzeichnis, Lesezeichen, Suche, Seiten-Übersicht, interner Link) merkt
// sich der Editor Seite + Position. Liegen ≥ 3 Seiten dazwischen, gleitet über der unteren Leiste
// eine Glas-Pille „← Zurück zu S. X“ ein. Tippen springt zurück; nach 8 s oder wenn man selbst
// mehr als 1 Seite weiterblättert, verschwindet sie leise. Ein neuer Sprung ersetzt die Pille.
//
// o = { root, icon, haptic, back(mark) }

const MIN_GAP = 3, LIFE = 8000, SETTLE = 1600;

export function createBackPill(o) {
  let el = null, mark = null, target = 0, armed = false, armT = 0, lifeT = 0;

  const build = () => {
    el = document.createElement('button');
    el.className = 'back-pill'; el.type = 'button';
    el.innerHTML = `${o.icon('chevronLeft')}<span></span>`;
    el.addEventListener('click', () => {
      if (!mark) return;
      const m = mark; o.haptic(); hide(); o.back(m);
    });
    o.root.appendChild(el);
  };

  function hide() {
    clearTimeout(lifeT); clearTimeout(armT);
    mark = null; armed = false;
    el?.classList.remove('show');
  }

  return {
    /** from = { page, frac } vor dem Sprung, to = Zielseite (Index) */
    jumped(from, to) {
      if (!from || to == null || Math.abs(to - from.page) < MIN_GAP) return;
      if (!el) build();
      clearTimeout(lifeT); clearTimeout(armT);
      mark = from; target = to; armed = false;
      el.querySelector('span').textContent = `Zurück zu S. ${from.page + 1}`;
      el.setAttribute('aria-label', `Zurück zu Seite ${from.page + 1}`);
      if (el.classList.contains('show')) {           // neuer Sprung: Pille kurz „antippen“ statt neu einfahren
        el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
      } else requestAnimationFrame(() => requestAnimationFrame(() => mark && el.classList.add('show')));
      lifeT = setTimeout(hide, LIFE);
      // Nachlaufendes (sanftes) Scrollen zum Ziel nicht als „selbst weitergeblättert“ zählen
      armT = setTimeout(() => { armed = true; }, SETTLE);
    },
    /** bei jedem Scroll mit der aktuellen Seite aufrufen */
    track(cur) {
      if (!mark) return;
      if (!armed) { if (cur === target) { clearTimeout(armT); armed = true; } return; }
      if (Math.abs(cur - target) > 1) hide();
    },
    hide,
  };
}
