import { describe, expect, it } from 'vitest';
import {
  SD_COVERAGE,
  TWO_STATE_COVERAGE,
  WYOMING_ON_MAIN_SITE,
  WY_COVERAGE,
  coverageFor,
  inScope,
  isWyomingRecord,
  scopeCopy,
  scopeIndex,
  scopeOfPath,
  scopePath,
  scopeFeatures,
  sourceInScope,
} from '../scope';
import type { Coverage } from '../scope';
import { row, wyRow } from './fixtures';
import type { RestaurantIndex } from '../../types';

const sd = row();
const sweeps = row({ id: 'sf_sweeps_1', source: 'sf_sweeps', city: 'Sioux Falls' });
const wy = wyRow();
const laramie = wyRow({ id: 'wy_laramie_county_co211202', source: 'wy_laramie_county', city: 'Cheyenne', latest_compliance: null });

describe('the switch', () => {
  it('keeps Wyoming off the main site for now', () => {
    expect(WYOMING_ON_MAIN_SITE).toBe(false);
  });
});

describe('which records belong to which scope', () => {
  it('recognizes Wyoming records by state, and by source when the state is missing', () => {
    expect(isWyomingRecord(wy)).toBe(true);
    expect(isWyomingRecord(laramie)).toBe(true);
    expect(isWyomingRecord({ state: '', source: 'wy_teton_county' })).toBe(true);
    expect(isWyomingRecord({ state: 'wy', source: 'x' })).toBe(true);
    expect(isWyomingRecord(sd)).toBe(false);
    expect(isWyomingRecord(sweeps)).toBe(false);
  });

  it('main site, Wyoming concealed: South Dakota only', () => {
    expect(inScope(sd, 'sd', false)).toBe(true);
    expect(inScope(sweeps, 'sd', false)).toBe(true);
    expect(inScope(wy, 'sd', false)).toBe(false);
    expect(inScope(laramie, 'sd', false)).toBe(false);
  });

  it('main site, Wyoming switched on: both states, as before', () => {
    for (const r of [sd, sweeps, wy, laramie]) expect(inScope(r, 'sd', true)).toBe(true);
  });

  it('Wyoming scope: Wyoming only, whatever the switch', () => {
    for (const on of [false, true]) {
      expect(inScope(wy, 'wy', on)).toBe(true);
      expect(inScope(laramie, 'wy', on)).toBe(true);
      expect(inScope(sd, 'wy', on)).toBe(false);
      expect(inScope(sweeps, 'wy', on)).toBe(false);
    }
  });

  it('source-health notices follow the same rule', () => {
    expect(sourceInScope('sd_doh', 'sd', false)).toBe(true);
    expect(sourceInScope('sf_sweeps', 'sd', false)).toBe(true);
    expect(sourceInScope('wy_wda', 'sd', false)).toBe(false);
    expect(sourceInScope('wy_natrona_county', 'sd', false)).toBe(false);
    expect(sourceInScope('wy_wda', 'sd', true)).toBe(true);
    expect(sourceInScope('wy_wda', 'wy', false)).toBe(true);
    expect(sourceInScope('sd_doh', 'wy', false)).toBe(false);
  });

  it('scopes a whole index: rows and source runs', () => {
    const run = { status: 'success' as const, finished_at: '2026-12-01T00:00:00Z', restaurants_upserted: 1, inspections_upserted: 1, error: null };
    const index: RestaurantIndex = {
      updated_at: '2026-12-01T00:00:00Z',
      sources: { sd_doh: run, wy_wda: run },
      restaurants: [sd, wy, sweeps, laramie],
    };
    const main = scopeIndex(index, 'sd', false);
    expect(main.restaurants.map((r) => r.id)).toEqual([sd.id, sweeps.id]);
    expect(Object.keys(main.sources)).toEqual(['sd_doh']);
    expect(main.updated_at).toBe(index.updated_at);
    const w = scopeIndex(index, 'wy', false);
    expect(w.restaurants.map((r) => r.id)).toEqual([wy.id, laramie.id]);
    expect(Object.keys(w.sources)).toEqual(['wy_wda']);
    // Switched on, the main site is the whole index, untouched
    expect(scopeIndex(index, 'sd', true)).toBe(index);
  });
});

