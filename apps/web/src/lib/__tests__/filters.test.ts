import { describe, expect, it } from 'vitest';
import {
  NO_FILTERS,
  NO_SCORE_NOTE,
  activeMapFilterCount,
  isOutOfCompliance,
  matchesScoreBand,
  matchesPlacement,
  matchesScoreFilter,
  parsePlacementFilter,
  passesMapFilters,
} from '../filters';
import { PLACEMENT_LABEL, mapPlacement } from '../geo';
import { SCORE_BANDS, getScoreTheme } from '../../scoring';
import { row, wyRow } from './fixtures';

const noFav = () => false;

describe('map filters', () => {
  it('passes everything with no filters', () => {
    expect(passesMapFilters(row(), NO_FILTERS, noFav)).toBe(true);
    expect(passesMapFilters(wyRow(), NO_FILTERS, noFav)).toBe(true);
  });

  it('applies a minimum score only to places that have a score', () => {
    const f = { ...NO_FILTERS, minScore: '95' as const };
    expect(passesMapFilters(row({ latest_score: 96 }), f, noFav)).toBe(true);
    expect(passesMapFilters(row({ latest_score: 94 }), f, noFav)).toBe(false);
    expect(passesMapFilters(wyRow({ latest_compliance: 'in' }), f, noFav)).toBe(true);
    expect(passesMapFilters(wyRow({ latest_compliance: null }), f, noFav)).toBe(true);
  });

  it('hides places out of compliance only when asked', () => {
    const out = wyRow({ latest_compliance: 'out' });
    expect(passesMapFilters(out, NO_FILTERS, noFav)).toBe(true);
    const f = { ...NO_FILTERS, hideOutOfCompliance: true };
    expect(passesMapFilters(out, f, noFav)).toBe(false);
    expect(passesMapFilters(wyRow({ latest_compliance: 'in' }), f, noFav)).toBe(true);
    expect(passesMapFilters(wyRow({ latest_compliance: null }), f, noFav)).toBe(true);
    expect(passesMapFilters(row({ latest_score: 60 }), f, noFav)).toBe(true);
  });

  it('keeps the existing critical, favorites and category filters', () => {
    expect(passesMapFilters(row({ has_critical_violations: true }), { ...NO_FILTERS, noCritical: true }, noFav)).toBe(false);
    expect(passesMapFilters(row({ id: 'x' }), { ...NO_FILTERS, favoritesOnly: true }, (id) => id === 'x')).toBe(true);
    expect(passesMapFilters(row({ id: 'y' }), { ...NO_FILTERS, favoritesOnly: true }, (id) => id === 'x')).toBe(false);
    expect(passesMapFilters(row({ violation_categories: ['pests'] }), { ...NO_FILTERS, excluded: ['pests'] }, noFav)).toBe(false);
  });

  it('counts each active filter once', () => {
    expect(activeMapFilterCount(NO_FILTERS)).toBe(0);
    expect(
      activeMapFilterCount({ minScore: '90', noCritical: true, hideOutOfCompliance: true, favoritesOnly: true, excluded: ['pests', 'plumbing'] })
    ).toBe(6);
  });
});

describe('search and latest score filters', () => {
  it('search: a score filter never removes a place with no score', () => {
    for (const f of ['95', '90', 'below90'] as const) {
      expect(matchesScoreFilter(wyRow(), f)).toBe(true);
    }
    expect(matchesScoreFilter(row({ latest_score: 96 }), '95')).toBe(true);
    expect(matchesScoreFilter(row({ latest_score: 92 }), '95')).toBe(false);
    expect(matchesScoreFilter(row({ latest_score: 92 }), '90')).toBe(true);
    expect(matchesScoreFilter(row({ latest_score: 92 }), 'below90')).toBe(false);
    expect(matchesScoreFilter(row({ latest_score: 70 }), 'below90')).toBe(true);
    expect(matchesScoreFilter(row({ latest_score: 70 }), 'all')).toBe(true);
  });

  it('latest: a band keeps unscored places; "no score" keeps only unscored places', () => {
    const top = { key: 't1', theme: SCORE_BANDS[0].theme };
    const none = { key: 'none', theme: getScoreTheme(null) };
    expect(matchesScoreBand(98, top)).toBe(true);
    expect(matchesScoreBand(91, top)).toBe(false);
    expect(matchesScoreBand(null, top)).toBe(true);
    expect(matchesScoreBand(null, none)).toBe(true);
    expect(matchesScoreBand(98, none)).toBe(false);
    expect(matchesScoreBand(50, null)).toBe(true);
  });

  it('out of compliance means the published result, never a guess', () => {
    expect(isOutOfCompliance(wyRow({ latest_compliance: 'out' }))).toBe(true);
    expect(isOutOfCompliance(wyRow({ latest_compliance: 'in' }))).toBe(false);
    expect(isOutOfCompliance(wyRow({ latest_compliance: null }))).toBe(false);
    expect(isOutOfCompliance(row({ latest_score: 10 }))).toBe(false);
  });

  it('explains why Wyoming places stay', () => {
    expect(NO_SCORE_NOTE).toBe(
      'Wyoming agencies do not publish scores, so Wyoming places stay in view whatever score you choose.'
    );
  });
});

describe('on the map, or not yet located', () => {
  const pinned = wyRow({ geo_precision: 'address' });
  const atTown = wyRow({ geo_precision: 'city' });
  const unknown = wyRow({ geo_precision: null });
  const closed = wyRow({ geo_precision: 'address', latest_inspection_date: '2023-05-01' });

  it('says where each place stands', () => {
    expect(mapPlacement(pinned)).toBe('on-map');
    expect(mapPlacement(row({ geo_precision: 'rooftop' }))).toBe('on-map');
    expect(mapPlacement(atTown)).toBe('not-located');
    expect(mapPlacement(unknown)).toBe('not-located');
    expect(mapPlacement(row({ geo_precision: 'street' }))).toBe('not-located');
    expect(mapPlacement(closed)).toBe('off-map');
  });

  it('labels each in plain words', () => {
    expect(PLACEMENT_LABEL['on-map']).toBe('On the map');
    expect(PLACEMENT_LABEL['not-located']).toBe('Not on the map yet');
    expect(PLACEMENT_LABEL['off-map']).toBe('Not on the map: no recent inspection');
  });

  it('filters to places on the map or not yet located', () => {
    expect(matchesPlacement(pinned, 'all')).toBe(true);
    expect(matchesPlacement(atTown, 'all')).toBe(true);
    expect(matchesPlacement(pinned, 'on-map')).toBe(true);
    expect(matchesPlacement(atTown, 'on-map')).toBe(false);
    expect(matchesPlacement(closed, 'on-map')).toBe(false);
    expect(matchesPlacement(atTown, 'not-located')).toBe(true);
    expect(matchesPlacement(unknown, 'not-located')).toBe(true);
    expect(matchesPlacement(pinned, 'not-located')).toBe(false);
    expect(matchesPlacement(closed, 'not-located')).toBe(false);
  });

  it('reads the filter from a URL value, ignoring anything else', () => {
    expect(parsePlacementFilter('on-map')).toBe('on-map');
    expect(parsePlacementFilter('not-located')).toBe('not-located');
    expect(parsePlacementFilter(null)).toBe('all');
    expect(parsePlacementFilter('x')).toBe('all');
  });
});
