export const SCRABBLE_SCORES: Record<string, number> = {
  A: 1,
  B: 3,
  C: 3,
  D: 2,
  E: 1,
  F: 4,
  G: 2,
  H: 4,
  I: 1,
  J: 8,
  K: 5,
  L: 1,
  M: 3,
  N: 1,
  O: 1,
  P: 3,
  Q: 10,
  R: 1,
  S: 1,
  T: 1,
  U: 1,
  V: 4,
  W: 4,
  X: 8,
  Y: 4,
  Z: 10,
};

export function getLetterScore(char: string): number {
  const upper = char.toUpperCase();
  if (upper === '?' || upper === '_') return 0;
  if (upper === 'QU') return SCRABBLE_SCORES.Q + SCRABBLE_SCORES.U;
  return SCRABBLE_SCORES[upper] ?? 0;
}

export function calculateWordScore(word: string, wildcardIndices: number[] = []): number {
  const upper = word.toUpperCase();
  const wildcardSet = wildcardIndices.length > 0 ? new Set(wildcardIndices) : null;
  let score = 0;
  for (let i = 0; i < upper.length; i++) {
    if (wildcardSet && wildcardSet.has(i)) continue;
    score += SCRABBLE_SCORES[upper[i]] ?? 0;
  }
  return score;
}
