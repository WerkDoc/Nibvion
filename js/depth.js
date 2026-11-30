// Subtle Studio Depth: Beim schnellen Wischen heben sich die sichtbaren PDF-Blätter minimal an
// (weicherer, tieferer Schatten + scale(1.004)) und legen sich beim Abbremsen wieder flach ab.
// - passiver scroll-Listener startet eine gedämpfte rAF-Schleife, die sich bei Stillstand komplett beendet
// - nur die gerade sichtbaren Seiten bekommen --scroll-lift / --scroll-shadow-opacity und die Klasse .lift
//   (wichtig für iOS: Transformationen auf allen Seiten würden pro Seite eine Grafikebene anlegen → Speicher)
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const V_FULL = 2.6;              // px/ms, ab der die Blätter voll angehoben sind
const RISE = 0.22, FALL = 0.075; // Dämpfung: schnell anheben, ruhig ablegen
const SLEEP = 0.004;

export function scrollDepth(sc) {
  const vis = new Set();
  let io = null, raf = 0, lift = 0, vel = 0, lastTop = 0, lastLeft = 0, lastT = 0, still = 0;

  const paint = (els, v) => {
    const s = v.toFixed(3);
    for (const el of els) {
      el.style.setProperty('--scroll-lift', s);
      el.style.setProperty('--scroll-shadow-opacity', s);
      el.classList.toggle('lift', v > 0);
    }
  };
  const clear = el => { el.style.removeProperty('--scroll-lift'); el.style.removeProperty('--scroll-shadow-opacity'); el.classList.remove('lift'); };

  function frame(t) {
    const dt = Math.max(1, Math.min(64, t - lastT)); lastT = t;
    const top = sc.scrollTop, left = sc.scrollLeft;
    const d = Math.hypot(top - lastTop, left - lastLeft); lastTop = top; lastLeft = left;
    vel += (d / dt - vel) * 0.35;                        // geglättete Geschwindigkeit
    still = d < 0.5 ? still + 1 : 0;
    const target = Math.min(1, vel / V_FULL);
    lift += (target - lift) * (target > lift ? RISE : FALL);
    if (still > 2 && lift < SLEEP) {                     // Stillstand → flach ablegen und Schleife beenden
      lift = vel = 0; raf = 0;
      for (const el of vis) clear(el);
      return;
    }
    paint(vis, lift);
    raf = requestAnimationFrame(frame);
  }

  const onScroll = () => {
    if (raf || reduce() || !vis.size) return;
    lastTop = sc.scrollTop; lastLeft = sc.scrollLeft; lastT = performance.now(); still = 0;
    raf = requestAnimationFrame(frame);
  };
  sc.addEventListener('scroll', onScroll, { passive: true });

  return {
    // Seiten-Container (neu) beobachten – z. B. nach dem Aufbau der Seiten
    observe(els) {
      io?.disconnect(); vis.forEach(clear); vis.clear();
      cancelAnimationFrame(raf); raf = 0; lift = vel = 0;
      io = new IntersectionObserver(entries => {
        for (const en of entries) {
          if (en.isIntersecting) { vis.add(en.target); if (raf) paint([en.target], lift); }
          else { vis.delete(en.target); clear(en.target); }
        }
      }, { root: sc });
      els.forEach(el => io.observe(el));
    },
  };
}
