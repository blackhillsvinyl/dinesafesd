import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'dinesafe-mhd-'));
process.env.DATA_DIR = DATA_DIR;

const dept = { sourceId: 'wy_laramie_county', slug: 'cheyenne-laramie', agency: 'Cheyenne-Laramie County Health Department' };
let n = 0;
const row = (over: Record<string, unknown> = {}) => {
  n++;
  return {
    inspectionID: 'INSP-' + n, permitID: 'PERMIT-' + n, inspectionDate: '2026-12-04T00:00:00.000Z', purpose: 'Routine',
    comments: '', establishmentName: 'Cafe ' + n, addressLine1: n + ' Main St', addressLine2: '', city: 'Cheyenne', state: 'WY',
    zip: '82001', permitType: 'Full Service', programName: 'Food', ...over,
  };
};
const detail = (items: string) =>
  `<h3 class="observations-header">Observations &amp; Corrective Actions</h3> <p class="observations-text"> 08: 8.56 Soap missing.<br /><br /> </p>${items}`;
const item = (mark: string, title: string) =>
  `<div class="inspection-line-item-detail w-row"> <div class="w-col w-col-1"><span class="x-label w-button" style="cursor: default;">${mark}</span></div> <div class="w-col w-col-9"> <div class="text-block-11">${title}</div> </div></div>`;

function fakeHttp(pages: (body: { data: { filters: { date: string }; start: number } }) => unknown, details: (url: string) => string) {
  const posts: Array<{ date: string; start: number }> = [];
  const gets: string[] = [];
  return {
    posts,
    gets,
    http: {
      post: async (body: string) => {
        const b = JSON.parse(body);
        posts.push({ date: b.data.filters.date, start: b.data.start });
        const out = pages(b);
        return typeof out === 'string' ? out : JSON.stringify(out);
      },
      get: async (url: string) => {
        gets.push(url);
        return details(url);
      },
      pause: async () => undefined,
    },
  };
}
const read = (id: string) => JSON.parse(readFileSync(path.join(DATA_DIR, 'r', id + '.json'), 'utf8'));
const today = new Date('2026-12-05T12:00:00Z');

