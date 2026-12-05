import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Throwaway data directory: set before the store module loads
const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'dinesafe-store-compliance-'));
process.env.DATA_DIR = DATA_DIR;

const read = (file: string) => JSON.parse(readFileSync(path.join(DATA_DIR, file), 'utf8'));

describe('compliance in the store', () => {
  it('Wyoming violations are always unclassified, even with a 1-2 digit code', async () => {
    const { publishedSeverity } = await import('../store');
    expect(publishedSeverity('wy_wda', '7', 'critical')).toBe('unclassified');
    expect(publishedSeverity('wy_wda', '7-3(a)(b)', 'minor')).toBe('unclassified');
    expect(publishedSeverity('wy_laramie_county', '21', 'critical')).toBe('unclassified');
    // SD rules are untouched
    expect(publishedSeverity('sd_doh', '7', 'critical')).toBe('critical');
    expect(publishedSeverity('sd_doh', '44:02:07:24', 'critical')).toBe('unclassified');
  });

  it('stores compliance per inspection and the latest one on the restaurant', async () => {
    const { store } = await import('../store');
    const id = store.upsertRestaurant({
      external_id: 'wy_wda_test-cafe-1-main-st-lusk', name: 'TEST CAFE', address: '1 MAIN ST', city: 'Lusk',
      state: 'WY', zip_code: '82225', latitude: 43, longitude: -107.55, source: 'wy_wda', geo_precision: null,
    });
    store.upsertInspection(id, { date: '2025-10-23', score: null, compliance: 'in', violationCount: 0 });
    store.upsertInspection(id, { date: '2026-11-19', score: null, compliance: 'out', violationCount: 2 });
    store.save();

    const detail = read(`r/${id}.json`);
    expect(detail.latest_compliance).toBe('out');
    expect(detail.latest_score).toBeNull();
    expect(detail.inspections.map((i: { date: string; compliance: string }) => [i.date, i.compliance])).toEqual([
      ['2026-11-19', 'out'],
      ['2025-10-23', 'in'],
    ]);
    const row = read('index.json').restaurants.find((r: { id: string }) => r.id === id);
    expect(row.latest_compliance).toBe('out');
  });

  it('a later sync without a compliance value does not erase a stored one', async () => {
    const { store } = await import('../store');
    const id = 'wy_wda_test-cafe-1-main-st-lusk';
    store.upsertInspection(id, { date: '2026-11-19', score: null });
    store.save();
    expect(read(`r/${id}.json`).inspections[0].compliance).toBe('out');
  });

  it('SD records gain no compliance keys at all', async () => {
    const { store } = await import('../store');
    const id = store.upsertRestaurant({
      external_id: 'sd_doh_test-diner-2-main-st-pierre', name: 'TEST DINER', address: '2 MAIN ST', city: 'Pierre',
      state: 'SD', latitude: 44.37, longitude: -100.35, source: 'sd_doh',
    });
    store.upsertInspection(id, { date: '2026-10-01', score: 96, grade: 'A', compliance: null });
    store.save();
    const detail = read(`r/${id}.json`);
    expect('latest_compliance' in detail).toBe(false);
    expect('compliance' in detail.inspections[0]).toBe(false);
  });

  it('remembers a food / non-food classification across saves', async () => {
    const { store } = await import('../store');
    expect(store.getClassification('wy_wda_some-pool')).toBeUndefined();
    store.setClassification('wy_wda_some-pool', { kind: 'non-food', title: 'Aquatic Facility Inspection Report' });
    store.save();
    expect(existsSync(path.join(DATA_DIR, 'classification-cache.json'))).toBe(true);
    expect(read('classification-cache.json')['wy_wda_some-pool']).toEqual({
      kind: 'non-food',
      title: 'Aquatic Facility Inspection Report',
    });
    expect(store.getClassification('wy_wda_some-pool')?.kind).toBe('non-food');
  });

  it('two same-day results: out is kept, and a zero from the in-compliance one never stands for the day', async () => {
    const { store } = await import('../store');
    const mk = (slug: string) =>
      store.upsertRestaurant({
        external_id: 'wy_wda_' + slug, name: slug, address: '1 MAIN ST', city: 'Lusk',
        state: 'WY', latitude: 43, longitude: -107.55, source: 'wy_wda', geo_precision: null,
      });
    // Out (count unknown) first, then the in-compliance record with zero
    const a = mk('same-day-a');
    store.upsertInspection(a, { date: '2025-10-09', score: null, compliance: 'out', violationCount: null });
    store.upsertInspection(a, { date: '2025-10-09', score: null, compliance: 'in', violationCount: 0 });
    // In with zero first, then the out record
    const b = mk('same-day-b');
    store.upsertInspection(b, { date: '2025-10-09', score: null, compliance: 'in', violationCount: 0 });
    store.upsertInspection(b, { date: '2025-10-09', score: null, compliance: 'out', violationCount: null });
    // Out with a printed count, then an in-compliance history row with no count
    const c = mk('same-day-c');
    store.upsertInspection(c, { date: '2025-10-09', score: null, compliance: 'out', violationCount: 1 });
    store.upsertInspection(c, { date: '2025-10-09', score: null, compliance: 'in', violationCount: null });
    store.save();
    for (const id of [a, b]) {
      const i = read(`r/${id}.json`).inspections[0];
      expect([i.compliance, i.violation_count]).toEqual(['out', null]);
    }
    const i = read(`r/${c}.json`).inspections[0];
    expect([i.compliance, i.violation_count]).toEqual(['out', 1]);
  });
});