describe('scope of a URL path', () => {
  it('is Wyoming under /wy and for Wyoming restaurant pages', () => {
    for (const p of ['/wy', '/wy/', '/wy/search', '/wy/latest', '/r/wy_wda_1-cow-304-fir-st-ten-sleep', '/r/wy_laramie_county_co211202']) {
      expect(scopeOfPath(p), p).toBe('wy');
    }
  });

  it('is the main site everywhere else', () => {
    for (const p of ['/', '/search', '/latest', '/about', '/privacy', '/r/sd_doh_x', '/r/sf_sweeps_715', '/wyoming', '/wyx', '/search/wy']) {
      expect(scopeOfPath(p), p).toBe('sd');
    }
  });

  it('builds in-scope links', () => {
    expect(scopePath('sd', '/')).toBe('/');
    expect(scopePath('sd', '/search')).toBe('/search');
    expect(scopePath('sd', '/search?q=x')).toBe('/search?q=x');
    expect(scopePath('wy', '/')).toBe('/wy');
    expect(scopePath('wy', '/search')).toBe('/wy/search');
    expect(scopePath('wy', '/latest')).toBe('/wy/latest');
    expect(scopePath('wy', '/search?q=x')).toBe('/wy/search?q=x');
  });
});

describe('what each scope shows', () => {
  it('main site, concealed: no Wyoming results, filters or notes; no preview banner', () => {
    expect(scopeFeatures('sd', false)).toEqual({ showsWyoming: false, preview: false, listsUnlocated: false, noindex: false });
  });

  it('main site, switched on: exactly today’s two-state page', () => {
    expect(scopeFeatures('sd', true)).toEqual({ showsWyoming: true, preview: false, listsUnlocated: false, noindex: false });
  });

  it('Wyoming scope: compliance display, preview banner, unlocated places listed, never indexed', () => {
    for (const on of [false, true]) {
      expect(scopeFeatures('wy', on)).toEqual({ showsWyoming: true, preview: true, listsUnlocated: true, noindex: true });
    }
  });
});

describe('map coverage per scope', () => {
  const contains = (box: Coverage['bounds'], lng: number, lat: number) =>
    lng >= box[0][0] && lng <= box[1][0] && lat >= box[0][1] && lat <= box[1][1];

  it('South Dakota box', () => {
    expect(SD_COVERAGE.bounds).toEqual([
      [-104.06, 42.48],
      [-96.44, 45.95],
    ]);
  });

  it('Wyoming box', () => {
    expect(WY_COVERAGE.bounds).toEqual([
      [-111.06, 40.99],
      [-104.05, 45.01],
    ]);
  });

  it('two-state box is unchanged', () => {
    expect(TWO_STATE_COVERAGE).toEqual({
      bounds: [
        [-111.06, 40.99],
        [-96.44, 45.95],
      ],
      maxBounds: [
        [-113.06, 31],
        [-94.44, 56],
      ],
      minZoom: 3.5,
      outOfArea: "You're outside South Dakota and Wyoming — the map stays within the two states.",
    });
  });

  it('picks the box for each scope and switch position', () => {
    expect(coverageFor('sd', false)).toBe(SD_COVERAGE);
    expect(coverageFor('sd', true)).toBe(TWO_STATE_COVERAGE);
    expect(coverageFor('wy', false)).toBe(WY_COVERAGE);
    expect(coverageFor('wy', true)).toBe(WY_COVERAGE);
  });

  for (const [name, c] of [['South Dakota', SD_COVERAGE], ['Wyoming', WY_COVERAGE], ['two-state', TWO_STATE_COVERAGE]] as const) {
    describe(`${name} padding`, () => {
      const [[w, s], [e, n]] = c.bounds;
      const lngSpan = e - w;

      it('pads the outer limit 2° east and west so border towns can be centered', () => {
        expect(c.maxBounds[0][0]).toBeCloseTo(w - 2, 5);
        expect(c.maxBounds[1][0]).toBeCloseTo(e + 2, 5);
      });

      it('is tall enough for a portrait phone to fit the box', () => {
        // Same ratio the two-state limit uses: about 1.7° of latitude per
        // degree of box longitude (22° shown for 14.62° fitted, plus margin).
        expect(c.maxBounds[1][1] - c.maxBounds[0][1]).toBeGreaterThanOrEqual(1.7 * lngSpan);
        expect(c.maxBounds[0][1]).toBeLessThan(s);
        expect(c.maxBounds[1][1]).toBeGreaterThan(n);
      });

      it('lets a 320px-wide screen zoom out far enough to fit the box', () => {
        const fitZoom = Math.log2((360 * 280) / (512 * lngSpan));
        expect(c.minZoom).toBeLessThanOrEqual(fitZoom);
        expect(c.minZoom).toBeGreaterThan(fitZoom - 1);
      });
    });
  }

  it('South Dakota box holds South Dakota towns and no Wyoming ones', () => {
    for (const [lng, lat] of [[-96.73, 43.55], [-103.23, 44.08], [-96.48, 42.53], [-103.83, 44.67]]) {
      expect(contains(SD_COVERAGE.bounds, lng, lat)).toBe(true);
    }
    for (const [lng, lat] of [[-104.82, 41.14], [-105.5, 44.29], [-110.76, 43.48]]) {
      expect(contains(SD_COVERAGE.bounds, lng, lat)).toBe(false); // Cheyenne, Gillette, Jackson
    }
  });

  it('Wyoming box holds Wyoming towns and no South Dakota ones', () => {
    for (const [lng, lat] of [[-104.82, 41.14], [-105.5, 44.29], [-110.76, 43.48], [-110.96, 41.27], [-104.45, 42.76]]) {
      expect(contains(WY_COVERAGE.bounds, lng, lat)).toBe(true);
    }
    for (const [lng, lat] of [[-96.73, 43.55], [-103.23, 44.08]]) {
      expect(contains(WY_COVERAGE.bounds, lng, lat)).toBe(false);
    }
  });

  it('names the right area when someone is outside it', () => {
    expect(SD_COVERAGE.outOfArea).toBe("You're outside South Dakota — the map stays within the state.");
    expect(WY_COVERAGE.outOfArea).toBe("You're outside Wyoming — the map stays within the state.");
  });
});