describe('local health department source', () => {
  it('daily run reads the last 7 days, keeps Food only, and stores violations from the detail page', async () => {
    const { MyHealthDepartmentSource } = await import('../../sources/my-health-department');
    const { store } = await import('../store');
    const food = row({ establishmentName: 'Hong Kong Restaurant Inc', permitID: 'AAA-1' });
    const pool = row({ programName: 'Recreational Water', permitID: 'POOL-1' });
    const f = fakeHttp(() => [food, pool], () => detail(item('IN', '01 Person in charge') + item('OUT', '08 Hand washing sinks supplied')));
    const source = new MyHealthDepartmentSource(dept, { full: false, http: f.http, today });
    expect(await source.sync()).toEqual({ failedRecords: [] });
    store.save();

    expect(f.posts).toEqual([{ date: '2026-11-28 to 2026-12-05', start: 0 }]);
    expect(f.gets).toEqual(['https://inspections.myhealthdepartment.com/cheyenne-laramie/inspection/?inspectionID=' + food.inspectionID]);
    const saved = read('wy_laramie_county_aaa-1');
    expect(saved).toMatchObject({ name: 'Hong Kong Restaurant Inc', state: 'WY', source: 'wy_laramie_county', city: 'Cheyenne', zip_code: '82001', geo_precision: 'city', latest_score: null });
    expect(Math.abs(saved.latitude - 41.14)).toBeLessThan(0.1); // at Cheyenne, no pin
    expect(saved.inspections[0]).toMatchObject({ date: '2026-12-04', inspection_type: 'Routine', violation_count: 1, score: null });
    expect(saved.inspections[0].violations).toEqual([
      { code: '08', description: 'Hand washing sinks supplied — 8.56 Soap missing.', severity: 'unclassified', corrected: false },
    ]);
    expect('latest_compliance' in saved).toBe(false); // this platform publishes no In/Out result
    expect(existsSync(path.join(DATA_DIR, 'r', 'wy_laramie_county_pool-1.json'))).toBe(false);
    expect(source.getStats()).toMatchObject({ restaurants: 1, inspections: 1, violations: 1, skippedOtherPrograms: 1 });
  });

  it('details already read are not fetched again on the next run', async () => {
    const { MyHealthDepartmentSource } = await import('../../sources/my-health-department');
    const again = { ...row(), permitID: 'AAA-1', inspectionID: 'whatever' };
    const f = fakeHttp(() => [again], () => detail(''));
    await new MyHealthDepartmentSource(dept, { full: false, http: f.http, today }).sync();
    expect(f.gets).toEqual([]);
  });

  it('an unreadable detail page leaves the count unknown and makes the run partial', async () => {
    const { MyHealthDepartmentSource } = await import('../../sources/my-health-department');
    const { store } = await import('../store');
    const r = row({ establishmentName: 'Blocked Bistro', permitID: 'BBB-1' });
    const f = fakeHttp(() => [r], () => '<html>Access denied</html>');
    const out = await new MyHealthDepartmentSource(dept, { full: false, http: f.http, today }).sync();
    store.save();
    expect(out.failedRecords).toEqual(['Blocked Bistro 2026-12-04 (details)']);
    expect(read('wy_laramie_county_bbb-1').inspections[0].violation_count).toBeNull();
  });

  it('a captcha or refused list is a failure, not an empty department', async () => {
    const { MyHealthDepartmentSource } = await import('../../sources/my-health-department');
    const captcha = fakeHttp(() => '<html><div class="captcha-overlay"></div></html>', () => '');
    await expect(new MyHealthDepartmentSource(dept, { full: false, http: captcha.http, today }).sync()).rejects.toThrow('captcha page');
    const refused = fakeHttp(() => ({ err: true, msg: 'bad request' }), () => '');
    await expect(new MyHealthDepartmentSource(dept, { full: false, http: refused.http, today }).sync()).rejects.toThrow('refused: bad request');
  });

  it('a window with more rows than the list will page through is read in two halves', async () => {
    const { MyHealthDepartmentSource } = await import('../../sources/my-health-department');
    const pool = () => row({ programName: 'Recreational Water' });
    const f = fakeHttp((b) => {
      // The whole week is "too big": every page is full. Each half is small.
      if (b.data.filters.date === '2026-11-28 to 2026-12-05') return Array.from({ length: 25 }, pool);
      return b.data.start === 0 ? [pool()] : [];
    }, () => '');
    await new MyHealthDepartmentSource(dept, { full: false, http: f.http, today }).sync();
    const dates = [...new Set(f.posts.map((p) => p.date))];
    expect(dates).toEqual(['2026-11-28 to 2026-12-05', '2026-12-02 to 2026-12-05', '2026-11-28 to 2026-12-01']);
    expect(f.posts.filter((p) => p.date === dates[0]).map((p) => p.start)).toEqual([0, 25, 50, 75, 100, 125, 150, 175, 200, 225, 250, 275, 300, 325, 350, 375]);
  });

  it('a full run walks back week by week until eight weeks in a row are empty', async () => {
    const { MyHealthDepartmentSource } = await import('../../sources/my-health-department');
    const f = fakeHttp((b) => (b.data.filters.date.startsWith('2026-11-1') ? [row({ programName: 'Childcare' })] : []), () => '');
    await new MyHealthDepartmentSource(dept, { full: true, http: f.http, today }).sync();
    // weeks ending 12-05, 11-28 (empty), 11-21 and 11-14 (rows: start 11-15 and 11-08... ) then eight empty weeks
    expect(f.posts[0].date).toBe('2026-11-29 to 2026-12-05');
    expect(f.posts[1].date).toBe('2026-11-22 to 2026-11-28');
    const withRows = f.posts.filter((p) => p.date.startsWith('2026-11-1')).length;
    const lastWithRows = f.posts.map((p) => p.date.startsWith('2026-11-1')).lastIndexOf(true);
    expect(withRows).toBeGreaterThan(0);
    expect(f.posts.length - 1 - lastWithRows).toBe(8);
  });

  it('a refusal (403) on a detail page stops the whole run instead of carrying on', async () => {
    const { MyHealthDepartmentSource, RefusedError } = await import('../../sources/my-health-department');
    const rows = [row({ permitID: 'R-1' }), row({ permitID: 'R-2' })];
    let gets = 0;
    const http = {
      post: async () => JSON.stringify(rows),
      get: async () => {
        gets++;
        throw new RefusedError('the site refused a page request (HTTP 403)');
      },
      pause: async () => undefined,
    };
    await expect(new MyHealthDepartmentSource(dept, { full: false, http, today }).sync()).rejects.toThrow('HTTP 403');
    expect(gets).toBe(1); // no second request after the refusal
  });
});
