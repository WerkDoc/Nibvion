// Handschrift-Glätter (Vektor-Ink-Stabilizer)
/** Handschrift-Glätter: gewichtetes Mittel der letzten Rohpunkte (neuester zählt am meisten) */
const SMOOTH_W = [5, 3, 2, 1];
export function smoothAt(raw) {
  let sx = 0, sy = 0, sw = 0;
  for (let k = 0; k < SMOOTH_W.length && k < raw.length; k++) { const p = raw[raw.length - 1 - k], w = SMOOTH_W[k]; sx += p[0] * w; sy += p[1] * w; sw += w; }
  return [sx / sw, sy / sw];
}
