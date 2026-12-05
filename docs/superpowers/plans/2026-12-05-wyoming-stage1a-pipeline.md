# Wyoming Stage 1a: Shared Portal Source and Wyoming State Data — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read the Wyoming Department of Agriculture inspection portal through the same code path as the South Dakota portal, with the same partial-run and saved-progress behavior, and store Wyoming's In/Out compliance result.

**Architecture:** `sources/sd-doh.ts` becomes `sources/safefood-portal.ts`, a source for the `safefoodinspection.com` platform driven by a `PortalConfig` per state. Page-side code returns raw text; pure functions in `lib/portal-parsing.ts` parse it so the rules are unit-tested. `SDDOHSource` stays as a thin subclass bound to the SD config.

**Tech Stack:** TypeScript (ESM, `tsx`), Puppeteer, `pdf-parse`, Vitest, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-05-wyoming-pipeline-design.md`. Companion plan for the web and map half: `docs/superpowers/plans/2026-12-05-wyoming-stage1b-web-map.md`.

## Global Constraints

- Never use the words "scrape" or "scraper" in code, comments, commits or docs. Use "sync", "source", "read".
- No Claude co-author trailers in commits.
- No Census data or Census geocoder anywhere.
- South Dakota output must not change: SD restaurant files written by the new code are identical to those written by the old code.
- Wyoming source ID is `wy_wda`; state code `WY`; external IDs `wy_wda_<name-address-city slug>`.
- Wyoming violations are always stored with severity `'unclassified'`.
- No computed score for Wyoming. `score` stays `null`.
- Wyoming records get no pin in this stage: `geo_precision: null`, coordinates at the Wyoming center (stage 2 verifies locations).
- An unreadable page, popup or report is a recorded failure (partial run), never "no records" and never zero.
- The store is single-writer: never run two pipeline jobs at once.
- All commands run from the repo root unless a step says otherwise. Tests: `cd services/data-pipeline && npx vitest run <file>`.
- **Do not load Wyoming data into `apps/web/public/data` and do not enable the Wyoming schedule until stage 1b is deployed** (Task 8 is gated on it). Until then every Wyoming run uses a temporary `DATA_DIR`.

## Spec deviations recorded here

- The spec's `PortalConfig` gains six fields the code needs: `multiWordCities`, `center`, `countyCenters`, `locate`, `firstYear`, `emptyViolationsLinkMeansZero`.
- The Wyoming county list is 22 counties, not 23 (the portal lists 24 names; Sweetwater and UNKNOWN are skipped). The spec has been corrected.
- `latest_compliance` and `compliance` are written only when a source publishes them, so SD files stay byte-identical. Readers treat a missing value as null.

## File Structure

| File | Responsibility |
|---|---|
| `services/data-pipeline/src/sources/portal-configs.ts` (new) | `PortalConfig` type, `SD_PORTAL`, `WY_PORTAL`, `portalForState` |
| `services/data-pipeline/src/lib/portal-parsing.ts` (new) | Pure parsing: address split, result cell, past rows, violation count, external ID, year windows, `--state` argument |
| `services/data-pipeline/src/sources/report-classifier.ts` (new) | Read report PDF text; decide food vs non-food |
| `services/data-pipeline/src/sources/safefood-portal.ts` (renamed from `sd-doh.ts`) | The browser-driven portal source, config-driven |
| `services/data-pipeline/src/sources/sd-doh.ts` (new, small) | `SDDOHSource` = portal source bound to `SD_PORTAL` |
| `services/data-pipeline/src/lib/store.ts` (modify) | `compliance`, `latest_compliance`, Wyoming severity, classification cache |
| `services/data-pipeline/src/jobs/{daily-sync,sync-counties,test-sync}.ts` (modify) | `--state` support |
| `.github/workflows/data-pipeline.yml` (modify) | `state` input; later the Wyoming schedule |
| `docs/data-coverage.md` (modify) | Wyoming source and gaps |

---

### Task 1: Portal configs and pure parsing helpers

**Files:**
- Create: `services/data-pipeline/src/sources/portal-configs.ts`
- Create: `services/data-pipeline/src/lib/portal-parsing.ts`
- Test: `services/data-pipeline/src/lib/__tests__/portal-parsing.test.ts`

**Interfaces:**
- Consumes: `parseViolationCount(text): number | null` from `lib/parsing.ts` (exists).
- Produces:
  - `PortalConfig`, `SD_PORTAL`, `WY_PORTAL`, `portalForState(state: 'sd' | 'wy'): PortalConfig`
  - `type Compliance = 'in' | 'out'`
  - `splitPortalAddress(addressText: string, state: string, multiWordCities: string[]): { address: string; city: string; zip: string | null }`
  - `parseResultCell(text: string | null | undefined, column: 'score' | 'compliance'): { score: number | null; compliance: Compliance | null }`
  - `portalViolationCount(text: string, opts: { linkPresent: boolean; compliance: Compliance | null; emptyLinkMeansZero: boolean }): number | null`
  - `parsePastRow(cells: string[], column: 'score' | 'compliance', emptyLinkMeansZero: boolean): { date: string; type: string; violationCount: number | null; compliance: Compliance | null }`
  - `portalExternalId(sourceId: string, name: string, address: string, city: string): string`
  - `yearWindows(firstYear: number, today: Date): Array<{ start: Date; end: Date }>`
  - `takeState(argv: string[]): { state: 'sd' | 'wy'; rest: string[] }`

- [ ] **Step 1: Capture the South Dakota baseline (used in Task 3)**

This must run before any code changes. It reads one small SD county into a throwaway directory.

```bash
mkdir -p /tmp/dinesafe-parity
cd services/data-pipeline && DATA_DIR=/tmp/dinesafe-parity/before npm run sync:counties -- Jones
ls /tmp/dinesafe-parity/before/r | wc -l
```

Expected: the run ends with "Sync completed successfully!" and the count is greater than 0. If it ends with "INCOMPLETE", re-run until it completes; the baseline must be a full read.

- [ ] **Step 2: Write the failing tests**

Create `services/data-pipeline/src/lib/__tests__/portal-parsing.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  parsePastRow,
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
  const wy = { linkPresent: true, emptyLinkMeansZero: true };
  it('a printed number is the count', () => {
    expect(portalViolationCount('Violation(s) 2', { ...wy, compliance: 'out' })).toBe(2);
  });
  it('an empty link on an in-compliance row is zero where the portal works that way', () => {
    expect(portalViolationCount('', { ...wy, compliance: 'in' })).toBe(0);
  });
  it('an empty link on an out-of-compliance row is unknown, not zero', () => {
    expect(portalViolationCount('', { ...wy, compliance: 'out' })).toBeNull();
  });
  it('a missing link is unknown', () => {
    expect(portalViolationCount('', { linkPresent: false, emptyLinkMeansZero: true, compliance: 'in' })).toBeNull();
  });
  it('SD never infers zero from empty text', () => {
    expect(portalViolationCount('', { linkPresent: true, emptyLinkMeansZero: false, compliance: null })).toBeNull();
  });
});

