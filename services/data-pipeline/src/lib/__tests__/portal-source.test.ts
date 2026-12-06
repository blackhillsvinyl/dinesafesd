import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'dinesafe-portal-source-'));
process.env.DATA_DIR = DATA_DIR;

const COUNTY_SELECT = '#MainContent_wucStateCountiesFS_ddlCounty';

/** A page stub that records what the source selected and typed. */
function stubPage() {
  const selected: string[] = [];
  const typed: string[] = [];
  const visited: string[] = [];
  return {
    selected,
    typed,
    visited,
    goto: async (url: string) => {
      visited.push(url);
      return null;
    },
    // County lookup gets (selector, countyName); everything else answers false
    evaluate: async (_fn: unknown, ...args: unknown[]) => (args[0] === COUNTY_SELECT ? '3279' : false),
    select: async (selector: string) => {
      selected.push(selector);
      return [];
    },
    type: async (_selector: string, value: string) => {
      typed.push(value);
    },
    click: async () => undefined,
    waitForNavigation: async () => null,
    waitForFunction: async () => null,
    $: async () => ({}),
  };
}

const wyEstablishment = {
  name: 'BLOOMERS, LLC',
  address: '224 S Main ST',
  city: 'Lusk',
  zip: '82225',
  phone: '307-334-4104',
  inspectionDate: '11/19/2026',
  inspectionType: 'Routine',
  score: null,
  compliance: 'in' as const,
  violationCount: 0,
  reportButtonId: null,
  violationsLinkId: 'MainContent_gvInspections_lnkViolations_0',
  pastInspectionsLinkId: null,
};

