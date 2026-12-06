import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'dinesafe-classifier-'));
process.env.DATA_DIR = DATA_DIR;

// The stubbed "PDF" bytes are the report text itself
vi.mock('../../sources/report-classifier', async (original) => ({
  ...(await original<typeof import('../../sources/report-classifier')>()),
  reportText: async (buf: Buffer) => buf.toString(),
}));

const FOOD = '\n\nRetail Food Inspection Report\n(*) = Corrected on site during inspection (COS)\nEst. Type: Food ServiceRisk Category: Low';
const POOL = '\nAquatic Facility Inspection Report\nEstablishment: 20311 PIONEER COURT POOL';

describe('classifyReportText', () => {
  it('a retail food report is food', async () => {
    const { classifyReportText } = await import('../../sources/report-classifier');
    expect(classifyReportText(FOOD)).toEqual({ kind: 'food', title: 'Retail Food Inspection Report' });
  });
  it('a report with another title is non-food, and the title is kept', async () => {
    const { classifyReportText } = await import('../../sources/report-classifier');
    expect(classifyReportText(POOL)).toEqual({ kind: 'non-food', title: 'Aquatic Facility Inspection Report' });
  });
  it('a food establishment type counts only when the title names no program', async () => {
    const { classifyReportText } = await import('../../sources/report-classifier');
    expect(classifyReportText('Establishment Summary\nEst. Type: Food Service')?.kind).toBe('food');
  });
  it("a hotel's pool report is non-food even though the hotel's type is Food Service", async () => {
    const { classifyReportText } = await import('../../sources/report-classifier');
    expect(classifyReportText('Aquatic Facilities Inspection Report\nEst. Type: Food Service')).toEqual({
      kind: 'non-food',
      title: 'Aquatic Facilities Inspection Report',
    });
  });
  it('no readable text is unknown, not non-food', async () => {
    const { classifyReportText } = await import('../../sources/report-classifier');
    expect(classifyReportText('')).toBeNull();
    expect(classifyReportText('  \n \n')).toBeNull();
  });
});

describe('classification during a Wyoming sync', () => {
  beforeAll(() => {
    vi.stubGlobal('setTimeout', (fn: () => void) => {
      queueMicrotask(fn);
      return 0;
    });
  });
  afterAll(() => vi.unstubAllGlobals());

  const est = (name: string, reportButtonId: string | null) => ({
    name,
    address: '1 MAIN ST',
    city: 'Lusk',
    zip: '82225',
    phone: null,
    inspectionDate: '11/19/2026',
    inspectionType: 'Routine',
    score: null,
    compliance: 'in' as const,
    violationCount: 0,
    reportButtonId,
    violationsLinkId: 'v',
    pastInspectionsLinkId: null,
  });

  async function setUp() {
    const { SafeFoodPortalSource } = await import('../../sources/safefood-portal');
    const { WY_PORTAL } = await import('../../sources/portal-configs');
    const { store } = await import('../store');
    const source = new SafeFoodPortalSource({ mode: 'full', counties: ['Niobrara'] }, WY_PORTAL);
    const s = source as unknown as {
      page: unknown;
      failedRecords: string[];
      fetchPdfViaPostback(id: string): Promise<unknown>;
      processEstablishment(e: unknown, county: string): Promise<void>;
    };
    s.page = {};
    const fetched: string[] = [];
    s.fetchPdfViaPostback = async (id: string) => {
      fetched.push(id);
      if (id === 'food') return { kind: 'pdf', buffer: Buffer.from(FOOD) };
      if (id === 'pool') return { kind: 'pdf', buffer: Buffer.from(POOL) };
      if (id === 'blank') return { kind: 'pdf', buffer: Buffer.from('   ') };
      if (id === 'none') return { kind: 'not-offered' };
      return { kind: 'failed', reason: 'report request returned HTTP 500' };
    };
    return { source, s, store, fetched };
  }
  const file = (id: string) => path.join(DATA_DIR, 'r', id + '.json');

  it('a food establishment is stored and remembered as food', async () => {
    const { s, store, fetched } = await setUp();
    await s.processEstablishment(est('FOOD PLACE', 'food'), 'Niobrara');
    await s.processEstablishment(est('FOOD PLACE', 'food'), 'Niobrara'); // second pass: no second download
    store.save();
    expect(existsSync(file('wy_wda_food-place-1-main-st-lusk'))).toBe(true);
    expect(store.getClassification('wy_wda_food-place-1-main-st-lusk')?.kind).toBe('food');
    expect(fetched).toEqual(['food']);
  });

  it('a non-food establishment is never stored, and is not read again', async () => {
    const { s, store, fetched } = await setUp();
    await s.processEstablishment(est('TOWN POOL', 'pool'), 'Niobrara');
    await s.processEstablishment(est('TOWN POOL', 'pool'), 'Niobrara');
    store.save();
    expect(existsSync(file('wy_wda_town-pool-1-main-st-lusk'))).toBe(false);
    expect(store.getClassification('wy_wda_town-pool-1-main-st-lusk')).toEqual({
      kind: 'non-food',
      title: 'Aquatic Facility Inspection Report',
    });
    expect(fetched).toEqual(['pool']);
    expect(s.failedRecords).toEqual([]);
  });

  it('a report that cannot be fetched or read holds the record back and makes the run partial', async () => {
    const { source, s, store } = await setUp();
    await s.processEstablishment(est('BROKEN ONE', 'error'), 'Niobrara');
    await s.processEstablishment(est('BLANK ONE', 'blank'), 'Niobrara');
    store.save();
    expect(existsSync(file('wy_wda_broken-one-1-main-st-lusk'))).toBe(false);
    expect(existsSync(file('wy_wda_blank-one-1-main-st-lusk'))).toBe(false);
    expect(s.failedRecords).toEqual(['BROKEN ONE (classification)', 'BLANK ONE (classification)']);
    expect(source.getStats().heldBack).toBe(2);
  });

  it('a record with no report on offer is held back without failing the run', async () => {
    const { source, s, store } = await setUp();
    await s.processEstablishment(est('NO BUTTON', null), 'Niobrara');
    await s.processEstablishment(est('NOT OFFERED', 'none'), 'Niobrara');
    store.save();
    expect(existsSync(file('wy_wda_no-button-1-main-st-lusk'))).toBe(false);
    expect(existsSync(file('wy_wda_not-offered-1-main-st-lusk'))).toBe(false);
    expect(s.failedRecords).toEqual([]);
    expect(source.getStats().heldBack).toBe(2);
  });
});
