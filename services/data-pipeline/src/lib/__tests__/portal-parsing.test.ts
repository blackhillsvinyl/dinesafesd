import { describe, expect, it } from 'vitest';
import {
  parsePastRow,
  parseRecordTotal,
  resultsShortfall,
  parseResultCell,
  portalExternalId,
  portalViolationCount,
  splitPortalAddress,
  takeState,
  yearWindows,
} from '../portal-parsing';
import { SD_PORTAL, WY_PORTAL, portalForState } from '../../sources/portal-configs';

describe('portal address split', () => {
  it('splits an SD address on the double space before the city', () => {
    expect(splitPortalAddress('501 N  SPLIT ROCK  BLVD  Brandon, SD 57005', 'SD', SD_PORTAL.multiWordCities)).toEqual({
      address: '501 N SPLIT ROCK BLVD',
      city: 'Brandon',
      zip: '57005',
    });
  });

  it('keeps known multi-word SD cities whole', () => {
    expect(splitPortalAddress('123 MAIN ST Rapid City, SD 57701', 'SD', SD_PORTAL.multiWordCities)).toEqual({
      address: '123 MAIN ST',
      city: 'Rapid City',
      zip: '57701',
    });
  });

  it('splits a Wyoming address the same way', () => {
    expect(splitPortalAddress('224 S Main ST  Lusk, WY 82225 ', 'WY', WY_PORTAL.multiWordCities)).toEqual({
      address: '224 S Main ST',
      city: 'Lusk',
      zip: '82225',
    });
  });

  it('collapses doubled spaces inside the street', () => {
    expect(splitPortalAddress('625  S Main ST  Lusk, WY 82225', 'WY', WY_PORTAL.multiWordCities)).toEqual({
      address: '625 S Main ST',
      city: 'Lusk',
      zip: '82225',
    });
  });

  it('keeps a multi-word Wyoming city that follows a double space', () => {
    expect(splitPortalAddress('100 E 3RD ST  Hot Springs, WY 82443', 'WY', WY_PORTAL.multiWordCities).city).toBe('Hot Springs');
  });

  it('leaves the text alone when the state is not in it', () => {
    expect(splitPortalAddress('SOMEWHERE RURAL', 'WY', [])).toEqual({ address: 'SOMEWHERE RURAL', city: '', zip: null });
  });
});

describe('portal result cell', () => {
  it('reads a score', () => {
    expect(parseResultCell(' 96 ', 'score')).toEqual({ score: 96, compliance: null });
  });
  it('an empty or unreadable score is unknown', () => {
    expect(parseResultCell('', 'score')).toEqual({ score: null, compliance: null });
    expect(parseResultCell('n/a', 'score')).toEqual({ score: null, compliance: null });
  });
  it('reads In and Out compliance', () => {
    expect(parseResultCell(' In ', 'compliance')).toEqual({ score: null, compliance: 'in' });
    expect(parseResultCell('Out', 'compliance')).toEqual({ score: null, compliance: 'out' });
  });
  it('anything else in the compliance column is unknown', () => {
    expect(parseResultCell('', 'compliance')).toEqual({ score: null, compliance: null });
    expect(parseResultCell('Pending', 'compliance')).toEqual({ score: null, compliance: null });
  });
});

describe('portal violation count', () => {
  const on = { linkPresent: true, emptyLinkMeansZero: true };
  it('a printed number is the count', () => {
    expect(portalViolationCount('Violation(s) 2', { ...on, clean: false })).toBe(2);
    expect(portalViolationCount('Violation(s) 2', { ...on, clean: true })).toBe(2);
  });
  it('an empty link on a clean row (score 100, or In compliance) is zero', () => {
    expect(portalViolationCount('', { ...on, clean: true })).toBe(0);
  });
  it('an empty link on a row that is not clean is unknown, not zero', () => {
    expect(portalViolationCount('', { ...on, clean: false })).toBeNull();
  });
  it('a missing link is unknown', () => {
    expect(portalViolationCount('', { linkPresent: false, emptyLinkMeansZero: true, clean: true })).toBeNull();
  });
  it('a portal without the empty-link convention never infers zero', () => {
    expect(portalViolationCount('', { linkPresent: true, emptyLinkMeansZero: false, clean: true })).toBeNull();
  });
});

