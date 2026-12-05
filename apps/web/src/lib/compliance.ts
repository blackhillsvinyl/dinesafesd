import { COMPLIANCE_THEMES, NO_SCORE_THEME, TIERS, getScoreTheme } from '../scoring';
import type { ScoreTheme } from '../scoring';
import type { Compliance, Restaurant } from '../types';

// What an agency publishes as the outcome of an inspection. South Dakota
// sources publish a numeric score; the Wyoming state portal publishes an
// In/Out compliance result and no score; some records carry neither.
// Nothing here is computed: a missing result stays missing.

export type PublishedResult =
  | { kind: 'score'; score: number }
  | { kind: 'compliance'; compliance: Compliance }
  | { kind: 'none' };

export function publishedResult(x: {
  score: number | null | undefined;
  compliance?: Compliance | null;
}): PublishedResult {
  if (typeof x.score === 'number') return { kind: 'score', score: x.score };
  if (x.compliance === 'in' || x.compliance === 'out') {
    return { kind: 'compliance', compliance: x.compliance };
  }
  return { kind: 'none' };
}

/** The published result of an index row's latest inspection. */
export function rowResult(r: Pick<Restaurant, 'latest_score' | 'latest_compliance'>): PublishedResult {
  return publishedResult({ score: r.latest_score, compliance: r.latest_compliance });
}

export const COMPLIANCE_LABEL: Record<Compliance, string> = {
  in: 'In compliance',
  out: 'Out of compliance',
};

export function resultTheme(res: PublishedResult): ScoreTheme {
  if (res.kind === 'score') return getScoreTheme(res.score);
  if (res.kind === 'compliance') return COMPLIANCE_THEMES[res.compliance];
  return NO_SCORE_THEME;
}

// Tier index used to aggregate map clusters: 0..4 are the score bands in
// TIERS order, then no published result, in compliance, out of compliance.
const TIER_NONE = TIERS.length;
const TIER_IN = TIERS.length + 1;
const TIER_OUT = TIERS.length + 2;

export function resultTier(res: PublishedResult): number {
  if (res.kind === 'compliance') return res.compliance === 'in' ? TIER_IN : TIER_OUT;
  if (res.kind === 'none') return TIER_NONE;
  for (let i = 0; i < TIERS.length; i++) {
    if (res.score >= TIERS[i].min) return i;
  }
  return TIER_NONE;
}

/** Marker color for each tier index. */
export const RESULT_TIER_COLORS: string[] = [
  ...TIERS.map((t) => t.theme.markerColor),
  NO_SCORE_THEME.markerColor,
  COMPLIANCE_THEMES.in.markerColor,
  COMPLIANCE_THEMES.out.markerColor,
];

/** The result as a phrase, for labels read aloud. */
export function resultSpoken(res: PublishedResult): string {
  if (res.kind === 'score') return `Score ${res.score} out of 100`;
  if (res.kind === 'compliance') return COMPLIANCE_LABEL[res.compliance];
  return 'No score published';
}

export const COMPLIANCE_NOTE =
  'Wyoming’s state inspection program publishes an in or out of compliance result for each inspection instead of a numeric score. We show that result as published.';
