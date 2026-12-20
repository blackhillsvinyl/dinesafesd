import { getScoreTheme, COMPLIANCE_THEMES, NO_SCORE_THEME, type ScoreTheme } from '@dinesafe/inspection/scoring';
export { getScoreTheme, COMPLIANCE_THEMES, type ScoreTheme };
export type Compliance = 'in' | 'out';

/** Theme for whatever the agency published: a score, an In/Out result, or neither. */
export function getResultTheme(score: number | null, compliance?: Compliance | null): ScoreTheme {
  if (score !== null) return getScoreTheme(score);
  if (compliance === 'in' || compliance === 'out') return COMPLIANCE_THEMES[compliance];
  return NO_SCORE_THEME;
}

export function complianceLabel(c: Compliance): string {
  return c === 'in' ? 'In compliance' : 'Out of compliance';
}

/** Short text for a map pin or a small badge. */
export function resultPinText(score: number | null, compliance?: Compliance | null): string {
  if (score !== null) return String(score);
  if (compliance === 'in') return 'In';
  if (compliance === 'out') return 'Out';
  return '–';
}

export function getScoreColor(score: number | null): string {
  return getScoreTheme(score).color;
}

export function getMarkerColor(score: number | null): string {
  return getScoreTheme(score).markerColor;
}

export function getScoreBg(score: number | null): string {
  return getScoreTheme(score).bg;
}

/** A perfect score alone does not establish a violation count. */
export function isPerfectScore(score: number | null): boolean {
  return score === 100;
}