describe('past inspection rows', () => {
  it('SD: date, type, violations text', () => {
    expect(parsePastRow(['10/01/2025', 'Routine', 'Violation(s) 3', ''], 'score', false)).toEqual({
      date: '10/01/2025',
      type: 'Routine',
      violationCount: 3,
      compliance: null,
    });
  });
  it('Wyoming: an extra compliance column sits before the violations link', () => {
    expect(parsePastRow(['10/23/2025', 'Routine', 'In', '', ''], 'compliance', true)).toEqual({
      date: '10/23/2025',
      type: 'Routine',
      violationCount: 0,
      compliance: 'in',
    });
    expect(parsePastRow(['09/03/2026', 'Routine', 'Out', 'Violation(s) 2', ''], 'compliance', true)).toEqual({
      date: '09/03/2026',
      type: 'Routine',
      violationCount: 2,
      compliance: 'out',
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
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd services/data-pipeline && npx vitest run src/lib/__tests__/portal-parsing.test.ts`
Expected: FAIL — cannot resolve `../portal-parsing`.

- [ ] **Step 4: Write `portal-configs.ts`**

Create `services/data-pipeline/src/sources/portal-configs.ts`:

```ts
/**
 * Per-state settings for the safefoodinspection.com public inspection portal.
 * One source (safefood-portal.ts) reads every state through these.
 */
export interface PortalConfig {
  /** Source id recorded on every restaurant and in index.json run records. */
  sourceId: string;
  /** Two-letter state code as the portal prints it in addresses. */
  state: string;
  agency: string;
  searchUrl: string;
  counties: string[];
  /** Value for the classification dropdown; null where the portal has none. */
  classification: string | null;
  /** What the fourth results column holds. */
  resultColumn: 'score' | 'compliance';
  /** The portal errors on a county search with no dates: walk year windows. */
  requireDateRangeWithCounty: boolean;
  /** First year of published history, for the year windows. */
  firstYear: number;
  searchTimeoutMs: number;
  /** No classification filter: decide food vs non-food from the report PDF. */
  classifyFromReport: boolean;
  /**
   * The portal prints the violations link with no text when an in-compliance
   * inspection has none (there is no "Violation(s) 0").
   */
  emptyViolationsLinkMeansZero: boolean;
  /** City names matched before the double-space split. */
  multiWordCities: string[];
  /** How a new record gets coordinates. 'none' = placed later by the geo jobs. */
  locate: 'sd-validated' | 'none';
  /** Fallback coordinates for a record with no verified location. */
  center: { lat: number; lng: number };
  countyCenters: Record<string, { lat: number; lng: number }>;
}

export const SD_PORTAL: PortalConfig = {
  sourceId: 'sd_doh',
  state: 'SD',
  agency: 'South Dakota Department of Health',
  searchUrl: 'https://sddoh.safefoodinspection.com/Inspection/publicinspectionsearch.aspx',
  counties: [
    'Aurora', 'Beadle', 'Bennett', 'Bon Homme', 'Brookings', 'Brown', 'Brule',
    'Buffalo', 'Butte', 'Campbell', 'Charles Mix', 'Clark', 'Clay', 'Codington',
    'Corson', 'Custer', 'Davison', 'Day', 'Deuel', 'Dewey', 'Douglas', 'Edmunds',
    'Fall River', 'Faulk', 'Grant', 'Gregory', 'Haakon', 'Hamlin', 'Hand',
    'Hanson', 'Harding', 'Hughes', 'Hutchinson', 'Hyde', 'Jackson', 'Jerauld',
    'Jones', 'Kingsbury', 'Lake', 'Lawrence', 'Lincoln', 'Lyman', 'Marshall',
    'McCook', 'McPherson', 'Meade', 'Mellette', 'Miner', 'Minnehaha', 'Moody',
    'Oglala Lakota', 'Pennington', 'Perkins', 'Potter', 'Roberts', 'Sanborn',
    'Spink', 'Stanley', 'Sully', 'Todd', 'Tripp', 'Turner', 'Union', 'Walworth',
    'Yankton', 'Ziebach',
  ],
  classification: 'Food',
  resultColumn: 'score',
  requireDateRangeWithCounty: false,
  firstYear: 2015,
  searchTimeoutMs: 120_000,
  classifyFromReport: false,
  emptyViolationsLinkMeansZero: false,
  multiWordCities: [
    'Rapid City', 'Sioux Falls', 'North Sioux City', 'Box Elder',
    'Belle Fourche', 'Hot Springs', 'Fort Pierre', 'Dell Rapids',
    'Black Hawk', 'Hill City', 'Lead Deadwood', 'Pine Ridge',
    'Eagle Butte', 'Elk Point', 'Tea Area', 'Dakota Dunes',
    'Whitewood', 'Summerset', 'Colonial Pine Hills',
  ],
  locate: 'sd-validated',
  center: { lat: 44.3668, lng: -100.3538 },
  countyCenters: {
    Minnehaha: { lat: 43.5461, lng: -96.7313 },
    Pennington: { lat: 44.0806, lng: -103.231 },
    Lincoln: { lat: 43.2802, lng: -96.7219 },
    Brown: { lat: 45.4606, lng: -98.4648 },
    Brookings: { lat: 44.3114, lng: -96.7984 },
    Codington: { lat: 44.9078, lng: -97.0892 },
    Lawrence: { lat: 44.39, lng: -103.8589 },
    Meade: { lat: 44.57, lng: -102.49 },
    Davison: { lat: 43.6735, lng: -98.0657 },
    Yankton: { lat: 42.8839, lng: -97.3973 },
  },
};

export const WY_PORTAL: PortalConfig = {
  sourceId: 'wy_wda',
  state: 'WY',
  agency: 'Wyoming Department of Agriculture, Consumer Health Services',
  searchUrl: 'https://wda.safefoodinspection.com/Inspection/publicinspectionsearch.aspx',
  // Every county in the portal's list except Sweetwater (a local program
  // that publishes nothing here) and the portal's "UNKNOWN" entry. Laramie,
  // Natrona and Teton hold only a few state-inspected establishments.
  counties: [
    'Albany', 'Big Horn', 'Campbell', 'Carbon', 'Converse', 'Crook', 'Fremont',
    'Goshen', 'Hot Springs', 'Johnson', 'Laramie', 'Lincoln', 'Natrona',
    'Niobrara', 'Park', 'Platte', 'Sheridan', 'Sublette', 'Teton', 'Uinta',
    'Washakie', 'Weston',
  ],
  classification: null,
  resultColumn: 'compliance',
  // County-only searches returned HTTP 500 and date-only searches returned a
  // false "no records" (checked 2026-12-05); county plus dates works.
  requireDateRangeWithCounty: true,
  firstYear: 2015,
  // Searches took 6-108 s when checked
  searchTimeoutMs: 240_000,
  classifyFromReport: true,
  emptyViolationsLinkMeansZero: true,
  // Every Wyoming address seen has a double space before the city, which the
  // split handles for any city. A name list would risk reading a street like
  // "GREEN RIVER RD" as the city, so there is none.
  multiWordCities: [],
  locate: 'none',
  center: { lat: 43.0, lng: -107.55 },
  countyCenters: {},
};

export function portalForState(state: 'sd' | 'wy'): PortalConfig {
  return state === 'wy' ? WY_PORTAL : SD_PORTAL;
}
```

- [ ] **Step 5: Write `portal-parsing.ts`**

Create `services/data-pipeline/src/lib/portal-parsing.ts`:

```ts
// Pure parsing for the safefoodinspection.com portal. The browser page hands
// back raw text; everything here runs in Node so it can be unit-tested.

import { parseViolationCount } from './parsing.js';

export type Compliance = 'in' | 'out';

/**
 * Split the portal's address line ("501 N  SPLIT ROCK  BLVD  Brandon, SD 57005")
 * into street, city and ZIP. Known multi-word cities are matched first; the
 * fallback is the last double space, then the last single space.
 */
export function splitPortalAddress(
  addressText: string,
  state: string,
  multiWordCities: string[]
): { address: string; city: string; zip: string | null } {
  const text = addressText.trim();
  let address = text;
  let city = '';
  const zipMatch = text.match(new RegExp(`,\\s*${state}\\s+(\\d{5})(?:-\\d{4})?\\b`));
  const zip = zipMatch ? zipMatch[1] : null;
  const stateMatch = text.match(new RegExp(`^(.+?),\\s*${state}\\s*\\d*`));
  if (stateMatch) {
    const before = stateMatch[1].trim();
    let matched = false;
    for (const mc of multiWordCities) {
      const idx = before.toLowerCase().lastIndexOf(mc.toLowerCase());
      if (idx > 0) {
        address = before.substring(0, idx).trim().replace(/\s{2,}/g, ' ');
        city = before.substring(idx).trim();
        matched = true;
        break;
      }
    }
    if (!matched) {
      const lastDoubleSpace = before.lastIndexOf('  ');
      if (lastDoubleSpace > 0) {
        address = before.substring(0, lastDoubleSpace).trim().replace(/\s{2,}/g, ' ');
        city = before.substring(lastDoubleSpace).trim();
      } else {
        const lastSpace = before.lastIndexOf(' ');
        if (lastSpace > 0) {
          address = before.substring(0, lastSpace).trim();
          city = before.substring(lastSpace).trim();
        } else {
          address = before;
        }
      }
    }
  }
  return { address, city, zip };
}

/** The fourth results column: a numeric score (SD) or In/Out (Wyoming). */
export function parseResultCell(
  text: string | null | undefined,
  column: 'score' | 'compliance'
): { score: number | null; compliance: Compliance | null } {
  const t = (text ?? '').trim();
  if (column === 'compliance') {
    const l = t.toLowerCase();
    return { score: null, compliance: l === 'in' ? 'in' : l === 'out' ? 'out' : null };
  }
  const n = t ? parseInt(t, 10) : NaN;
  return { score: Number.isNaN(n) ? null : n, compliance: null };
}

/**
 * Violation count from the violations link. A printed number is the count.
 * Where the portal prints an empty link for a clean inspection, zero is read
 * only when the link exists AND the row is marked in compliance; anything
 * else stays unknown.
 */
export function portalViolationCount(
  text: string,
  opts: { linkPresent: boolean; compliance: Compliance | null; emptyLinkMeansZero: boolean }
): number | null {
  const counted = parseViolationCount(text);
  if (counted !== null) return counted;
  const empty = text.trim() === '';
  return opts.emptyLinkMeansZero && opts.linkPresent && empty && opts.compliance === 'in' ? 0 : null;
}

/**
 * One row of the "Past Inspections" table, given its cell texts.
 * SD:      date | type | violations | report
 * Wyoming: date | type | compliance | violations | report
 */
export function parsePastRow(
  cells: string[],
  column: 'score' | 'compliance',
  emptyLinkMeansZero: boolean
): { date: string; type: string; violationCount: number | null; compliance: Compliance | null } {
  const date = cells[0] ?? '';
  const type = cells[1] ?? '';
  if (column === 'compliance') {
    const { compliance } = parseResultCell(cells[2], 'compliance');
    return {
      date,
      type,
      violationCount: portalViolationCount(cells[3] ?? '', {
        linkPresent: cells.length > 3,
        compliance,
        emptyLinkMeansZero,
      }),
      compliance,
    };
  }
  return { date, type, violationCount: parseViolationCount(cells[2]), compliance: null };
}

/** Deterministic id: <sourceId>_<name-address-city slug>. */
export function portalExternalId(sourceId: string, name: string, address: string, city: string): string {
  const normalized = `${name}-${address}-${city}`
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-');
  return `${sourceId}_${normalized}`;
}

/** Calendar-year search windows, newest first; the current year ends today. */
export function yearWindows(firstYear: number, today: Date): Array<{ start: Date; end: Date }> {
  const out: Array<{ start: Date; end: Date }> = [];
  for (let y = today.getFullYear(); y >= firstYear; y--) {
    const end = y === today.getFullYear() ? new Date(y, today.getMonth(), today.getDate()) : new Date(y, 11, 31);
    out.push({ start: new Date(y, 0, 1), end });
  }
  return out;
}

/** Pull `--state=wy` / `--state wy` out of a job's arguments (default sd). */
export function takeState(argv: string[]): { state: 'sd' | 'wy'; rest: string[] } {
  let value = 'sd';
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--state=')) value = a.slice('--state='.length);
    else if (a === '--state') value = argv[++i] ?? '';
    else rest.push(a);
  }
  value = value.toLowerCase();
  if (value !== 'sd' && value !== 'wy') throw new Error(`Unknown state "${value}" (expected sd or wy)`);
  return { state: value, rest };
}
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd services/data-pipeline && npx vitest run src/lib/__tests__/portal-parsing.test.ts`
Expected: PASS, all tests green.

- [ ] **Step 7: Commit**

```bash
git add services/data-pipeline/src/sources/portal-configs.ts services/data-pipeline/src/lib/portal-parsing.ts services/data-pipeline/src/lib/__tests__/portal-parsing.test.ts
git commit -m "pipeline: per-state portal configs and pure portal parsing"
```

---

### Task 2: Store — compliance, Wyoming severity, classification cache

**Files:**
- Modify: `services/data-pipeline/src/lib/store.ts`
- Test: `services/data-pipeline/src/lib/__tests__/store-compliance.test.ts`

**Interfaces:**
- Consumes: `Compliance` from `lib/portal-parsing.ts`.
- Produces:
  - `StoredInspection.compliance?: Compliance | null`
  - `IndexRestaurant.latest_compliance?: Compliance | null` (present only when the latest inspection has one)
  - `store.upsertInspection(id, { …, compliance?: Compliance | null })`
  - `interface Classification { kind: 'food' | 'non-food'; title: string }`
  - `store.getClassification(id: string): Classification | undefined`
  - `store.setClassification(id: string, c: Classification): void` (written to `classification-cache.json` on `save()`)
  - `publishedSeverity` returns `'unclassified'` for any source starting `wy_`

- [ ] **Step 1: Write the failing tests**

Create `services/data-pipeline/src/lib/__tests__/store-compliance.test.ts`:

```ts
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
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd services/data-pipeline && npx vitest run src/lib/__tests__/store-compliance.test.ts`
Expected: FAIL — `publishedSeverity('wy_wda', '7', 'critical')` returns `'critical'`, and `store.getClassification` is not a function.

- [ ] **Step 3: Implement the store changes**

In `services/data-pipeline/src/lib/store.ts`:

(a) After the `node:url` import, add:

```ts
import type { Compliance } from './portal-parsing.js';

export type { Compliance };

/** Food vs non-food, decided once from a report PDF (see report-classifier.ts). */
export interface Classification {
  kind: 'food' | 'non-food';
  /** The report's title line, kept so a wrong call can be audited. */
  title: string;
}
```

(b) Replace the body of `publishedSeverity` so its first statement handles Wyoming:

```ts
export function publishedSeverity(source: string, code: string, severity: string): Severity {
  // No Wyoming source marks a violation as critical or priority, and some
  // Wyoming codes are bare item numbers, so the SD item-number rule below
  // must not apply to them.
  if (source.startsWith('wy_')) return 'unclassified';
  const official = source === 'sf_sweeps' || /^\d{1,2}$/.test(code.trim());
  if (!official) return 'unclassified';
  return severity === 'critical' ? 'critical' : 'minor';
}
```

(c) In `interface StoredInspection`, after `violations: StoredViolation[];` add:

```ts
  // The agency's own In/Out result, where it publishes one (Wyoming state
  // portal). Absent for sources that publish a score instead.
  compliance?: Compliance | null;
```

(d) In `interface IndexRestaurant`, after `latest_inspection_date: string | null;` add:

```ts
  // Compliance result of the most recent inspection; absent when the source
  // publishes none.
  latest_compliance?: Compliance | null;
```

(e) In `upsertInspection`, add `compliance?: Compliance | null;` to the `fields` type after `violationCount?: number | null;`, and replace the `if (!inspection) { … } else { … }` block with:

```ts
    if (!inspection) {
      inspection = {
        date: fields.date,
        score: fields.score,
        grade: fields.grade ?? null,
        inspection_type: fields.inspection_type ?? null,
        comments: fields.comments ?? '',
        violation_count: fields.violationCount ?? null,
        violations: [],
      };
      detail.inspections.push(inspection);
    } else {
      if (fields.score !== null && fields.score !== undefined) {
        inspection.score = fields.score;
        if (fields.grade !== undefined) inspection.grade = fields.grade;
      }
      if (fields.inspection_type) inspection.inspection_type = fields.inspection_type;
      if (fields.comments) inspection.comments = fields.comments;
      if (fields.violationCount !== undefined && fields.violationCount !== null) {
        inspection.violation_count = fields.violationCount;
      }
    }
    // Only ever set, never cleared: a pass that carries no result must not
    // erase one already read.
    if (fields.compliance) inspection.compliance = fields.compliance;
```

(f) In the `Store` class, after the `uspsCacheDirty` field, add:

```ts
  private classifications: Record<string, Classification> | null = null;
  private classificationsDirty = false;

  private loadClassifications(): Record<string, Classification> {
    if (!this.classifications) {
      this.classifications = this.readJson<Record<string, Classification>>('classification-cache.json') ?? {};
    }
    return this.classifications;
  }

  getClassification(id: string): Classification | undefined {
    return this.loadClassifications()[id];
  }

  setClassification(id: string, classification: Classification): void {
    this.loadClassifications()[id] = classification;
    this.classificationsDirty = true;
  }
```

(g) In `save()`, after the line `detail.latest_inspection_date = latest?.date ?? null;` add:

```ts
      if (latest?.compliance) detail.latest_compliance = latest.compliance;
      else delete detail.latest_compliance;
```

(h) In `save()`, after the `uspsCacheDirty` block, add:

```ts
    if (this.classificationsDirty) {
      this.writeJson('classification-cache.json', this.classifications);
      this.classificationsDirty = false;
    }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd services/data-pipeline && npx vitest run`
Expected: PASS — the new file and every existing test file (`doh-run`, `geo-trust`, `parsing`, `portal-parsing`).

- [ ] **Step 5: Commit**

```bash
git add services/data-pipeline/src/lib/store.ts services/data-pipeline/src/lib/__tests__/store-compliance.test.ts
git commit -m "pipeline: store compliance results, Wyoming severity rule, classification cache"
```

---

### Task 3: Config-driven portal source, with South Dakota unchanged

**Files:**
- Rename: `services/data-pipeline/src/sources/sd-doh.ts` → `services/data-pipeline/src/sources/safefood-portal.ts`
- Create: `services/data-pipeline/src/sources/sd-doh.ts`
- Modify: `services/data-pipeline/src/index.ts`
- Test: `services/data-pipeline/src/lib/__tests__/portal-source.test.ts`

**Interfaces:**
- Consumes: everything Task 1 and Task 2 produce.
- Produces:
  - `export class SafeFoodPortalSource { constructor(config: SourceConfig, portal?: PortalConfig) }` with the same public methods as today: `initialize()`, `syncAll()`, `syncByCounty(county, range?)`, `getStats()`, `close()`
  - `export interface SourceConfig` (unchanged shape)
  - `export class SDDOHSource extends SafeFoodPortalSource` — `new SDDOHSource(config)` behaves exactly as before
  - `EstablishmentResult` gains `compliance: Compliance | null`

- [ ] **Step 1: Rename the file and add the SD wrapper**

```bash
git mv services/data-pipeline/src/sources/sd-doh.ts services/data-pipeline/src/sources/safefood-portal.ts
```

Create `services/data-pipeline/src/sources/sd-doh.ts`:

```ts
import { SafeFoodPortalSource, type SourceConfig } from './safefood-portal.js';
import { SD_PORTAL } from './portal-configs.js';

/** The South Dakota Department of Health portal. */
export class SDDOHSource extends SafeFoodPortalSource {
  constructor(config: SourceConfig) {
    super(config, SD_PORTAL);
  }
}
```

In `services/data-pipeline/src/index.ts`, after the `SDDOHSource` export line add:

```ts
export { SafeFoodPortalSource } from './sources/safefood-portal.js';
```

- [ ] **Step 2: Write the failing Wyoming test**

Create `services/data-pipeline/src/lib/__tests__/portal-source.test.ts`:

```ts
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

  it('a Wyoming establishment is stored with its compliance result and no pin', async () => {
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
    expect(saved.geo_precision).toBeNull();
    expect([saved.latitude, saved.longitude]).toEqual([WY_PORTAL.center.lat, WY_PORTAL.center.lng]);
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
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd services/data-pipeline && npx vitest run src/lib/__tests__/portal-source.test.ts`
Expected: FAIL — `SafeFoodPortalSource` is not exported (the class is still named `SDDOHSource` inside `safefood-portal.ts`, which also makes `sd-doh.ts` fail to load).

- [ ] **Step 4: Make the source config-driven**

All edits are in `services/data-pipeline/src/sources/safefood-portal.ts`.

(a) Replace the import block at the top (lines 1-7) with:

```ts
import puppeteer, { Browser, Page } from 'puppeteer';
import { store, type Severity, type GeoPrecision } from '../lib/store.js';
import { parseInspectionPDF } from './pdf-parser.js';
import { geocodeValidated } from '../processors/geocoder.js';
import { normalizeStreet } from '../lib/address.js';
import { standardizeAddress } from '../lib/usps.js';
import {
  parsePastRow,
  parseResultCell,
  portalExternalId,
  portalViolationCount,
  splitPortalAddress,
  type Compliance,
} from '../lib/portal-parsing.js';
import { SD_PORTAL, type PortalConfig } from './portal-configs.js';
```

(b) Change `interface SourceConfig {` to `export interface SourceConfig {`.

(c) In `interface EstablishmentResult`, after `score: number | null;` add:

```ts
  /** The portal's In/Out result, where it publishes one instead of a score. */
  compliance: Compliance | null;
```

(d) Delete the `// South Dakota counties` comment and the whole `const SD_COUNTIES = [ … ];` array (it now lives in `portal-configs.ts`).

(e) Replace the class declaration, the `config` field and the constructor:

```ts
export class SafeFoodPortalSource {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private config: SourceConfig;
  private portal: PortalConfig;
```

and

```ts
  constructor(config: SourceConfig, portal: PortalConfig = SD_PORTAL) {
    this.config = config;
    this.portal = portal;
  }
```

(Leave the `stats`, `failedRecords` and `recordFailure` members between them as they are.)

(f) In `initialize()`, replace the `goto` call with:

```ts
    await this.page.goto(this.portal.searchUrl, { waitUntil: 'networkidle0' });
```

(g) In `syncAll()`, replace `const counties = this.config.counties ?? SD_COUNTIES;` with:

```ts
    const counties = this.config.counties ?? this.portal.counties;
```

(h) In `syncByCounty`, change the signature and the first `goto`:

```ts
  async syncByCounty(county: string, rangeOverride?: { start: Date; end: Date }): Promise<void> {
    if (!this.page) throw new Error('Source not initialized');

    // Always navigate fresh — ASP.NET postbacks can detach the frame
    await this.page.goto(this.portal.searchUrl, { waitUntil: 'networkidle0' });
```

(i) In `syncByCounty`, replace the classification select and the date-range block (from `// Select classification "Food"` through the closing brace of the `if (this.config.mode === 'incremental' && this.config.dateRange)` block) with:

```ts
    // Narrow to food where the portal has a classification filter
    if (this.portal.classification) {
      await this.page.select(SELECTORS.classificationDropdown, this.portal.classification);
    }

    // Date range: an explicit window, or the incremental sync's range
    const range = rangeOverride ?? (this.config.mode === 'incremental' ? this.config.dateRange : undefined);
    if (range) {
      // Clear existing values first
      await this.page.evaluate((startSel: string, endSel: string) => {
        const startEl = document.querySelector(startSel) as HTMLInputElement;
        const endEl = document.querySelector(endSel) as HTMLInputElement;
        if (startEl) startEl.value = '';
        if (endEl) endEl.value = '';
      }, SELECTORS.startDateInput, SELECTORS.endDateInput);
      await this.page.type(SELECTORS.startDateInput, this.formatDate(range.start));
      await this.page.type(SELECTORS.endDateInput, this.formatDate(range.end));
    }
```

(j) In `syncByCounty`, replace both `timeout: 120000` values (in `waitForNavigation` and in the `waitForFunction` options) with `timeout: this.portal.searchTimeoutMs`.

(k) In `extractEstablishments`, replace the `RawRow` type line with:

```ts
    type RawRow = {
      name: string;
      addressText: string;
      phone: string | null;
      inspectionDate: string;
      inspectionType: string;
      resultText: string;
      violationsText: string;
      reportButtonId: string | null;
      violationsLinkId: string | null;
      pastInspectionsLinkId: string | null;
    };
```

(l) In `extractEstablishments`, inside the page function, delete everything from the comment `// Parse address: "501 N  SPLIT ROCK  BLVD  Brandon, SD 57005"` through the closing brace of `if (sdMatch) { … }` (the whole address/city/ZIP parse). Then replace the lines from `const inspectionDate = …` through the end of `results.push({ … });` with:

```ts
        const inspectionDate = dateCell?.textContent?.trim() || '';
        const inspectionType = typeCell?.textContent?.trim() || '';
        // Fourth column: a score on some portals, In/Out compliance on others.
        // Parsed in Node (parseResultCell), not here.
        const resultText = scoreCell?.textContent?.trim() || '';

        // Count violations from the violations link text (e.g., "Violation(s) 5")
        const violationsLink = row.querySelector('a[id*="lnkViolations"]');
        const violationsText = violationsLink?.textContent?.trim() || '';

        // Get IDs for report button and links
        const reportButton = row.querySelector('input[id*="btnInspectionReport"]');
        const pastInspLink = row.querySelector('a[id*="lnkPastInspections"]');

        results.push({
          name,
          addressText: addressDiv,
          phone,
          inspectionDate,
          inspectionType,
          resultText,
          violationsText,
          reportButtonId: reportButton?.id || null,
          violationsLinkId: violationsLink?.id || null,
          pastInspectionsLinkId: pastInspLink?.id || null,
        });
```

(m) In `extractEstablishments`, replace the final `return raw.map(…)` statement with:

```ts
    return raw.map(({ violationsText, addressText, resultText, ...row }) => {
      const { address, city, zip } = splitPortalAddress(addressText, this.portal.state, this.portal.multiWordCities);
      const { score, compliance } = parseResultCell(resultText, this.portal.resultColumn);
      return {
        ...row,
        address,
        city,
        zip,
        score,
        compliance,
        violationCount: portalViolationCount(violationsText, {
          linkPresent: row.violationsLinkId !== null,
          compliance,
          emptyLinkMeansZero: this.portal.emptyViolationsLinkMeansZero,
        }),
      };
    });
```

(n) In `processEstablishment`, replace the first `console.log` line with:

```ts
    const result =
      this.portal.resultColumn === 'score' ? `score: ${establishment.score}` : `compliance: ${establishment.compliance}`;
    console.log(`  Processing: ${establishment.name} (${establishment.inspectionDate}, ${result})`);
```

(o) In `processEstablishment`, change the location block's opening from

```ts
    if (keepExisting) {
      coordinates = { lat: existing.latitude, lng: existing.longitude };
      displayStreet = existing.address;
      displayCity = existing.city;
    } else {
```

to

```ts
    if (keepExisting) {
      coordinates = { lat: existing.latitude, lng: existing.longitude };
      displayStreet = existing.address;
      displayCity = existing.city;
    } else if (this.portal.locate === 'none') {
      // This state's locations are verified later by the geo jobs. Keep any
      // coordinates already on record; a new record sits at the fallback
      // center with no precision, so it is list- and search-only.
      coordinates = existing
        ? { lat: existing.latitude, lng: existing.longitude }
        : this.getCountyCenter(county);
    } else {
```

(The body of the final `else` — USPS, `geocodeValidated`, the county-center fallback — is unchanged.)

(p) In `processEstablishment`, in the `store.upsertRestaurant({ … })` call, replace `state: 'SD',` with `state: this.portal.state,` and `source: 'sd_doh',` with `source: this.portal.sourceId,`.

(q) In `processEstablishment`, replace the first `store.upsertInspection(restaurantId, { … })` call (the one for the grid row) with:

```ts
        const inspection = store.upsertInspection(restaurantId, {
          date: parsedDate,
          score: establishment.score,
          // A letter grade only exists where the portal publishes a score
          grade: this.portal.resultColumn === 'score' ? this.calculateGrade(establishment.score) : null,
          inspection_type: establishment.inspectionType,
          comments: '',
          violationCount: establishment.violationCount,
          compliance: establishment.compliance,
        });
```

(r) In `processEstablishment`, in the past-inspections loop, replace the `store.upsertInspection(restaurantId, { … })` call with:

```ts
          store.upsertInspection(restaurantId, {
            date: pd,
            score: null,
            inspection_type: pi.type,
            violationCount: pi.violationCount,
            compliance: pi.compliance,
          });
```

(s) Replace the `extractPastInspections` return type and its row-reading code. The signature becomes:

```ts
  private async extractPastInspections(
    linkId: string
  ): Promise<
    Array<{ date: string; type: string; violationCount: number | null; compliance: Compliance | null; reportButtonId: string | null }>
  > {
```

and the block from `const rows = await this.page.evaluate((tid: string) => {` through the `return rows.map(…)` line becomes:

```ts
      const rows = await this.page.evaluate((tid: string) => {
        const tbl = document.getElementById(tid);
        if (!tbl) return [];
        const out: Array<{ cells: string[]; reportButtonId: string | null }> = [];
        for (const r of Array.from(tbl.querySelectorAll('tr.GridItem, tr.GridAltItem'))) {
          const tds = r.querySelectorAll(':scope > td');
          if (tds.length < 3) continue;
          const cells = Array.from(tds).map((td) => td.textContent?.trim() || '');
          const btn = r.querySelector('input[id*="btnInspectionReport"]');
          if (cells[0]) out.push({ cells, reportButtonId: btn?.id || null });
        }
        return out;
      }, tableId);
      // Parsed here, not in the page: missing text must stay unknown
      return rows.map(({ cells, reportButtonId }) => ({
        ...parsePastRow(cells, this.portal.resultColumn, this.portal.emptyViolationsLinkMeansZero),
        reportButtonId,
      }));
```

(t) In `harvestZipOnly`, replace `state: 'SD',` with `state: this.portal.state,`.

(u) Replace `generateExternalId` with:

```ts
  private generateExternalId(establishment: Pick<EstablishmentResult, 'name' | 'address' | 'city'>): string {
    return portalExternalId(this.portal.sourceId, establishment.name, establishment.address, establishment.city);
  }
```

(v) Replace `getCountyCenter` with:

```ts
  private getCountyCenter(county: string): { lat: number; lng: number } {
    return this.portal.countyCenters[county] ?? this.portal.center;
  }
```

(w) Update the two SD-only comments so they stay true: change the `SELECTORS` comment to `// Selectors for the SafeFoodInspection.com ASP.NET WebForms layout (shared by every state's portal)`, and in `extractViolations` change the comment above `return violations.map(v => ({ ...v, severity: 'unclassified' }));` to:

```ts
      // The portal cites a rule section but publishes no severity, so these
      // are recorded as unclassified rather than guessed (see publishedSeverity).
```

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit -p services/data-pipeline`
Expected: no output (exit 0). If `establishment.compliance` is reported missing in `backfillEstablishmentScores` or elsewhere, it means an `EstablishmentResult` is being built without it — fix the builder, do not make the field optional.

- [ ] **Step 6: Run all tests**

Run: `cd services/data-pipeline && npx vitest run`
Expected: PASS — `portal-source` (4 tests), and `doh-run`, `parsing`, `geo-trust`, `portal-parsing`, `store-compliance` unchanged and green. `doh-run.test.ts` must pass **without being edited**; it is the SD behavior check.

- [ ] **Step 7: South Dakota parity check against the Task 1 baseline**

```bash
cd services/data-pipeline && DATA_DIR=/tmp/dinesafe-parity/after npm run sync:counties -- Jones
diff -r /tmp/dinesafe-parity/before/r /tmp/dinesafe-parity/after/r && echo IDENTICAL
```

Expected: `IDENTICAL`. A difference limited to an establishment the portal itself changed between the two runs (a new inspection date) is acceptable; confirm it on the portal. Any other difference is a regression — fix it before continuing.

- [ ] **Step 8: Commit**

```bash
git add -A services/data-pipeline/src
git commit -m "pipeline: one config-driven portal source for every state; SD output unchanged"
```

---

### Task 4: Year windows for portals that reject county-only searches

**Files:**
- Modify: `services/data-pipeline/src/sources/safefood-portal.ts`
- Test: `services/data-pipeline/src/lib/__tests__/portal-source.test.ts`

**Interfaces:**
- Consumes: `yearWindows(firstYear, today)` (Task 1), `syncByCounty(county, rangeOverride?)` (Task 3).
- Produces: `private syncCounty(county: string): Promise<void>` — the only thing `syncAll` calls per county.

- [ ] **Step 1: Write the failing test**

Append inside the `describe('config-driven portal source', …)` block in `portal-source.test.ts`:

```ts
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd services/data-pipeline && npx vitest run src/lib/__tests__/portal-source.test.ts`
Expected: FAIL on the Wyoming test — `page.typed` has length 0.

- [ ] **Step 3: Implement**

In `safefood-portal.ts`, add `yearWindows` to the `../lib/portal-parsing.js` import list.

In `syncAll()`, replace `await this.syncByCounty(county);` with `await this.syncCounty(county);`.

Add this method directly above `syncByCounty`:

```ts
  /**
   * Read one county. Most portals take a county-only search; where the
   * portal rejects that, full history is read in one-year windows. The date
   * filter matches each establishment's most recent inspection, so every
   * establishment falls in exactly one window, with its history attached.
   */
  private async syncCounty(county: string): Promise<void> {
    if (!this.portal.requireDateRangeWithCounty || this.config.mode === 'incremental') {
      await this.syncByCounty(county);
      return;
    }
    const windows = yearWindows(this.portal.firstYear, new Date());
    for (let i = 0; i < windows.length; i++) {
      console.log(`  Window ${this.formatDate(windows[i].start)} - ${this.formatDate(windows[i].end)}`);
      await this.syncByCounty(county, windows[i]);
      if (i < windows.length - 1) await randomDelay(THROTTLE.betweenPages);
    }
  }
```

- [ ] **Step 4: Run all tests**

Run: `cd services/data-pipeline && npx vitest run`
Expected: PASS, all files.

- [ ] **Step 5: Commit**

```bash
git add services/data-pipeline/src/sources/safefood-portal.ts services/data-pipeline/src/lib/__tests__/portal-source.test.ts
git commit -m "pipeline: read full history in year windows where a portal rejects county-only searches"
```

---

### Task 5: Food-only classification from the report PDF

**Files:**
- Create: `services/data-pipeline/src/sources/report-classifier.ts`
- Modify: `services/data-pipeline/src/sources/safefood-portal.ts`
- Test: `services/data-pipeline/src/lib/__tests__/report-classifier.test.ts`

**Interfaces:**
- Consumes: `store.getClassification`, `store.setClassification`, `Classification` (Task 2); `fetchPdfViaPostback(buttonId): Promise<PdfFetch>` (exists in the source).
- Produces:
  - `classifyReportText(text: string): Classification | null` — null when the text is unreadable
  - `reportText(pdfBuffer: Buffer): Promise<string>`
  - `getStats()` gains `heldBack: number`

- [ ] **Step 1: Write the failing tests**

Create `services/data-pipeline/src/lib/__tests__/report-classifier.test.ts`:

```ts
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
  it('a food establishment type counts even under an unfamiliar title', async () => {
    const { classifyReportText } = await import('../../sources/report-classifier');
    expect(classifyReportText('Inspection Report\nEst. Type: Food Service')?.kind).toBe('food');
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd services/data-pipeline && npx vitest run src/lib/__tests__/report-classifier.test.ts`
Expected: FAIL — cannot resolve `../../sources/report-classifier`.

- [ ] **Step 3: Write the classifier**

Create `services/data-pipeline/src/sources/report-classifier.ts`:

```ts
import pdfParse from 'pdf-parse';
import type { Classification } from '../lib/store.js';

/** The text of an inspection-report PDF. */
export async function reportText(pdfBuffer: Buffer): Promise<string> {
  return (await pdfParse(pdfBuffer)).text;
}

/**
 * Food or not, from an inspection report's text. The portal names the report
 * by program ("Retail Food Inspection Report") and states "Est. Type".
 * Returns null when there is no readable text — unknown, which callers must
 * not treat as non-food.
 */
export function classifyReportText(text: string): Classification | null {
  const title = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!title) return null;
  const food = /food/i.test(title) || /Est\.\s*Type:\s*[^\n]*food/i.test(text);
  return { kind: food ? 'food' : 'non-food', title };
}
```

- [ ] **Step 4: Use it in the source**

In `safefood-portal.ts`:

(a) Add the import:

```ts
import { classifyReportText, reportText } from './report-classifier.js';
```

(b) Replace the `stats` field and `getStats()` with:

```ts
  private stats = { restaurants: 0, inspections: 0, violations: 0, reportsNotOffered: 0, heldBack: 0 };
```

```ts
  getStats(): { restaurants: number; inspections: number; violations: number; reportsNotOffered: number; heldBack: number } {
    return { ...this.stats };
  }
```

(c) In `processEstablishment`, directly after `const externalId = this.generateExternalId(establishment);` add:

```ts
    // Portals with no classification filter mix in non-food establishments;
    // only those confirmed as food from a report are stored.
    if (this.portal.classifyFromReport && !(await this.isFood(externalId, establishment))) return;
```

(d) Add this method directly above `processEstablishment`:

```ts
  /**
   * Is this establishment food service? Decided once from a report PDF and
   * remembered. Anything not yet decided is held back: an unreadable report
   * is a recorded failure (the run is partial), a report the portal does not
   * offer is only counted.
   */
  private async isFood(externalId: string, establishment: EstablishmentResult): Promise<boolean> {
    const known = store.getClassification(externalId);
    if (known) return known.kind === 'food';

    const holdBack = (why: string, failure: boolean) => {
      this.stats.heldBack++;
      if (failure) this.recordFailure(establishment.name, 'classification', why);
      else console.log(`  Held back ${establishment.name}: ${why}`);
      return false;
    };

    if (!establishment.reportButtonId) return holdBack('no report is offered to classify it from', false);
    let fetched: PdfFetch;
    try {
      fetched = await this.fetchPdfViaPostback(establishment.reportButtonId);
    } catch (e) {
      return holdBack(String(e).slice(0, 120), true);
    }
    if (fetched.kind === 'not-offered') return holdBack('the portal offers no report PDF', false);
    if (fetched.kind === 'failed') return holdBack(fetched.reason, true);

    let classification;
    try {
      classification = classifyReportText(await reportText(fetched.buffer));
    } catch (e) {
      return holdBack('report PDF could not be parsed: ' + String(e).slice(0, 100), true);
    }
    if (!classification) return holdBack('report PDF had no readable text', true);

    store.setClassification(externalId, classification);
    await randomDelay(THROTTLE.afterViolationModal);
    if (classification.kind !== 'food') {
      console.log(`  Skipping non-food establishment ${establishment.name} (${classification.title})`);
    }
    return classification.kind === 'food';
  }
```

(e) In `syncAll()`, after `console.log(\`Violations: ${this.stats.violations}\`);` add:

```ts
    if (this.stats.heldBack) console.log(`Held back (not yet confirmed as food): ${this.stats.heldBack}`);
```

- [ ] **Step 5: Run all tests and type-check**

Run: `cd services/data-pipeline && npx vitest run && npx tsc --noEmit`
Expected: every test file PASS; no type errors. The Task 3 Wyoming storage test passes because it sets `classifyFromReport: false`.

- [ ] **Step 6: Commit**

```bash
git add services/data-pipeline/src/sources/report-classifier.ts services/data-pipeline/src/sources/safefood-portal.ts services/data-pipeline/src/lib/__tests__/report-classifier.test.ts
git commit -m "pipeline: keep only establishments confirmed as food from their report"
```

---

### Task 6: Jobs take `--state`

**Files:**
- Modify: `services/data-pipeline/src/jobs/daily-sync.ts`
- Modify: `services/data-pipeline/src/jobs/sync-counties.ts`
- Modify: `services/data-pipeline/src/jobs/test-sync.ts`
- Modify: `services/data-pipeline/src/lib/run-record.ts` (comment only)

**Interfaces:**
- Consumes: `takeState`, `portalForState`, `SafeFoodPortalSource`, `SD_PORTAL`, `WY_PORTAL`, `dohRunRecord`, `dohRunComplete`.
- Produces: `npm run sync:daily -- --state=wy [--full]`, `npm run sync:counties -- --state=wy "A,B"`, `npm run sync:test -- --state=wy`. With no `--state`, each job behaves exactly as before.

- [ ] **Step 1: Rewrite `daily-sync.ts`**

Replace the whole file with:

```ts
import 'dotenv/config';
import { store } from '../lib/store.js';
import { SafeFoodPortalSource } from '../sources/safefood-portal.js';
import { SD_PORTAL, WY_PORTAL, type PortalConfig } from '../sources/portal-configs.js';
import { syncSiouxFalls, sweepsRunRecord } from './sync-sioux-falls.js';
import { dohRunRecord } from '../lib/run-record.js';
import { takeState } from '../lib/portal-parsing.js';

/**
 * Daily sync of one state's sources (`--state=sd` by default, or `--state=wy`).
 *
 * Runs each source independently — one failing doesn't abort the other —
 * records each source's outcome in index.json (success, partial, or failure;
 * the site tells visitors when a source could not be fully read), saves the
 * store, and exits non-zero unless every source fully succeeded.
 */

async function runPortal(portal: PortalConfig, full: boolean): Promise<boolean> {
  let pipeline: SafeFoodPortalSource;
  if (full) {
    console.log(`\n========== ${portal.agency} (statewide, full history) ==========`);
    pipeline = new SafeFoodPortalSource({ mode: 'full' }, portal);
  } else {
    console.log(`\n========== ${portal.agency} (statewide, last 7 days) ==========`);
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - 7);
    pipeline = new SafeFoodPortalSource({ mode: 'incremental', dateRange: { start: startDate, end: endDate } }, portal);
  }

  try {
    await pipeline.initialize();
    const failed = await pipeline.syncAll();
    const run = dohRunRecord(pipeline.getStats(), failed);
    store.recordRun(portal.sourceId, run);
    return run.status === 'success';
  } catch (error) {
    console.error(`${portal.agency} sync failed:`, error);
    store.recordRun(portal.sourceId, {
      status: 'failure',
      restaurants_upserted: null,
      inspections_upserted: null,
      error: String(error),
    });
    return false;
  } finally {
    await pipeline.close();
  }
}

async function runSweeps(allDetails: boolean): Promise<boolean> {
  console.log('\n========== Sioux Falls SWEEPS ==========');

  try {
    const stats = await syncSiouxFalls({ allDetails });
    const run = sweepsRunRecord(stats);
    store.recordRun('sf_sweeps', run);
    return run.status === 'success';
  } catch (error) {
    console.error('Sioux Falls SWEEPS sync failed:', error);
    store.recordRun('sf_sweeps', {
      status: 'failure',
      restaurants_upserted: null,
      inspections_upserted: null,
      error: String(error),
    });
    return false;
  }
}

async function main() {
  const { state, rest } = takeState(process.argv.slice(2));
  // `--full`: statewide full history (and, for SD, every SWEEPS detail page).
  const full = rest.includes('--full');
  const allDetails = full || rest.includes('--all-details');
  console.log('Starting ' + (full ? 'FULL' : 'daily') + ' ' + state.toUpperCase() + ' sync at ' + new Date().toISOString());

  const results: Array<[string, boolean]> = [];
  if (state === 'wy') {
    results.push([WY_PORTAL.agency, await runPortal(WY_PORTAL, full)]);
  } else {
    results.push(['SD DOH', await runPortal(SD_PORTAL, full)]);
    results.push(['Sioux Falls SWEEPS', await runSweeps(allDetails)]);
  }

  const { restaurantsWritten } = store.save();

  console.log('\n========== DAILY SYNC RESULT ==========');
  for (const [name, ok] of results) console.log(name + ': ' + (ok ? 'success' : 'INCOMPLETE OR FAILED'));
  console.log('Restaurant files written: ' + restaurantsWritten);
  console.log('Finished at ' + new Date().toISOString());

  if (results.some(([, ok]) => !ok)) process.exit(1);
}

main();
```

- [ ] **Step 2: Update `sync-counties.ts`**

Replace the imports and the `counties` line (everything above `if (counties.length === 0) {`) with:

```ts
import 'dotenv/config';
import { SafeFoodPortalSource } from '../sources/safefood-portal.js';
import { portalForState } from '../sources/portal-configs.js';
import { store } from '../lib/store.js';
import { dohRunComplete } from '../lib/run-record.js';
import { takeState } from '../lib/portal-parsing.js';

const { state, rest } = takeState(process.argv.slice(2));
const portal = portalForState(state);

// Comma-separated so multi-word names ("Fall River", "Oglala Lakota") survive
// shell tokenization; plain space-separated single-word names still work.
const counties = rest.join(' ').split(',').map((s) => s.trim()).filter(Boolean);
```

Replace the two usage lines inside `if (counties.length === 0)` with:

```ts
  console.error('Usage: tsx src/jobs/sync-counties.ts [--state=sd|wy] <County1>[,County2,...]');
  console.error('Example: tsx src/jobs/sync-counties.ts "Minnehaha,Fall River"');
```

Replace the first `console.log` in `main()` and the source construction with:

```ts
  console.log(`Syncing ${counties.length} ${portal.state} county(ies): ${counties.join(', ')}`);
  console.log(`Started at: ${new Date().toISOString()}\n`);

  const pipeline = new SafeFoodPortalSource({ mode: 'full', counties }, portal);
```

- [ ] **Step 3: Update `test-sync.ts`**

Replace the imports and the source construction (everything from the top of the file through the closing `});` of `new SDDOHSource({ … })`) with:

```ts
import 'dotenv/config';
import { SafeFoodPortalSource } from '../sources/safefood-portal.js';
import { portalForState } from '../sources/portal-configs.js';
import { store } from '../lib/store.js';
import { dohRunComplete } from '../lib/run-record.js';
import { takeState } from '../lib/portal-parsing.js';

async function main() {
  const { state } = takeState(process.argv.slice(2));
  console.log(`Starting TEST sync (single ${state.toUpperCase()} county)...`);
  console.log(`Started at: ${new Date().toISOString()}`);

  // One county: SD's largest; Wyoming's smallest that still has every row type
  const pipeline = new SafeFoodPortalSource(
    { mode: 'full', counties: [state === 'wy' ? 'Niobrara' : 'Minnehaha'] },
    portalForState(state)
  );
```

- [ ] **Step 4: Update the run-record comment**

In `services/data-pipeline/src/lib/run-record.ts`, replace the first doc comment with:

```ts
/**
 * Run record for a state-portal pass (SD DOH, Wyoming WDA): partial when any
 * county, or any single establishment (or its violations, history or
 * classification), could not be read.
 */
```

- [ ] **Step 5: Type-check and test**

Run: `npx tsc --noEmit -p services/data-pipeline && cd services/data-pipeline && npx vitest run`
Expected: no type errors; all tests PASS.

- [ ] **Step 6: Check the argument handling without touching the network**

Run: `cd services/data-pipeline && npx tsx src/jobs/sync-counties.ts --state=mt Niobrara; echo "exit=$?"`
Expected: an error containing `Unknown state "mt" (expected sd or wy)` and `exit=1`.

Run: `cd services/data-pipeline && npx tsx src/jobs/sync-counties.ts --state=wy; echo "exit=$?"`
Expected: the usage text and `exit=1`.

- [ ] **Step 7: Commit**

```bash
git add services/data-pipeline/src/jobs/daily-sync.ts services/data-pipeline/src/jobs/sync-counties.ts services/data-pipeline/src/jobs/test-sync.ts services/data-pipeline/src/lib/run-record.ts
git commit -m "pipeline: daily, counties and test jobs take --state"
```

---

### Task 7: Live Wyoming check, workflow `state` input, coverage doc

**Files:**
- Modify: `.github/workflows/data-pipeline.yml`
- Modify: `docs/data-coverage.md`

**Interfaces:**
- Consumes: the jobs from Task 6.
- Produces: a `state` input on the "Update Inspection Data" workflow (`sd` default, `wy`). No Wyoming schedule yet.

- [ ] **Step 1: Read one Wyoming county into a throwaway directory**

```bash
cd services/data-pipeline && DATA_DIR=/tmp/dinesafe-wy-check npm run sync:counties -- --state=wy Niobrara 2>&1 | tee /tmp/dinesafe-wy-check.log
```

Expected: one "Window …" line per year from this year back to 2015, establishments processed, and either "Sync completed successfully!" or "INCOMPLETE: could not read …" listing specific records. This takes roughly 20-40 minutes (the portal is slow and the source pauses between requests).

- [ ] **Step 2: Check what was stored**

```bash
node -e '
const fs = require("fs"), d = "/tmp/dinesafe-wy-check";
const idx = JSON.parse(fs.readFileSync(d + "/index.json", "utf8")).restaurants;
const cls = JSON.parse(fs.readFileSync(d + "/classification-cache.json", "utf8"));
console.log("stored:", idx.length);
console.log("states:", [...new Set(idx.map(r => r.state))], "sources:", [...new Set(idx.map(r => r.source))]);
console.log("with score:", idx.filter(r => r.latest_score !== null).length);
console.log("compliance:", idx.reduce((a, r) => (a[r.latest_compliance ?? "none"] = (a[r.latest_compliance ?? "none"] || 0) + 1, a), {}));
console.log("with pin precision:", idx.filter(r => r.geo_precision).length);
const titles = {};
for (const c of Object.values(cls)) titles[c.kind + " | " + c.title] = (titles[c.kind + " | " + c.title] || 0) + 1;
console.log("report titles:", titles);
console.log("pool stored?", idx.some(r => /POOL/i.test(r.name)));
'
```

Expected:
- `states: [ 'WY' ]`, `sources: [ 'wy_wda' ]`
- `with score: 0`
- `compliance` shows `in` and `out` counts and no (or very few) `none`
- `with pin precision: 0`
- `report titles` lists `food | Retail Food Inspection Report` and one or more `non-food | …` titles
- `pool stored? false`

**Review the report titles by eye.** If any title under `non-food` is actually a food program (for example a title naming a mobile unit, grocery, or meat/dairy retail that the site should cover), add its pattern to `classifyReportText` with a test, delete `/tmp/dinesafe-wy-check`, and repeat Steps 1-2.

- [ ] **Step 3: Check the failure list**

```bash
grep -E "RECORDS NOT FULLY READ|COUNTIES FAILED|Held back" /tmp/dinesafe-wy-check.log
```

Expected: no `COUNTIES FAILED` line. If `RECORDS NOT FULLY READ` lists many `(violations)` entries, open the portal for two of those establishments: they are rows marked "Out" with an empty violations link. If the portal really shows no violations for them, that is a portal data gap — leave the behavior as is (unknown stays unknown) and note the count in `docs/data-coverage.md` in Step 6.

- [ ] **Step 4: Compare three establishments against the portal**

Open `https://wda.safefoodinspection.com/Inspection/publicinspectionsearch.aspx`, search county Niobrara with a date range of the last two years, and for three establishments compare name, address, ZIP, latest inspection date, In/Out result, violation count and the number of past inspections with:

```bash
node -e '
const fs = require("fs"), d = "/tmp/dinesafe-wy-check/r";
for (const f of fs.readdirSync(d).slice(0, 3)) {
  const r = JSON.parse(fs.readFileSync(d + "/" + f, "utf8"));
  console.log(r.name, "|", r.address, r.city, r.zip_code, "|", r.latest_inspection_date, r.latest_compliance, "| inspections:", r.inspection_count);
  for (const i of r.inspections.slice(0, 3)) console.log("   ", i.date, i.compliance, "violations:", i.violation_count, "read:", i.violations.length);
}'
```

Expected: every value matches the portal.

- [ ] **Step 5: Add the `state` input to the workflow**

In `.github/workflows/data-pipeline.yml`:

(a) Under `workflow_dispatch.inputs`, after the `mode` input and before `counties`, add:

```yaml
      state:
        description: 'State to update'
        required: true
        default: 'sd'
        type: choice
        options:
          - sd
          - wy
```

(b) Replace the whole `Determine mode` step with:

```yaml
      - name: Determine mode
        id: mode
        env:
          STATE_INPUT: ${{ github.event.inputs.state }}
        run: |
          if [ "${{ github.event_name }}" = "workflow_dispatch" ]; then
            echo "mode=${{ github.event.inputs.mode }}" >> "$GITHUB_OUTPUT"
            echo "state=${STATE_INPUT:-sd}" >> "$GITHUB_OUTPUT"
          else
            echo "mode=daily" >> "$GITHUB_OUTPUT"
            echo "state=sd" >> "$GITHUB_OUTPUT"
          fi
```

(c) In the `Run data pipeline` step, add `STATE: ${{ steps.mode.outputs.state }}` under `env:` (after `COUNTIES`), and replace the `run:` script with:

```yaml
        run: |
          case "${{ steps.mode.outputs.mode }}" in
            full)
              # Full statewide history (and, for SD, a full SWEEPS detail
              # refresh). Sources run independently and always persist
              # partial progress.
              npm run sync:daily -- --full "--state=$STATE"
              ;;
            counties)
              npm run sync:counties -- "--state=$STATE" "$COUNTIES"
              ;;
            backfill-scores)
              if [ "$STATE" != "sd" ]; then echo "backfill-scores is South Dakota only"; exit 1; fi
              # Downloads/parses report PDFs for stored inspections missing a
              # score (Past Inspections rows carry no score in the grid).
              npm run backfill:scores -- "$COUNTIES"
              ;;
            zips)
              if [ "$STATE" != "sd" ]; then echo "zips is South Dakota only"; exit 1; fi
              # List-page-only pass attaching the portal's ZIPs to existing
              # records (no per-establishment requests)
              npm run harvest:zips
              ;;
            reindex)
              # No source requests: recompute derived fields (and normalize
              # stored severities) for every restaurant from the existing files.
              npm run reindex
              ;;
            test)
              npm run sync:test -- "--state=$STATE"
              ;;
            *)
              npm run sync:daily -- "--state=$STATE"
              ;;
          esac
```

(d) In the `Commit and push updated data` step, replace both commit messages:

```yaml
            git commit -m "data: scheduled update (${{ steps.mode.outputs.state }} ${{ steps.mode.outputs.mode }})"
```

```yaml
              git commit -m "data: scheduled update (${{ steps.mode.outputs.state }} ${{ steps.mode.outputs.mode }}, merged)"
```

(e) In the `Open issue on failure` step, replace the `--title` line with:

```yaml
            --title "Scheduled data update failed ($(date -u +%Y-%m-%d), ${{ steps.mode.outputs.state }} ${{ steps.mode.outputs.mode }})" \
```

- [ ] **Step 6: Validate the workflow file**

Run: `node -e 'const y=require("fs").readFileSync(".github/workflows/data-pipeline.yml","utf8"); if(/\t/.test(y)) throw new Error("tab in YAML"); console.log("state input:", /^      state:/m.test(y), "| state output:", /state=\$\{STATE_INPUT:-sd\}/.test(y))'`
Expected: `state input: true | state output: true`

Run: `npx --yes js-yaml .github/workflows/data-pipeline.yml > /dev/null && echo VALID`
Expected: `VALID`

- [ ] **Step 7: Update the coverage doc**

In `docs/data-coverage.md`:

(a) Change the first paragraph line `What DineSafeSD covers, where the data comes from, and the gaps we know about.` — leave it, and change `Last reviewed: 2026-07.` to `Last reviewed: 2026-12.`

(b) Add this row to the Sources table, after the Sioux Falls row:

```markdown
| Wyoming Department of Agriculture, Consumer Health Services portal (`wda.safefoodinspection.com`) | 22 Wyoming counties: every county except Sweetwater. Laramie, Natrona and Teton counties hold only their few state-inspected establishments | Synced daily; full history read once | Establishment name/address/ZIP/phone, each inspection's date, type and In/Out compliance result, violations with rule citation and inspector comments, past inspection dates with compliance and violation counts. No numeric score is published |
```

(c) Add these sections under `## Known gaps`, before `### Tribal lands`:

```markdown
### Wyoming: no scores
Wyoming agencies publish no numeric score. The state portal publishes an
In/Out compliance result per inspection; we show that, the violation count
and the violation details, and compute no score of our own.

### Wyoming: local health departments
Laramie County (Cheyenne), Natrona County (Casper), Teton County (Jackson)
and Sweetwater County (Rock Springs, Green River) run their own inspection
programs. Their establishments are not on the state portal. The first three
publish on a separate platform and are planned as a later source. Sweetwater
County publishes nothing online. Sublette County and the City of Laramie are
listed as local programs but their inspections are on the state portal.

### Wyoming: routine inspections only
The state portal publishes routine inspections. Follow-up inspections are
not published, so a problem found on a routine visit can appear without the
re-check that cleared it.

### Wyoming: food-only filter
The state portal has no food filter and lists pools and other inspected
places alongside restaurants. Each establishment is checked once against its
report PDF and kept only when the report is a food inspection. An
establishment whose report cannot be read, or that has no report, is held
back until one can be.

### Wyoming: map pins
Wyoming establishments are list- and search-only until their locations are
verified (the Wyoming location-verification stage).
```

- [ ] **Step 8: Commit**

```bash
git add .github/workflows/data-pipeline.yml docs/data-coverage.md
git commit -m "pipeline: workflow state input; document Wyoming coverage and gaps"
```

---

### Task 8: First Wyoming load and daily schedule — GATED

**Do not start this task until stage 1b (web and map) is merged and deployed.** Until the site can show a restaurant with no score, Wyoming records must not be published.

**Files:**
- Modify: `.github/workflows/data-pipeline.yml`

- [ ] **Step 1: Confirm stage 1b is live**

Open `https://dinesafesd.com/about`. Expected: the page names Wyoming. If it does not, stop.

- [ ] **Step 2: Load Wyoming history in county groups**

Run the "Update Inspection Data" workflow by hand four times, one at a time (each waits for the previous), with `mode: counties`, `state: wy`, and these `counties` values:

```
Niobrara,Weston,Crook,Hot Springs,Washakie,Platte
Goshen,Converse,Johnson,Big Horn,Uinta,Lincoln,Sublette
Campbell,Sheridan,Park,Carbon
Albany,Fremont,Laramie,Natrona,Teton
```

```bash
gh workflow run data-pipeline.yml -f mode=counties -f state=wy -f counties="Niobrara,Weston,Crook,Hot Springs,Washakie,Platte"
gh run watch
```

Expected per run: green, or red with a log line `INCOMPLETE: could not read …` naming counties or records. Progress is committed either way. Re-run any county named in `COUNTIES FAILED AFTER RETRY`.

- [ ] **Step 3: Check the published data**

```bash
git pull
node -e '
const idx = JSON.parse(require("fs").readFileSync("apps/web/public/data/index.json", "utf8")).restaurants;
const wy = idx.filter(r => r.state === "WY");
console.log("WY establishments:", wy.length, "| SD:", idx.length - wy.length);
console.log("WY with score:", wy.filter(r => r.latest_score !== null).length, "| WY with pin precision:", wy.filter(r => r.geo_precision).length);
console.log("index.json MB:", (require("fs").statSync("apps/web/public/data/index.json").size / 1e6).toFixed(1));
'
```

Expected: a Wyoming count in the thousands, `WY with score: 0`, `WY with pin precision: 0`, and the SD count unchanged from before the load. Record the index size; if the map's first load is visibly slower than before, open a follow-up to split the index per state.

- [ ] **Step 4: Add the Wyoming schedule**

In `.github/workflows/data-pipeline.yml`, under `on.schedule`, after the SD cron line add:

```yaml
    # Wyoming daily incremental at 7 AM Mountain Time (2 PM UTC), two hours
    # after SD. Both share the data-pipeline concurrency group.
    - cron: '0 14 * * *'
```

and replace the `else` branch of the `Determine mode` step with:

```yaml
          elif [ "${{ github.event.schedule }}" = "0 14 * * *" ]; then
            echo "mode=daily" >> "$GITHUB_OUTPUT"
            echo "state=wy" >> "$GITHUB_OUTPUT"
          else
            echo "mode=daily" >> "$GITHUB_OUTPUT"
            echo "state=sd" >> "$GITHUB_OUTPUT"
          fi
```

- [ ] **Step 5: Validate and commit**

Run: `npx --yes js-yaml .github/workflows/data-pipeline.yml > /dev/null && echo VALID`
Expected: `VALID`

```bash
git add .github/workflows/data-pipeline.yml
git commit -m "pipeline: daily Wyoming update at 7 AM Mountain"
```

- [ ] **Step 6: Confirm the first scheduled Wyoming run**

The day after merging to `main`:

```bash
gh run list --workflow=data-pipeline.yml --limit 4
node -e 'console.log(JSON.parse(require("fs").readFileSync("apps/web/public/data/index.json","utf8")).sources.wy_wda)'
```

Expected: a run at about 14:00 UTC, and a `wy_wda` record with `status: 'success'` (or `'partial'` with a specific `error`), dated today. The SD run at 12:00 UTC is green and its `sd_doh` record is dated today.
