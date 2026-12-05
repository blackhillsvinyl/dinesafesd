import { describe, expect, it } from 'vitest';
import {
  COMPLIANCE_LABEL,
  RESULT_TIER_COLORS,
  publishedResult,
  resultSpoken,
  resultTheme,
  resultTier,
  rowResult,
} from '../compliance';
import { COMPLIANCE_THEMES, NO_SCORE_THEME, TIERS, contrastRatio, getScoreTheme } from '../../scoring';
import { row, wyRow } from './fixtures';

describe('published result', () => {
  it('is the score when the agency publishes one', () => {
    expect(rowResult(row({ latest_score: 97 }))).toEqual({ kind: 'score', score: 97 });
  });

  it('is the In/Out result when there is no score', () => {
    expect(rowResult(wyRow({ latest_compliance: 'in' }))).toEqual({ kind: 'compliance', compliance: 'in' });
    expect(rowResult(wyRow({ latest_compliance: 'out' }))).toEqual({ kind: 'compliance', compliance: 'out' });
  });

  it('is nothing when neither is published, including files written before the field existed', () => {
    expect(rowResult(wyRow({ latest_compliance: null }))).toEqual({ kind: 'none' });
    const old = wyRow();
    delete old.latest_compliance;
    expect(rowResult(old)).toEqual({ kind: 'none' });
  });

  it('never turns an unexpected value into a result', () => {
    expect(publishedResult({ score: null, compliance: 'maybe' as never })).toEqual({ kind: 'none' });
    expect(publishedResult({ score: undefined })).toEqual({ kind: 'none' });
  });

  it('prefers a score if a record somehow carries both', () => {
    expect(publishedResult({ score: 88, compliance: 'out' })).toEqual({ kind: 'score', score: 88 });
  });
});

describe('result presentation', () => {
  it('uses the score ramp for scores and its own colors for compliance', () => {
    expect(resultTheme({ kind: 'score', score: 97 })).toBe(getScoreTheme(97));
    expect(resultTheme({ kind: 'compliance', compliance: 'in' })).toBe(COMPLIANCE_THEMES.in);
    expect(resultTheme({ kind: 'compliance', compliance: 'out' })).toBe(COMPLIANCE_THEMES.out);
    expect(resultTheme({ kind: 'none' })).toBe(NO_SCORE_THEME);
  });

  it('keeps compliance colors off the score ramp', () => {
    const ramp = new Set([...TIERS.map((t) => t.theme.markerColor), NO_SCORE_THEME.markerColor]);
    expect(ramp.has(COMPLIANCE_THEMES.in.markerColor)).toBe(false);
    expect(ramp.has(COMPLIANCE_THEMES.out.markerColor)).toBe(false);
    expect(COMPLIANCE_THEMES.in.markerColor).not.toBe(COMPLIANCE_THEMES.out.markerColor);
  });

  it('keeps compliance text at 4.5:1 or better on its pin and on its tint', () => {
    for (const t of [COMPLIANCE_THEMES.in, COMPLIANCE_THEMES.out]) {
      expect(contrastRatio(t.onMarker, t.markerColor)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.color, t.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('gives every result a tier with a matching color', () => {
    expect(resultTier({ kind: 'score', score: 100 })).toBe(0);
    expect(resultTier({ kind: 'score', score: 92 })).toBe(1);
    expect(resultTier({ kind: 'score', score: 85 })).toBe(2);
    expect(resultTier({ kind: 'score', score: 80 })).toBe(3);
    expect(resultTier({ kind: 'score', score: 40 })).toBe(4);
    expect(resultTier({ kind: 'none' })).toBe(5);
    expect(resultTier({ kind: 'compliance', compliance: 'in' })).toBe(6);
    expect(resultTier({ kind: 'compliance', compliance: 'out' })).toBe(7);
    expect(RESULT_TIER_COLORS).toHaveLength(8);
    expect(RESULT_TIER_COLORS[5]).toBe(NO_SCORE_THEME.markerColor);
    expect(RESULT_TIER_COLORS[6]).toBe(COMPLIANCE_THEMES.in.markerColor);
    expect(RESULT_TIER_COLORS[7]).toBe(COMPLIANCE_THEMES.out.markerColor);
  });

  it('words each result the way the agency does', () => {
    expect(COMPLIANCE_LABEL).toEqual({ in: 'In compliance', out: 'Out of compliance' });
    expect(resultSpoken({ kind: 'score', score: 97 })).toBe('Score 97 out of 100');
    expect(resultSpoken({ kind: 'compliance', compliance: 'out' })).toBe('Out of compliance');
    expect(resultSpoken({ kind: 'none' })).toBe('No score published');
  });
});
