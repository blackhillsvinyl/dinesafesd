import type { Restaurant } from '../../types';

/** A South Dakota index row with a score; override any field. */
export function row(over: Partial<Restaurant> = {}): Restaurant {
  return {
    id: 'sd_doh_test-cafe-1-main-st-pierre',
    name: 'TEST CAFE',
    address: '1 Main ST',
    city: 'Pierre',
    state: 'SD',
    zip_code: '57501',
    phone: null,
    latitude: 44.37,
    longitude: -100.35,
    source: 'sd_doh',
    latest_score: 96,
    latest_inspection_date: '2026-10-01',
    average_score: 96,
    inspection_count: 1,
    has_critical_violations: false,
    violation_categories: [],
    score_history: [],
    score_trend: null,
    violation_history: [],
    violation_trend: null,
    geo_precision: 'rooftop',
    latest_compliance: null,
    ...over,
  };
}

/** A Wyoming state-portal index row: no score, an In/Out result, not yet pinned. */
export function wyRow(over: Partial<Restaurant> = {}): Restaurant {
  return row({
    id: 'wy_wda_bloomers-llc-224-s-main-st-lusk',
    name: 'BLOOMERS, LLC',
    address: '224 S Main ST',
    city: 'Lusk',
    state: 'WY',
    zip_code: '82225',
    latitude: 42.762,
    longitude: -104.452,
    source: 'wy_wda',
    latest_score: null,
    average_score: null,
    latest_inspection_date: '2026-11-19',
    latest_compliance: 'in',
    geo_precision: null,
    violation_history: [{ date: '2026-11-19', count: 0 }],
    ...over,
  });
}