describe('config-driven portal source', () => {
  beforeAll(() => {
    vi.stubGlobal('setTimeout', (fn: () => void) => {
      queueMicrotask(fn);
      return 0;
    });
  });
  afterAll(() => vi.unstubAllGlobals());

  it('SDDOHSource still builds sd_doh ids', async () => {
    const { SDDOHSource } = await import('../../sources/sd-doh');
    const probe = new SDDOHSource({ mode: 'full' }) as unknown as { generateExternalId(e: unknown): string };
    expect(probe.generateExternalId({ name: 'GOOD CAFE', address: '1 MAIN ST', city: 'Pierre' })).toBe(
      'sd_doh_good-cafe-1-main-st-pierre'
    );
  });

  it('SD searches its own portal and selects the Food classification', async () => {
    const { SDDOHSource } = await import('../../sources/sd-doh');
    const source = new SDDOHSource({ mode: 'full', counties: ['Hughes'] });
    const s = source as unknown as Record<string, unknown>;
    const page = stubPage();
    s.page = page;
    s.extractEstablishments = async () => [];
    s.goToNextPage = async () => false;
    await source.syncAll();
    expect(page.visited[0]).toContain('sddoh.safefoodinspection.com');
    expect(page.selected).toContain('#MainContent_ddlClassification');
  });

  it('Wyoming searches its own portal and never touches the classification dropdown', async () => {
    const { SafeFoodPortalSource } = await import('../../sources/safefood-portal');
    const { WY_PORTAL } = await import('../../sources/portal-configs');
    const source = new SafeFoodPortalSource(
      { mode: 'incremental', counties: ['Niobrara'], dateRange: { start: new Date(2026, 10, 28), end: new Date(2026, 11, 5) } },
      WY_PORTAL
    );
    const s = source as unknown as Record<string, unknown>;
    const page = stubPage();
    s.page = page;
    s.extractEstablishments = async () => [];
    s.goToNextPage = async () => false;
    const failed = await source.syncAll();
    expect(failed).toEqual({ failedCounties: [], failedRecords: [] });
    expect(page.visited[0]).toContain('wda.safefoodinspection.com');
    expect(page.selected).toEqual([COUNTY_SELECT]);
    expect(page.typed).toEqual(['11/28/2026', '12/5/2026']);
  });

  it('a Wyoming establishment is stored with its compliance result, at its town, with no pin', async () => {
    const { SafeFoodPortalSource } = await import('../../sources/safefood-portal');
    const { WY_PORTAL } = await import('../../sources/portal-configs');
    const { store } = await import('../store');
    const source = new SafeFoodPortalSource({ mode: 'full', counties: ['Niobrara'] }, { ...WY_PORTAL, classifyFromReport: false });
    const s = source as unknown as { page: unknown; processEstablishment(e: unknown, county: string): Promise<void> };
    s.page = stubPage();
    await s.processEstablishment(wyEstablishment, 'Niobrara');
    store.save();

    const saved = JSON.parse(readFileSync(path.join(DATA_DIR, 'r/wy_wda_bloomers-llc-224-s-main-st-lusk.json'), 'utf8'));
    expect(saved.state).toBe('WY');
    expect(saved.source).toBe('wy_wda');
    expect(saved.zip_code).toBe('82225');
    expect(saved.phone).toBe('307-334-4104');
    expect(saved.address).toBe('224 S Main ST');
    // At its town, with no pin: 'city' precision is never mapped
    expect(saved.geo_precision).toBe('city');
    expect(saved.city).toBe('Lusk');
    expect(Math.abs(saved.latitude - 42.76)).toBeLessThan(0.05);
    expect(Math.abs(saved.longitude + 104.45)).toBeLessThan(0.05);
    expect(saved.latest_score).toBeNull();
    expect(saved.latest_compliance).toBe('in');
    expect(saved.inspections[0]).toMatchObject({
      date: '2026-11-19',
      score: null,
      grade: null,
      compliance: 'in',
      violation_count: 0,
      inspection_type: 'Routine',
    });
  });

  it('Wyoming full history walks one-year windows from this year back to 2015', async () => {
    const { SafeFoodPortalSource } = await import('../../sources/safefood-portal');
    const { WY_PORTAL } = await import('../../sources/portal-configs');
    const source = new SafeFoodPortalSource({ mode: 'full', counties: ['Niobrara'] }, WY_PORTAL);
    const s = source as unknown as Record<string, unknown>;
    const page = stubPage();
    s.page = page;
    s.extractEstablishments = async () => [];
    s.goToNextPage = async () => false;
    const failed = await source.syncAll();

    const thisYear = new Date().getFullYear();
    const years = thisYear - 2015 + 1;
    expect(failed.failedCounties).toEqual([]);
    expect(page.typed).toHaveLength(years * 2); // a start and an end date per window
    expect(page.typed[0]).toBe(`1/1/${thisYear}`); // newest first
    expect(page.typed[page.typed.length - 2]).toBe('1/1/2015');
    expect(page.typed[page.typed.length - 1]).toBe('12/31/2015');
  });

  it('SD full history is still one search with no dates', async () => {
    const { SDDOHSource } = await import('../../sources/sd-doh');
    const source = new SDDOHSource({ mode: 'full', counties: ['Hughes'] });
    const s = source as unknown as Record<string, unknown>;
    const page = stubPage();
    s.page = page;
    s.extractEstablishments = async () => [];
    s.goToNextPage = async () => false;
    await source.syncAll();
    expect(page.typed).toEqual([]);
    expect(page.visited).toHaveLength(1);
  });

  it('reading fewer establishments than the portal reports fails the county', async () => {
    const { SDDOHSource } = await import('../../sources/sd-doh');
    const source = new SDDOHSource({ mode: 'full', counties: ['Jones'] });
    const s = source as unknown as Record<string, unknown>;
    const page = stubPage();
    // The results panel states nine records...
    // (the panel is consulted twice per search: "no records?" then its text)
    let panelReads = 0;
    page.evaluate = async (_fn: unknown, ...args: unknown[]) => {
      if (args[0] === COUNTY_SELECT) return '3279';
      if (args[0] === '#MainContent_pnlResults') return ++panelReads % 2 === 0 ? '9 record(s) found.' : false;
      return false;
    };
    s.page = page;
    // ...but only two rows were in the document when it was read
    s.extractEstablishments = async () => [wyEstablishment, wyEstablishment];
    s.processEstablishment = async () => undefined;
    s.goToNextPage = async () => false;
    const failed = await source.syncAll();
    expect(failed.failedCounties).toEqual(['Jones']);
  });

  it('an establishment listed in several year windows is read once, from the newest', async () => {
    const { SafeFoodPortalSource } = await import('../../sources/safefood-portal');
    const { WY_PORTAL } = await import('../../sources/portal-configs');
    const source = new SafeFoodPortalSource({ mode: 'full', counties: ['Niobrara'] }, WY_PORTAL);
    const s = source as unknown as Record<string, unknown>;
    s.page = stubPage();
    let window = 0;
    s.extractEstablishments = async () => {
      window++;
      // The same place every year, with that year's inspection; one more place appears in the third window
      const rows = [{ ...wyEstablishment, inspectionDate: `11/19/${2027 - window}` }];
      if (window === 3) rows.push({ ...wyEstablishment, name: 'CLOSED CAFE', inspectionDate: '05/01/2024' });
      return rows;
    };
    s.goToNextPage = async () => false;
    const processed: string[] = [];
    s.processEstablishment = async (e: { name: string; inspectionDate: string }) => {
      processed.push(e.name + ' ' + e.inspectionDate);
    };
    await source.syncAll();
    expect(processed).toEqual(['BLOOMERS, LLC 11/19/2026', 'CLOSED CAFE 05/01/2024']);
  });

  it('SD: a score-100 row with an empty violations link is zero violations; a lower score stays unknown', async () => {
    const { SDDOHSource } = await import('../../sources/sd-doh');
    const source = new SDDOHSource({ mode: 'full', counties: ['Jones'] });
    const s = source as unknown as { page: unknown; extractEstablishments(): Promise<Array<{ name: string; score: number | null; violationCount: number | null }>> };
    const row = (name: string, resultText: string, violationsText: string) => ({
      name, addressText: '301 W 5th ST  Murdo, SD 57559', phone: null, inspectionDate: '07/29/2026', inspectionType: 'Routine',
      resultText, violationsText, reportButtonId: null, violationsLinkId: 'v', pastInspectionsLinkId: null,
    });
    s.page = { evaluate: async () => [row('CLEAN CAFE', '100', ''), row('ODD CAFE', '98', ''), row('BUSY CAFE', '91', 'Violation(s) 6')] };
    const rows = await s.extractEstablishments();
    expect(rows.map((r) => [r.name, r.score, r.violationCount])).toEqual([
      ['CLEAN CAFE', 100, 0],
      ['ODD CAFE', 98, null],
      ['BUSY CAFE', 91, 6],
    ]);
  });
});