describe('copy per scope', () => {
  it('main site, concealed: South Dakota only, the wording used before Wyoming', () => {
    const c = scopeCopy('sd', false);
    expect(c.region).toBe('South Dakota');
    expect(c.homeIntro).toBe(
      'South Dakota restaurant health inspections. Search official scores, violations, and inspection history. Free—no account needed.'
    );
    expect(c.homeTitle).toBe('DineSafeSD — South Dakota Restaurant Health Inspections');
    expect(c.mapHeading).toBe('South Dakota restaurant health inspection map');
    expect(c.mapLabel).toBe('Map of South Dakota restaurants. Arrow keys pan, plus and minus zoom.');
    expect(c.manifestDescription).toBe('Restaurant health inspection scores across South Dakota.');
    expect(JSON.stringify(c)).not.toMatch(/Wyoming/);
  });

  it('main site, switched on: today’s two-state wording', () => {
    const c = scopeCopy('sd', true);
    expect(c.region).toBe('South Dakota and Wyoming');
    expect(c.homeIntro).toBe(
      'South Dakota and Wyoming restaurant health inspections. Search official scores, compliance results, violations, and inspection history. Free—no account needed.'
    );
    expect(c.homeTitle).toBe('DineSafeSD — South Dakota and Wyoming Restaurant Health Inspections');
    expect(c.mapHeading).toBe('South Dakota and Wyoming restaurant health inspection map');
    expect(c.mapLabel).toBe('Map of South Dakota and Wyoming restaurants. Arrow keys pan, plus and minus zoom.');
    expect(c.manifestDescription).toBe('Restaurant health inspection results across South Dakota and Wyoming.');
  });

  it('Wyoming scope: Wyoming wording, with the preview banner', () => {
    const c = scopeCopy('wy', false);
    expect(c.region).toBe('Wyoming');
    expect(c.homeIntro).toMatch(/^Wyoming restaurant health inspections\./);
    expect(c.mapLabel).toBe('Map of Wyoming restaurants. Arrow keys pan, plus and minus zoom.');
    expect(c.banner).toEqual({
      lead: 'Preview of Wyoming coverage.',
      text: 'Places without a verified location are listed but not yet on the map.',
    });
    expect(JSON.stringify(c)).not.toMatch(/South Dakota/);
  });

  it('only the Wyoming scope has a banner', () => {
    expect(scopeCopy('sd', false).banner).toBeNull();
    expect(scopeCopy('sd', true).banner).toBeNull();
  });
});
