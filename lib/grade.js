// Grade scale: average on-shift minutes to respond.
// Default: A <= 5, B <= 15, C <= 30, D <= 60, F > 60.
// Change it with the GRADE_MINUTES env var, e.g. "5,15,30,60".
const LETTERS = ['A', 'B', 'C', 'D', 'F'];

export function scale() {
  const raw = (process.env.GRADE_MINUTES || '5,15,30,60').split(',').map(Number);
  return raw.length === 4 && raw.every((n) => n > 0) ? raw : [5, 15, 30, 60];
}

export function letterFor(avgMinutes) {
  const limits = scale();
  const i = limits.findIndex((max) => avgMinutes <= max);
  return i === -1 ? 'F' : LETTERS[i];
}

// Every 20% of missed tasks drops the grade one letter (20% = -1, 40% = -2, ...).
export function grade(avgMinutes, handled, missed) {
  if (handled === 0 && missed === 0) return '—';
  if (handled === 0) return 'F';
  let letter = letterFor(avgMinutes);
  const drops = Math.floor((missed / (handled + missed)) * 5 + 1e-9);
  letter = LETTERS[Math.min(LETTERS.indexOf(letter) + drops, 4)];
  return letter;
}

export function gradeRank(letter) {
  const i = LETTERS.indexOf(letter);
  return i === -1 ? 9 : i;
}
