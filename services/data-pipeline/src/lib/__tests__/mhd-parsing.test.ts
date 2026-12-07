import { describe, expect, it } from 'vitest';
import { isMhdDetailPage, parseMhdDetail, parseMhdList, splitWindow } from '../mhd-parsing';

const row = {
  nick: 'clchd', inspectionID: 'E51D02F5', inspectionDate: '2026-12-04T00:00:00.000Z', score: 0, purpose: 'Routine',
  comments: ' ok ', establishmentName: 'Hong Kong Restaurant Inc', addressLine1: '3806 Dell Range Blvd', addressLine2: '',
  city: 'Cheyenne', state: 'WY', zip: '82009', permitID: '04DAFD07', permitType: 'Full Service', programName: 'Food',
};

describe('local-department list', () => {
  it('reads inspection rows', () => {
    expect(parseMhdList(JSON.stringify([row]))).toEqual({
      rows: [{
        inspectionID: 'E51D02F5', permitID: '04DAFD07', establishmentName: 'Hong Kong Restaurant Inc',
        address: '3806 Dell Range Blvd', city: 'Cheyenne', zip: '82009', date: '2026-12-04', purpose: 'Routine',
        permitType: 'Full Service', programName: 'Food', comments: 'ok',
      }],
    });
  });
  it('an empty array is an empty list', () => {
    expect(parseMhdList('[]')).toEqual({ rows: [] });
  });
  it('an error object, a captcha page or a broken row is a failure, never an empty list', () => {
    expect(parseMhdList('{"err":true,"msg":"bad request"}')).toEqual({ problem: 'the list request was refused: bad request' });
    expect(parseMhdList('<html><div class="captcha-overlay">reCAPTCHA</div></html>')).toEqual({ problem: 'the site answered with a captcha page' });
    expect(parseMhdList('<html>Service unavailable</html>')).toEqual({ problem: 'the list response was not JSON' });
    expect(parseMhdList(JSON.stringify([{ ...row, inspectionDate: '' }]))).toEqual({ problem: 'a list row is missing its id, name or date' });
  });
});

const item = (mark: string, title: string) =>
  `<div class="inspection-line-item-detail w-row"> <div class="w-col w-col-1"><span class="${mark === 'OUT' ? 'out' : 'in'}-label w-button" style="cursor: default;">${mark}</span></div> <div class="w-col w-col-9"> <div class="text-block-11">${title}</div> </div></div>`;
const page = (obs: string, items: string) =>
  `<div class="section"> <h3 class="observations-header">Observations &amp; Corrective Actions</h3> <p class="observations-text">${obs}</p> </div>${items}`;

describe('local-department inspection detail', () => {
  it('a violation is a checklist item marked OUT, described by its numbered observation', () => {
    const html = page(
      ' 08: 8.56 Automatic soap dispenser inoperable.<br />Corrective Actions: Soap bottle was obtained during inspection. <br /><br />999: 999 Facility was clean. <br /><br /> ',
      item('IN', '01 Person in charge present') + item('OUT', '08 Hand washing sinks properly supplied and accessible ') + item('N/O', '07 Minimize bare hand contact') + item('OUT', '999 General Comments')
    );
    expect(parseMhdDetail(html)).toEqual({
      violations: [{
        code: '08',
        description: 'Hand washing sinks properly supplied and accessible — 8.56 Automatic soap dispenser inoperable. Corrective Actions: Soap bottle was obtained during inspection.',
        corrected: true,
      }],
      generalComment: 'Facility was clean.',
    });
  });
  it('a checklist with nothing marked OUT has no violations', () => {
    expect(parseMhdDetail(page(' ', item('IN', '01 Person in charge present'))).violations).toEqual([]);
  });
  it('with no marked checklist (Teton), each numbered observation is a violation', () => {
    const html = page('21: 3.61 Foods not date marked.<br /><br />35: 4.1 Shaker not labeled.', item('', ' '));
    expect(parseMhdDetail(html).violations).toEqual([
      { code: '21', description: '3.61 Foods not date marked.', corrected: false },
      { code: '35', description: '4.1 Shaker not labeled.', corrected: false },
    ]);
    expect(parseMhdDetail(page(' ', item('', ' '))).violations).toEqual([]);
  });
  it('recognizes a detail page', () => {
    expect(isMhdDetailPage(page('', ''))).toBe(true);
    expect(isMhdDetailPage('<html>Access denied</html>')).toBe(false);
  });
});

describe('window splitting', () => {
  it('halves a window and refuses a single day', () => {
    expect(splitWindow('2026-11-01', '2026-11-08')).toEqual([['2026-11-01', '2026-11-04'], ['2026-11-05', '2026-11-08']]);
    expect(splitWindow('2026-11-01', '2026-11-02')).toEqual([['2026-11-01', '2026-11-01'], ['2026-11-02', '2026-11-02']]);
    expect(splitWindow('2026-11-01', '2026-11-01')).toBeNull();
  });
});
