import { describe, expect, it } from 'vitest';
import { dotLabel, tierCounts, toFeatureCollection } from '../mapFeatures';
import { COMPLIANCE_THEMES, NO_SCORE_THEME, getScoreTheme } from '../../scoring';
import { row, wyRow } from './fixtures';

describe('map features', () => {
  const fc = toFeatureCollection([
    row({ id: 'a', latest_score: 97 }),
    wyRow({ id: 'b', latest_compliance: 'in' }),
    wyRow({ id: 'c', latest_compliance: 'out' }),
    wyRow({ id: 'd', latest_compliance: null }),
  ]);
  const props = fc.features.map((f) => f.properties as { id: string; color: string; tier: number });

  it('colors a scored place from the score ramp', () => {
    expect(props[0]).toMatchObject({ id: 'a', color: getScoreTheme(97).markerColor, tier: 0 });
  });

  it('gives In, Out and no-result places their own colors and tiers', () => {
    expect(props[1]).toMatchObject({ color: COMPLIANCE_THEMES.in.markerColor, tier: 6 });
    expect(props[2]).toMatchObject({ color: COMPLIANCE_THEMES.out.markerColor, tier: 7 });
    expect(props[3]).toMatchObject({ color: NO_SCORE_THEME.markerColor, tier: 5 });
  });

  it('places each point at the record’s coordinates', () => {
    expect(fc.features[1].geometry).toEqual({ type: 'Point', coordinates: [-104.452, 42.762] });
  });

  it('names a dot by its published result', () => {
    expect(dotLabel(row({ name: 'TEST CAFE', city: 'Pierre', latest_score: 97 }))).toBe('TEST CAFE, Pierre. Score 97 out of 100.');
    expect(dotLabel(wyRow({ latest_compliance: 'out' }))).toBe('BLOOMERS, LLC, Lusk. Out of compliance.');
    expect(dotLabel(wyRow({ latest_compliance: null }))).toBe('BLOOMERS, LLC, Lusk. No score published.');
  });

  it('reads all eight tier counts from a cluster, treating missing ones as zero', () => {
    expect(tierCounts({ t0: 3, t6: 2, t7: 1 })).toEqual([3, 0, 0, 0, 0, 0, 2, 1]);
  });
});