describe('past inspection rows', () => {
  it('SD: date, type, violations text', () => {
    expect(parsePastRow(['10/01/2025', 'Routine', 'Violation(s) 3', ''], 'score')).toEqual({
      date: '10/01/2025',
      type: 'Routine',
      violationCount: 3,
      compliance: null,
    });
  });
  it('Wyoming: an extra compliance column sits before the violations link', () => {
    expect(parsePastRow(['09/03/2026', 'Routine', 'Out', 'Violation(s) 2', ''], 'compliance')).toEqual({
      date: '09/03/2026',
      type: 'Routine',
      violationCount: 2,
      compliance: 'out',
    });
  });
  it('Wyoming: an empty past link is unknown, never zero (the portal prints it empty for every past row)', () => {
    expect(parsePastRow(['10/23/2025', 'Routine', 'In', '', ''], 'compliance')).toEqual({
      date: '10/23/2025',
      type: 'Routine',
      violationCount: null,
      compliance: 'in',
    });
  });
});

describe('external ids', () => {
  it('matches the existing SD construction', () => {
    expect(portalExternalId('sd_doh', "JOE'S CAFE", '1 MAIN ST', 'Pierre')).toBe('sd_doh_joe-s-cafe-1-main-st-pierre');
  });
  it('prefixes Wyoming records with wy_wda', () => {
    expect(portalExternalId('wy_wda', 'BLOOMERS, LLC', '224 S Main ST', 'Lusk')).toBe('wy_wda_bloomers-llc-224-s-main-st-lusk');
  });
});

describe('year windows', () => {
  it('walks newest first and stops the current year at today', () => {
    const w = yearWindows(2024, new Date(2026, 11, 5));
    expect(w.map((x) => [x.start.toDateString(), x.end.toDateString()])).toEqual([
      ['Thu Jan 01 2026', 'Sat Dec 05 2026'],
      ['Wed Jan 01 2025', 'Wed Dec 31 2025'],
      ['Mon Jan 01 2024', 'Tue Dec 31 2024'],
    ]);
  });
});

describe('--state argument', () => {
  it('defaults to sd and leaves other arguments alone', () => {
    expect(takeState(['--full'])).toEqual({ state: 'sd', rest: ['--full'] });
  });
  it('accepts --state=wy and --state wy', () => {
    expect(takeState(['--state=wy', 'Niobrara'])).toEqual({ state: 'wy', rest: ['Niobrara'] });
    expect(takeState(['Niobrara', '--state', 'wy'])).toEqual({ state: 'wy', rest: ['Niobrara'] });
  });
  it('rejects an unknown state', () => {
    expect(() => takeState(['--state=mt'])).toThrow('Unknown state "mt"');
  });
});

describe('portal configs', () => {
  it('SD keeps its 66 counties and the Food filter', () => {
    expect(SD_PORTAL.counties).toHaveLength(66);
    expect(SD_PORTAL.classification).toBe('Food');
    expect(SD_PORTAL.resultColumn).toBe('score');
  });
  it('Wyoming reads 22 counties and skips Sweetwater and UNKNOWN', () => {
    expect(WY_PORTAL.counties).toHaveLength(22);
    expect(WY_PORTAL.counties).not.toContain('Sweetwater');
    expect(WY_PORTAL.counties).not.toContain('UNKNOWN');
    expect(WY_PORTAL.sourceId).toBe('wy_wda');
  });
  it('portalForState picks the config', () => {
    expect(portalForState('wy')).toBe(WY_PORTAL);
    expect(portalForState('sd')).toBe(SD_PORTAL);
  });
});

describe('stated record total', () => {
  it('reads the total the portal prints', () => {
    expect(parseRecordTotal('Name / Address\n...\n9 record(s) found.')).toBe(9);
    expect(parseRecordTotal('1,204 record(s) found.')).toBe(1204);
  });
  it('no total in the text is unknown', () => {
    expect(parseRecordTotal('No records found')).toBeNull();
    expect(parseRecordTotal(null)).toBeNull();
  });
  it('fewer rows than the stated total is a shortfall, never a short list', () => {
    expect(resultsShortfall(9, 2)).toBe('the portal reported 9 record(s) but 2 were read');
    expect(resultsShortfall(9, 9)).toBeNull();
    expect(resultsShortfall(null, 2)).toBeNull();
  });
});
