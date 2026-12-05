# Wyoming Stage 1b: Web and Mobile Display, Two-State Map, Location Start — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the web and mobile apps show Wyoming records correctly (no score, an In/Out compliance result where published), widen the map to South Dakota plus Wyoming, and open the map at the visitor's location.

**Architecture:** All new decisions live in small pure modules under `apps/web/src/lib/` (`compliance.ts`, `mapFeatures.ts`, `filters.ts`, `mapView.ts`) with vitest unit tests; components only render what those modules decide. One shared `ResultPill` component replaces five hand-written score pills. The mobile app mirrors the same rules in `utils/scoring.ts` and is verified by type-check, since it has no test runner.

**Tech Stack:** React 19, Vite 6, vitest 3 (node environment, no jsdom), MapLibre GL JS 5, react-router 7, puppeteer e2e (`apps/web/e2e/run.mjs`); Expo 55 / React Native 0.83 with `@maplibre/maplibre-react-native` 10 and `expo-location`.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-12-05-wyoming-pipeline-design.md`, sections "2. Data and display" and "3. Map".
- The site name `DineSafeSD` and the domain `dinesafesd.com` do not change. Copy says "South Dakota and Wyoming".
- The repo's wording rule applies: data is "synced" or "read" from official sources. The retired word for automated collection never appears in code, comments, copy, tests or commit messages.
- No computed score. Show only what the agency publishes: a score, an In/Out compliance result, or neither.
- Only `rooftop` / `address` precision records get a map pin (`apps/web/src/lib/geo.ts`). Do not loosen this.
- No Claude co-author trailer in commits. Commit on the current branch `dinesafe-update`; do not push.
- Data contract from the pipeline plan (stage 1a) — rely on exactly this:
  - Inspection objects gain optional `compliance?: 'in' | 'out' | null`.
  - Index rows and detail files gain `latest_compliance: 'in' | 'out' | null`. It is absent on files written before the change; treat missing as null.
  - Wyoming state-portal records: `source: 'wy_wda'`, `state: 'WY'`, `latest_score: null`, ids `wy_wda_<slug>`, `geo_precision: null` until stage 2.
  - Wyoming violation severity is always `'unclassified'`.
  - `index.sources` gains a `wy_wda` run record.
- Coverage box: west -111.06, south 40.99, east -96.44, north 45.95.
- Location start zoom: 11.
- Compliance colors (off the score ramp, both ≥ 4.5:1 with white text): in `#0e7490`, out `#7e22ce`. "No published result" keeps the existing gray `#94a3b8`.
- Web commands run from `apps/web`: unit tests `npx vitest run`, types `npx tsc --noEmit`. Baseline before this plan: 4 test files, 46 tests, all passing; `tsc` clean.
- Mobile command runs from `apps/mobile`: `npx tsc --noEmit` (clean at baseline). The mobile app has no test runner.

## File Structure

| File | Responsibility |
|---|---|
| `apps/web/src/types.ts` (modify) | Adds `Compliance`, `latest_compliance`, `compliance` |
| `apps/web/src/scoring.ts` (modify) | Adds `COMPLIANCE_THEMES` beside the score ramp |
| `apps/web/src/lib/compliance.ts` (create) | What result an agency published, its theme, tier, words |
| `apps/web/src/components/ResultPill.tsx` (create) | The one pill that renders a score, a compliance result, or a dash |
| `apps/web/src/lib/mapFeatures.ts` (create) | Restaurant → map feature (color, tier), dot label |
| `apps/web/src/lib/filters.ts` (create) | Map, Search and Latest filter predicates and the no-score note |
| `apps/web/src/lib/mapView.ts` (create) | Coverage box, max bounds, zoom limits, location-start decisions |
| `apps/web/src/lib/search.ts` (modify) | City keys that include the state |
| `apps/web/src/lib/inspection.ts`, `sources.ts`, `sourceHealth.ts`, `meta.ts` (modify) | Wyoming severity basis, agency labels, copy |
| `apps/web/src/components/*`, `apps/web/src/pages/*` (modify) | Rendering and copy only |
| `apps/web/src/lib/__tests__/fixtures.ts` (create) | Shared `row()` / `wyRow()` test builders |
| `apps/mobile/utils/scoring.ts`, `types/index.ts`, cards, map screen (modify) | Mobile parity |

---

### Task 1: Types and the published-result model

**Files:**
- Modify: `apps/web/src/types.ts`
- Modify: `apps/web/src/scoring.ts`
- Create: `apps/web/src/lib/compliance.ts`
- Create: `apps/web/src/lib/__tests__/fixtures.ts`
- Test: `apps/web/src/lib/__tests__/compliance.test.ts`

**Interfaces:**
- Consumes: `TIERS`, `NO_SCORE_THEME`, `getScoreTheme`, `ScoreTheme`, `contrastRatio` from `apps/web/src/scoring.ts`.
- Produces:
  - `type Compliance = 'in' | 'out'` (in `types.ts`)
  - `COMPLIANCE_THEMES: Record<Compliance, ScoreTheme>` (in `scoring.ts`)
  - `type PublishedResult = { kind: 'score'; score: number } | { kind: 'compliance'; compliance: Compliance } | { kind: 'none' }`
  - `publishedResult(x: { score: number | null | undefined; compliance?: Compliance | null }): PublishedResult`
  - `rowResult(r: Pick<Restaurant, 'latest_score' | 'latest_compliance'>): PublishedResult`
  - `COMPLIANCE_LABEL: Record<Compliance, string>`
  - `resultTheme(res: PublishedResult): ScoreTheme`
  - `resultTier(res: PublishedResult): number` — 0–4 score bands, 5 none, 6 in, 7 out
  - `RESULT_TIER_COLORS: string[]` — index = tier
  - `resultSpoken(res: PublishedResult): string`
  - `COMPLIANCE_NOTE: string`
  - Test builders `row(over?: Partial<Restaurant>): Restaurant` and `wyRow(over?: Partial<Restaurant>): Restaurant`

- [ ] **Step 1: Write the failing test**

Create `apps/web/src/lib/__tests__/fixtures.ts`:

```ts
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
```

Create `apps/web/src/lib/__tests__/compliance.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  COMPLIANCE_LABEL,
  RESULT_TIER_COLORS,
  publishedResult,
  resultSpoken,
  resultTheme,
  resultTier,
  rowResult,
} from '../compliance';
import { COMPLIANCE_THEMES, NO_SCORE_THEME, TIERS, contrastRatio, getScoreTheme } from '../../scoring';
import { row, wyRow } from './fixtures';

describe('published result', () => {
  it('is the score when the agency publishes one', () => {
    expect(rowResult(row({ latest_score: 97 }))).toEqual({ kind: 'score', score: 97 });
  });

  it('is the In/Out result when there is no score', () => {
    expect(rowResult(wyRow({ latest_compliance: 'in' }))).toEqual({ kind: 'compliance', compliance: 'in' });
    expect(rowResult(wyRow({ latest_compliance: 'out' }))).toEqual({ kind: 'compliance', compliance: 'out' });
  });

  it('is nothing when neither is published, including files written before the field existed', () => {
    expect(rowResult(wyRow({ latest_compliance: null }))).toEqual({ kind: 'none' });
    const old = wyRow();
    delete old.latest_compliance;
    expect(rowResult(old)).toEqual({ kind: 'none' });
  });

  it('never turns an unexpected value into a result', () => {
    expect(publishedResult({ score: null, compliance: 'maybe' as never })).toEqual({ kind: 'none' });
    expect(publishedResult({ score: undefined })).toEqual({ kind: 'none' });
  });

  it('prefers a score if a record somehow carries both', () => {
    expect(publishedResult({ score: 88, compliance: 'out' })).toEqual({ kind: 'score', score: 88 });
  });
});

describe('result presentation', () => {
  it('uses the score ramp for scores and its own colors for compliance', () => {
    expect(resultTheme({ kind: 'score', score: 97 })).toBe(getScoreTheme(97));
    expect(resultTheme({ kind: 'compliance', compliance: 'in' })).toBe(COMPLIANCE_THEMES.in);
    expect(resultTheme({ kind: 'compliance', compliance: 'out' })).toBe(COMPLIANCE_THEMES.out);
    expect(resultTheme({ kind: 'none' })).toBe(NO_SCORE_THEME);
  });

  it('keeps compliance colors off the score ramp', () => {
    const ramp = new Set([...TIERS.map((t) => t.theme.markerColor), NO_SCORE_THEME.markerColor]);
    expect(ramp.has(COMPLIANCE_THEMES.in.markerColor)).toBe(false);
    expect(ramp.has(COMPLIANCE_THEMES.out.markerColor)).toBe(false);
    expect(COMPLIANCE_THEMES.in.markerColor).not.toBe(COMPLIANCE_THEMES.out.markerColor);
  });

  it('keeps compliance text at 4.5:1 or better on its pin and on its tint', () => {
    for (const t of [COMPLIANCE_THEMES.in, COMPLIANCE_THEMES.out]) {
      expect(contrastRatio(t.onMarker, t.markerColor)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.color, t.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('gives every result a tier with a matching color', () => {
    expect(resultTier({ kind: 'score', score: 100 })).toBe(0);
    expect(resultTier({ kind: 'score', score: 92 })).toBe(1);
    expect(resultTier({ kind: 'score', score: 85 })).toBe(2);
    expect(resultTier({ kind: 'score', score: 80 })).toBe(3);
    expect(resultTier({ kind: 'score', score: 40 })).toBe(4);
    expect(resultTier({ kind: 'none' })).toBe(5);
    expect(resultTier({ kind: 'compliance', compliance: 'in' })).toBe(6);
    expect(resultTier({ kind: 'compliance', compliance: 'out' })).toBe(7);
    expect(RESULT_TIER_COLORS).toHaveLength(8);
    expect(RESULT_TIER_COLORS[5]).toBe(NO_SCORE_THEME.markerColor);
    expect(RESULT_TIER_COLORS[6]).toBe(COMPLIANCE_THEMES.in.markerColor);
    expect(RESULT_TIER_COLORS[7]).toBe(COMPLIANCE_THEMES.out.markerColor);
  });

  it('words each result the way the agency does', () => {
    expect(COMPLIANCE_LABEL).toEqual({ in: 'In compliance', out: 'Out of compliance' });
    expect(resultSpoken({ kind: 'score', score: 97 })).toBe('Score 97 out of 100');
    expect(resultSpoken({ kind: 'compliance', compliance: 'out' })).toBe('Out of compliance');
    expect(resultSpoken({ kind: 'none' })).toBe('No score published');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run (from `apps/web`): `npx vitest run src/lib/__tests__/compliance.test.ts`
Expected: FAIL — `Failed to resolve import "../compliance"`.

- [ ] **Step 3: Add the types**

In `apps/web/src/types.ts`, add above `export interface Restaurant`:

```ts
/** The In/Out result an agency publishes instead of a score (Wyoming state portal). */
export type Compliance = 'in' | 'out';
```

In `interface Restaurant`, after the `latest_score: number | null;` line add:

```ts
  /**
   * Latest inspection's official In/Out result. Null when the agency
   * publishes none; absent on files written before the field existed.
   */
  latest_compliance?: Compliance | null;
```

In `interface Inspection`, after the `score: number | null;` line add:

```ts
  /** Official In/Out result for this inspection, where the agency publishes one. */
  compliance?: Compliance | null;
```

- [ ] **Step 4: Add the compliance colors**

In `apps/web/src/scoring.ts`, after the `NO_SCORE` constant add:

```ts
/**
 * Published In/Out compliance results, for agencies that issue no score.
 * Deliberately not colors from the score ramp: an In/Out result is not a
 * point on the 0–100 scale and must not read as one.
 */
export const COMPLIANCE_THEMES: Record<'in' | 'out', ScoreTheme> = {
  in: { color: '#0e7490', bg: '#ecfeff', markerColor: '#0e7490', onMarker: '#ffffff' },
  out: { color: '#7e22ce', bg: '#faf5ff', markerColor: '#7e22ce', onMarker: '#ffffff' },
};
```

- [ ] **Step 5: Write the model**

Create `apps/web/src/lib/compliance.ts`:

```ts
import { COMPLIANCE_THEMES, NO_SCORE_THEME, TIERS, getScoreTheme } from '../scoring';
import type { ScoreTheme } from '../scoring';
import type { Compliance, Restaurant } from '../types';

// What an agency publishes as the outcome of an inspection. South Dakota
// sources publish a numeric score; the Wyoming state portal publishes an
// In/Out compliance result and no score; some records carry neither.
// Nothing here is computed: a missing result stays missing.

export type PublishedResult =
  | { kind: 'score'; score: number }
  | { kind: 'compliance'; compliance: Compliance }
  | { kind: 'none' };

export function publishedResult(x: {
  score: number | null | undefined;
  compliance?: Compliance | null;
}): PublishedResult {
  if (typeof x.score === 'number') return { kind: 'score', score: x.score };
  if (x.compliance === 'in' || x.compliance === 'out') {
    return { kind: 'compliance', compliance: x.compliance };
  }
  return { kind: 'none' };
}

/** The published result of an index row's latest inspection. */
export function rowResult(r: Pick<Restaurant, 'latest_score' | 'latest_compliance'>): PublishedResult {
  return publishedResult({ score: r.latest_score, compliance: r.latest_compliance });
}

export const COMPLIANCE_LABEL: Record<Compliance, string> = {
  in: 'In compliance',
  out: 'Out of compliance',
};

export function resultTheme(res: PublishedResult): ScoreTheme {
  if (res.kind === 'score') return getScoreTheme(res.score);
  if (res.kind === 'compliance') return COMPLIANCE_THEMES[res.compliance];
  return NO_SCORE_THEME;
}

// Tier index used to aggregate map clusters: 0..4 are the score bands in
// TIERS order, then no published result, in compliance, out of compliance.
const TIER_NONE = TIERS.length;
const TIER_IN = TIERS.length + 1;
const TIER_OUT = TIERS.length + 2;

export function resultTier(res: PublishedResult): number {
  if (res.kind === 'compliance') return res.compliance === 'in' ? TIER_IN : TIER_OUT;
  if (res.kind === 'none') return TIER_NONE;
  for (let i = 0; i < TIERS.length; i++) {
    if (res.score >= TIERS[i].min) return i;
  }
  return TIER_NONE;
}

/** Marker color for each tier index. */
export const RESULT_TIER_COLORS: string[] = [
  ...TIERS.map((t) => t.theme.markerColor),
  NO_SCORE_THEME.markerColor,
  COMPLIANCE_THEMES.in.markerColor,
  COMPLIANCE_THEMES.out.markerColor,
];

/** The result as a phrase, for labels read aloud. */
export function resultSpoken(res: PublishedResult): string {
  if (res.kind === 'score') return `Score ${res.score} out of 100`;
  if (res.kind === 'compliance') return COMPLIANCE_LABEL[res.compliance];
  return 'No score published';
}

export const COMPLIANCE_NOTE =
  'Wyoming’s state inspection program publishes an in or out of compliance result for each inspection instead of a numeric score. We show that result as published.';
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run src/lib/__tests__/compliance.test.ts`
Expected: PASS — 10 tests.

Run: `npx tsc --noEmit`
Expected: no output.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/types.ts apps/web/src/scoring.ts apps/web/src/lib/compliance.ts apps/web/src/lib/__tests__/fixtures.ts apps/web/src/lib/__tests__/compliance.test.ts
git commit -m "web: model the result an agency publishes (score, compliance, or none)"
```

---

### Task 2: One result pill for cards, quick view, picker and suggestions

**Files:**
- Create: `apps/web/src/components/ResultPill.tsx`
- Modify: `apps/web/src/components/ResultCard.tsx`
- Modify: `apps/web/src/components/StackPicker.tsx`
- Modify: `apps/web/src/components/QuickView.tsx`
- Modify: `apps/web/src/components/CitySearch.tsx` (suggestion dot color only)
- Modify: `apps/web/src/pages/MapPage.tsx` (the List panel row only)
- Modify: `apps/web/src/lib/saved.ts` (server snapshot, so the quick view can be rendered in tests)
- Modify: `apps/web/src/styles.css`
- Test: `apps/web/src/components/__tests__/ResultPill.test.tsx`

**Interfaces:**
- Consumes: `publishedResult`, `rowResult`, `resultTheme`, `COMPLIANCE_LABEL` from `apps/web/src/lib/compliance.ts`; `row`, `wyRow` from `apps/web/src/lib/__tests__/fixtures.ts`.
- Produces: default export `ResultPill(props: { score: number | null; compliance?: Compliance | null; className: string })`. It renders a `<span>` with `className` (plus ` is-compliance` for an In/Out result), the result's marker colors, and one of: the score with sr-only " out of 100"; the text "In compliance" / "Out of compliance"; or a dash with sr-only "No score published".

- [ ] **Step 1: Write the failing test**

Create `apps/web/src/components/__tests__/ResultPill.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import ResultPill from '../ResultPill';
import ResultCard from '../ResultCard';
import StackPicker from '../StackPicker';
import QuickView from '../QuickView';
import { COMPLIANCE_THEMES } from '../../scoring';
import { row, wyRow } from '../../lib/__tests__/fixtures';

const html = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);

describe('ResultPill', () => {
  it('shows a score exactly as before', () => {
    const out = html(<ResultPill className="score-pill" score={97} />);
    expect(out).toContain('class="score-pill"');
    expect(out).toContain('97<span class="sr-only"> out of 100</span>');
  });

  it('shows a published compliance result with no number', () => {
    const out = html(<ResultPill className="score-pill" score={null} compliance="out" />);
    expect(out).toContain('class="score-pill is-compliance"');
    expect(out).toContain('Out of compliance');
    expect(out).toContain(COMPLIANCE_THEMES.out.markerColor);
    expect(out).not.toMatch(/100|\d/);
  });

  it('shows a dash and says so when nothing is published', () => {
    const out = html(<ResultPill className="sp-score" score={null} compliance={null} />);
    expect(out).toContain('<span aria-hidden="true">—</span>');
    expect(out).toContain('<span class="sr-only">No score published</span>');
  });
});

describe('result lists', () => {
  it('result card: Wyoming place shows its compliance result, the state, and no /100', () => {
    const out = html(<ResultCard restaurant={wyRow()} date />);
    expect(out).toContain('In compliance');
    expect(out).toContain('224 S Main ST, Lusk, WY');
    expect(out).toContain('No violations recorded');
    expect(out).not.toContain('out of 100');
  });

  it('result card: a place with neither a score nor a result shows the count and a neutral dash', () => {
    const r = wyRow({
      id: 'wy_laramie_county_CO211202',
      source: 'wy_laramie_county',
      latest_compliance: null,
      violation_history: [{ date: '2026-11-19', count: 3 }],
    });
    const out = html(<ResultCard restaurant={r} />);
    expect(out).toContain('3 violations recorded');
    expect(out).toContain('No score published');
    expect(out).not.toContain('compliance');
  });

  it('result card: South Dakota place is unchanged', () => {
    const out = html(<ResultCard restaurant={row({ latest_score: 96 })} />);
    expect(out).toContain('96<span class="sr-only"> out of 100</span>');
  });

  it('stack picker rows use the same pill', () => {
    const out = html(<StackPicker restaurants={[row(), wyRow({ latest_compliance: 'out' })]} onPick={() => {}} onClose={() => {}} />);
    expect(out).toContain('Out of compliance');
    expect(out).toContain('96<span class="sr-only"> out of 100</span>');
  });

  it('quick view: compliance replaces the number and the /100', () => {
    const out = html(<QuickView restaurant={wyRow()} onClose={() => {}} />);
    expect(out).toContain('class="qv-score is-compliance"');
    expect(out).toContain('In compliance');
    expect(out).not.toContain('/100');
    expect(out).not.toContain('No score published');
  });

  it('quick view: a scored place still shows its number over 100', () => {
    const out = html(<QuickView restaurant={row({ latest_score: 88 })} onClose={() => {}} />);
    expect(out).toContain('>88<');
    expect(out).toContain('/100');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/components/__tests__/ResultPill.test.tsx`
Expected: FAIL — `Failed to resolve import "../ResultPill"`.

- [ ] **Step 3: Let the saved-state hook render outside a browser**

The quick view includes the Save buttons, whose hook has no server snapshot, so `renderToStaticMarkup` throws "Missing getServerSnapshot". In `apps/web/src/lib/saved.ts`, replace:

```ts
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version
  );
```

with:

```ts
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
    // Same value outside a browser (tests, prerender): nothing is saved there
    () => version
  );
```

- [ ] **Step 4: Write the component**

Create `apps/web/src/components/ResultPill.tsx`:

```tsx
import { COMPLIANCE_LABEL, publishedResult, resultTheme } from '../lib/compliance';
import type { Compliance } from '../types';

interface Props {
  score: number | null;
  compliance?: Compliance | null;
  /** The pill style to use: score-pill, sp-score or score-pill-sm. */
  className: string;
}

/**
 * The published result of an inspection, in one pill: the score out of 100,
 * the agency's In/Out compliance result, or a dash when neither is published.
 */
export default function ResultPill({ score, compliance, className }: Props) {
  const res = publishedResult({ score, compliance });
  const theme = resultTheme(res);
  return (
    <span
      className={`${className}${res.kind === 'compliance' ? ' is-compliance' : ''}`}
      style={{ background: theme.markerColor, color: theme.onMarker }}
    >
      {res.kind === 'score' ? (
        <>
          {res.score}
          <span className="sr-only"> out of 100</span>
        </>
      ) : res.kind === 'compliance' ? (
        COMPLIANCE_LABEL[res.compliance]
      ) : (
        <>
          <span aria-hidden="true">—</span>
          <span className="sr-only">No score published</span>
        </>
      )}
    </span>
  );
}
```

- [ ] **Step 5: Use it in the result card**

In `apps/web/src/components/ResultCard.tsx`:

Remove the import `import { getScoreTheme } from '../scoring';` and add:

```tsx
import ResultPill from './ResultPill';
```

Delete the line `const theme = getScoreTheme(r.latest_score);`.

Replace:

```tsx
      <div className="score-pill" style={{ background: theme.markerColor, color: theme.onMarker }}>
        {r.latest_score ?? <span aria-hidden="true">—</span>}
        <span className="sr-only">{r.latest_score != null ? ' out of 100' : 'No score published'}</span>
      </div>
```

with:

```tsx
      <ResultPill className="score-pill" score={r.latest_score} compliance={r.latest_compliance} />
```

- [ ] **Step 6: Use it in the stack picker**

In `apps/web/src/components/StackPicker.tsx`:

Replace `import { getScoreTheme } from '../scoring';` with `import ResultPill from './ResultPill';`.

Replace:

```tsx
        {restaurants.map((r) => {
          const theme = getScoreTheme(r.latest_score);
          return (
            <button type="button" key={r.id} className="sp-row" onClick={() => onPick(r)}>
              <span className="sp-name">{r.name}</span>
              <span className="sp-score" style={{ background: theme.markerColor, color: theme.onMarker }}>
                {r.latest_score ?? <span aria-hidden="true">—</span>}
                <span className="sr-only">{r.latest_score != null ? ' out of 100' : 'No score published'}</span>
              </span>
            </button>
          );
        })}
```

with:

```tsx
        {restaurants.map((r) => (
          <button type="button" key={r.id} className="sp-row" onClick={() => onPick(r)}>
            <span className="sp-name">{r.name}</span>
            <ResultPill className="sp-score" score={r.latest_score} compliance={r.latest_compliance} />
          </button>
        ))}
```

- [ ] **Step 7: Use the model in the quick view**

In `apps/web/src/components/QuickView.tsx`:

Replace `import { getScoreTheme } from '../scoring';` with:

```tsx
import { COMPLIANCE_LABEL, resultTheme, rowResult } from '../lib/compliance';
```

Replace `const theme = getScoreTheme(r.latest_score);` with:

```tsx
  const result = rowResult(r);
  const theme = resultTheme(result);
```

Replace the whole `<div className="qv-score" …>…</div>` block with:

```tsx
        <div
          className={`qv-score${result.kind === 'compliance' ? ' is-compliance' : ''}`}
          style={{ background: theme.bg }}
        >
          {result.kind === 'compliance' ? (
            <span className="qv-compliance" style={{ color: theme.color }}>
              {COMPLIANCE_LABEL[result.compliance]}
            </span>
          ) : (
            <>
              <span className="qv-score-num" style={{ color: theme.color }}>
                {r.latest_score ?? <span aria-hidden="true">—</span>}
              </span>
              {r.latest_score != null ? (
                <span className="qv-score-denom">
                  <span aria-hidden="true">/100</span>
                  <span className="sr-only">out of 100</span>
                </span>
              ) : (
                <span className="sr-only">No score published</span>
              )}
            </>
          )}
        </div>
```

- [ ] **Step 8: Color the search suggestion dot and the map List rows**

In `apps/web/src/components/CitySearch.tsx`, replace `import { getScoreTheme } from '../scoring';` with:

```tsx
import { resultTheme, rowResult } from '../lib/compliance';
```

and replace `style={{ background: getScoreTheme(o.restaurant.latest_score).markerColor }}` with:

```tsx
                  style={{ background: resultTheme(rowResult(o.restaurant)).markerColor }}
```

In `apps/web/src/pages/MapPage.tsx`, add the import `import ResultPill from '../components/ResultPill';` and, in the `panel === 'list'` block, replace:

```tsx
                {inView.slice(0, listShown).map((r) => {
                  const theme = getScoreTheme(r.latest_score);
                  return (
                    <li key={r.id}>
```

with:

```tsx
                {inView.slice(0, listShown).map((r) => {
                  return (
                    <li key={r.id}>
```

and replace:

```tsx
                        <span className="sp-score" style={{ background: theme.markerColor, color: theme.onMarker }}>
                          {r.latest_score ?? <span aria-hidden="true">—</span>}
                          <span className="sr-only">
                            {r.latest_score != null ? ' out of 100' : 'No score published'}
                          </span>
                        </span>
```

with:

```tsx
                        <ResultPill className="sp-score" score={r.latest_score} compliance={r.latest_compliance} />
```

(`getScoreTheme` is still imported in `MapPage.tsx` until Task 4 removes its last use.)

- [ ] **Step 9: Add the styles**

Append to `apps/web/src/styles.css`:

```css
/* An In/Out compliance result is words, not a number: smaller type, room to wrap */
.score-pill.is-compliance,
.sp-score.is-compliance,
.score-pill-sm.is-compliance {
  max-width: 96px;
  padding: 6px 8px;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.2;
  letter-spacing: 0;
  text-align: center;
  white-space: normal;
}

.qv-score.is-compliance {
  width: 82px;
  padding: 10px 6px;
  justify-content: center;
}

.qv-compliance {
  font-size: 12px;
  font-weight: 800;
  line-height: 1.2;
  text-align: center;
}
```

- [ ] **Step 10: Run the tests to verify they pass**

Run: `npx vitest run src/components/__tests__/ResultPill.test.tsx`
Expected: PASS — 9 tests.

Run: `npx tsc --noEmit`
Expected: no output.

- [ ] **Step 11: Commit**

```bash
git add apps/web/src/lib/saved.ts apps/web/src/components/ResultPill.tsx apps/web/src/components/__tests__/ResultPill.test.tsx apps/web/src/components/ResultCard.tsx apps/web/src/components/StackPicker.tsx apps/web/src/components/QuickView.tsx apps/web/src/components/CitySearch.tsx apps/web/src/pages/MapPage.tsx apps/web/src/styles.css
git commit -m "web: one result pill shows a score, a compliance result, or neither"
```

---

### Task 3: Report page, severity wording and source labels for Wyoming

**Files:**
- Modify: `apps/web/src/lib/inspection.ts`
- Modify: `apps/web/src/lib/sources.ts`
- Modify: `apps/web/src/lib/sourceHealth.ts`
- Modify: `apps/web/src/lib/meta.ts` (`restaurantMeta` only)
- Modify: `apps/web/src/components/RestaurantReport.tsx`
- Modify: `apps/web/src/styles.css`
- Test: `apps/web/src/lib/__tests__/inspection.test.ts` (add cases)
- Test: `apps/web/src/components/__tests__/RestaurantReport.test.tsx`

**Interfaces:**
- Consumes: `publishedResult`, `resultTheme`, `COMPLIANCE_LABEL`, `COMPLIANCE_NOTE` from `lib/compliance.ts`; `ResultPill` from Task 2; `wyRow` from fixtures.
- Produces:
  - `SeverityBasis` gains `'wyoming'`; `severityBasis(source, code)` returns `'wyoming'` for any source starting with `wy_`; `BASIS_SHORT.wyoming`, `BASIS_EXPLANATION.wyoming`.
  - `WY_WDA_SEARCH: string` and `publishesScores(source: string): boolean` exported from `lib/sources.ts`.
  - `officialSource()` returns agency `Wyoming Department of Agriculture, Consumer Health Services` for `wy_wda`.

- [ ] **Step 1: Write the failing tests**

Append to `apps/web/src/lib/__tests__/inspection.test.ts` (the imports it needs are already at the top of the file, except `restaurantMeta`, `publishesScores` and `RestaurantDetail` — add `import { restaurantMeta } from '../meta';`, change the sources import to `import { officialSource, publishesScores } from '../sources';`, and add `RestaurantDetail` to the existing `import type { RestaurantIndex } from '../../types';` line):

```ts
describe('Wyoming records', () => {
  it('never reads a Wyoming code as an official severity mark, even a short item number', () => {
    expect(severityBasis('wy_wda', '7-3(a)(b)')).toBe('wyoming');
    expect(severityBasis('wy_laramie_county', '21')).toBe('wyoming');
    expect(severityLabel(v('21', 'critical'), 'wy_laramie_county')).toBe('Severity not published');
    expect(publishedSeverity(v('7-3(a)(b)', 'unclassified'), 'wy_wda')).toBe('not-published');
  });

  it('says the official record, not the state portal, publishes no severity', () => {
    const f = inspectionFindings({ violations: [v('7-3(a)(b)', 'unclassified')], violation_count: 1 }, 'wy_wda');
    expect(f).toEqual({ kind: 'itemized', count: 1, critical: 0, unpublished: 1, listed: null });
    expect(findingsSentence(f, { source: 'wy_wda' })).toBe(
      '1 violation recorded on this inspection. The official record does not publish a severity for it.'
    );
  });

  it('names the Wyoming agency and links its public search', () => {
    const s = officialSource({ id: 'wy_wda_x', source: 'wy_wda' });
    expect(s.agency).toBe('Wyoming Department of Agriculture, Consumer Health Services');
    expect(s.url).toBe('https://wda.safefoodinspection.com/Inspection/publicinspectionsearch.aspx');
    expect(s.deepLink).toBe(false);
  });

  it('knows which sources publish scores', () => {
    expect(publishesScores('sd_doh')).toBe(true);
    expect(publishesScores('sf_sweeps')).toBe(true);
    expect(publishesScores('wy_wda')).toBe(false);
    expect(publishesScores('wy_teton_county')).toBe(false);
  });

  it('names the Wyoming agency in source notices', () => {
    const [n] = sourceNotices(
      { sources: { wy_wda: { status: 'failure', finished_at: '2026-12-05T14:30:00Z', restaurants_upserted: null, inspections_upserted: null, error: 'x' } } },
      new Date('2026-12-05T18:00:00Z')
    );
    expect(n).toMatch(/^The last check of Wyoming Department of Agriculture, Consumer Health Services records .* failed/);
  });

  it('describes a compliance result in page metadata without inventing a score', () => {
    const detail = {
      id: 'wy_wda_bloomers-llc-224-s-main-st-lusk',
      name: 'BLOOMERS, LLC',
      address: '224 S Main ST',
      city: 'Lusk',
      state: 'WY',
      source: 'wy_wda',
      inspections: [
        { date: '2026-11-19', score: null, grade: null, inspection_type: 'Routine', comments: '', violation_count: 0, violations: [], compliance: 'in' },
      ],
    } as unknown as RestaurantDetail;
    const meta = restaurantMeta(detail);
    expect(meta.description).toContain('Latest inspection November 19, 2026, found in compliance, no violations recorded.');
    expect(meta.description).toContain('Wyoming Department of Agriculture, Consumer Health Services');
    expect(meta.description).not.toMatch(/score/i);
    expect(meta.title).toBe('BLOOMERS, LLC — Lusk, WY health inspections | DineSafeSD');
  });
});
```

Create `apps/web/src/components/__tests__/RestaurantReport.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import RestaurantReport from '../RestaurantReport';
import { wyRow } from '../../lib/__tests__/fixtures';
import type { Inspection, RestaurantDetail } from '../../types';

const inspection = (over: Partial<Inspection>): Inspection => ({
  date: '2026-11-19',
  score: null,
  grade: null,
  inspection_type: 'Routine',
  comments: '',
  violation_count: 0,
  violations: [],
  ...over,
});

const detail = (inspections: Inspection[], over: Partial<RestaurantDetail> = {}): RestaurantDetail => ({
  ...wyRow(),
  inspection_count: inspections.length,
  inspections,
  ...over,
});

describe('report page for a Wyoming establishment', () => {
  it('shows the published compliance result and no number', () => {
    const out = renderToStaticMarkup(
      <RestaurantReport
        restaurant={detail([
          inspection({ date: '2026-11-19', compliance: 'in' }),
          inspection({
            date: '2025-10-23',
            compliance: 'out',
            violation_count: 1,
            violations: [{ code: '7-3(a)(b)', description: 'Sanitizer — test strips missing', severity: 'unclassified', corrected: false }],
          }),
        ])}
      />
    );
    expect(out).toContain('Published result: In compliance');
    expect(out).toContain('publishes an in or out of compliance result');
    expect(out).toContain('Out of compliance');
    expect(out).toContain('Severity not published');
    expect(out).toContain('Wyoming record citation');
    expect(out).toContain('Wyoming Department of Agriculture, Consumer Health Services');
    expect(out).toContain('224 S Main ST, Lusk, WY 82225');
    expect(out).not.toContain('out of 100');
    expect(out).not.toContain('No inspection score has been published');
    expect(out).not.toContain('Average score');
  });

  it('says the agency publishes no score when a record has neither a score nor a result', () => {
    const out = renderToStaticMarkup(
      <RestaurantReport
        restaurant={detail(
          [inspection({ violation_count: 2 })],
          { source: 'wy_laramie_county', id: 'wy_laramie_county_CO211202', latest_compliance: null }
        )}
      />
    );
    expect(out).toContain('This agency does not publish inspection scores');
    expect(out).toContain('2 violations recorded on this inspection');
    expect(out).not.toContain('Published result');
  });

  it('keeps the South Dakota wording for an unscored South Dakota record', () => {
    const out = renderToStaticMarkup(
      <RestaurantReport restaurant={detail([inspection({})], { source: 'sd_doh', state: 'SD', id: 'sd_doh_x', latest_compliance: null })} />
    );
    expect(out).toContain('No inspection score has been published');
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/lib/__tests__/inspection.test.ts src/components/__tests__/RestaurantReport.test.tsx`
Expected: FAIL — `publishesScores` is not exported; the Wyoming assertions fail.

- [ ] **Step 3: Teach severity wording about Wyoming**

In `apps/web/src/lib/inspection.ts`:

In the `SeverityBasis` doc comment, add this bullet after the `'portal'` bullet:

```ts
 * - 'wyoming'      Any Wyoming source. Wyoming records cite the rule or the
 *                  checklist item violated and publish no severity, so none
 *                  is shown, whatever the code looks like.
```

Replace the type and function:

```ts
export type SeverityBasis = 'sweeps' | 'scoresheet' | 'portal' | 'wyoming';

export function severityBasis(source: string, code: string): SeverityBasis {
  if (source === 'sf_sweeps') return 'sweeps';
  if (source.startsWith('wy_')) return 'wyoming';
  return /^\d{1,2}$/.test(code.trim()) ? 'scoresheet' : 'portal';
}
```

In `publishedSeverity`, replace `if (severityBasis(source, v.code) === 'portal') return 'not-published';` with:

```ts
  const basis = severityBasis(source, v.code);
  if (basis === 'portal' || basis === 'wyoming') return 'not-published';
```

Add to `BASIS_SHORT`:

```ts
  wyoming: 'Wyoming record citation',
```

Add to `BASIS_EXPLANATION`:

```ts
  wyoming:
    'Wyoming inspection records cite the rule violated (for example 7-3(a)(b)) but do not publish a severity. We show the citation and the inspector’s notes and do not assign a severity.',
```

In `findingsSentence`, inside `case 'itemized':`, replace:

```ts
      if (f.unpublished === f.count) {
        return `${head}. The state portal does not publish a severity for ${those}.`;
      }
```

with:

```ts
      if (f.unpublished === f.count) {
        const who = ctx.source?.startsWith('wy_') ? 'The official record' : 'The state portal';
        return `${head}. ${who} does not publish a severity for ${those}.`;
      }
```

Replace `CRITICAL_FILTER_NOTE` with:

```ts
export const CRITICAL_FILTER_NOTE =
  'Only Sioux Falls reports and South Dakota scoresheets mark violations critical. The South Dakota portal, the source of most statewide latest inspections, does not publish a severity, and neither do Wyoming records.';
```

- [ ] **Step 4: Add the Wyoming source labels**

In `apps/web/src/lib/sources.ts`, after `SD_DOH_SEARCH` add:

```ts
// Wyoming's state portal runs on the same platform as SD DOH: a postback
// search with no per-establishment URL.
export const WY_WDA_SEARCH =
  'https://wda.safefoodinspection.com/Inspection/publicinspectionsearch.aspx';

/** Wyoming agencies publish no numeric inspection score. */
export function publishesScores(source: string): boolean {
  return !source.startsWith('wy_');
}
```

In `officialSource`, before the final `return {` add:

```ts
  if (r.source === 'wy_wda') {
    return {
      agency: 'Wyoming Department of Agriculture, Consumer Health Services',
      portalName: 'Wyoming Consumer Health Services inspection search',
      url: WY_WDA_SEARCH,
      deepLink: false,
    };
  }
```

In `apps/web/src/lib/sourceHealth.ts`, add to `AGENCY`:

```ts
  wy_wda: 'Wyoming Department of Agriculture, Consumer Health Services',
```

- [ ] **Step 5: Mention a compliance result in page metadata**

In `apps/web/src/lib/meta.ts`, in `restaurantMeta`, replace:

```ts
    if (latest.score != null) bits.push(`score ${latest.score} out of 100`);
```

with:

```ts
    if (latest.score != null) bits.push(`score ${latest.score} out of 100`);
    else if (latest.compliance === 'in') bits.push('found in compliance');
    else if (latest.compliance === 'out') bits.push('found out of compliance');
```

- [ ] **Step 6: Render compliance on the report**

In `apps/web/src/components/RestaurantReport.tsx`:

Replace `import { getScoreTheme } from '../scoring';` with:

```tsx
import ResultPill from './ResultPill';
import { COMPLIANCE_LABEL, COMPLIANCE_NOTE, publishedResult, resultTheme } from '../lib/compliance';
```

Replace `import { officialSource } from '../lib/sources';` with:

```tsx
import { officialSource, publishesScores } from '../lib/sources';
```

Replace `const BASIS_ORDER: SeverityBasis[] = ['sweeps', 'scoresheet', 'portal'];` with:

```tsx
const BASIS_ORDER: SeverityBasis[] = ['sweeps', 'scoresheet', 'portal', 'wyoming'];
```

Delete the whole `function ScorePill(...) { ... }`.

In `InspectionCard`, replace `<ScorePill score={inspection.score} />` with:

```tsx
        <ResultPill className="score-pill-sm" score={inspection.score} compliance={inspection.compliance} />
```

In `RestaurantReport`, replace:

```tsx
  const scoreTheme = getScoreTheme(scored?.score ?? null);
```

with:

```tsx
  // Headline result: the most recent score if any inspection has one;
  // otherwise the latest inspection's published In/Out result; otherwise none.
  const headline = publishedResult({
    score: scored?.score ?? null,
    compliance: scored ? null : latest?.compliance,
  });
  const headlineTheme = resultTheme(headline);
```

Replace the block from `<div className="detail-score">` through its closing `</div>` (the one that ends just before `{hasCritical ? (`) with:

```tsx
            <div className="detail-score">
              <div
                className={`score-badge-lg${headline.kind === 'compliance' ? ' is-compliance' : ''}`}
                style={{ background: headlineTheme.markerColor, color: headlineTheme.onMarker }}
              >
                {headline.kind === 'score' ? (
                  headline.score
                ) : headline.kind === 'compliance' ? (
                  <span aria-hidden="true">{headline.compliance === 'in' ? 'In' : 'Out'}</span>
                ) : (
                  <span aria-hidden="true">—</span>
                )}
              </div>
              <div className="detail-score-text">
                <p className="detail-score-label">
                  {headline.kind === 'score' ? (
                    <>Inspection score: {headline.score} out of 100</>
                  ) : headline.kind === 'compliance' ? (
                    <>Published result: {COMPLIANCE_LABEL[headline.compliance]}</>
                  ) : publishesScores(r.source) ? (
                    <>No inspection score has been published</>
                  ) : (
                    <>This agency does not publish inspection scores</>
                  )}
                </p>
                {headline.kind === 'compliance' && <p className="detail-note">{COMPLIANCE_NOTE}</p>}
                {scoreIsOlder && (
                  <p className="detail-note">
                    This score is from the {longDate(scored!.date)} inspection. No score is published
                    for the latest inspection.
                  </p>
                )}
                {r.average_score != null && (
                  <p className="detail-note">
                    Average score {r.average_score.toFixed(1)} over {r.inspection_count} inspection
                    {r.inspection_count === 1 ? '' : 's'} on record
                  </p>
                )}
              </div>
            </div>
```

In the `hasCritical` branch, replace `{findingsSentence(latestFindings!)}` with `{findingsSentence(latestFindings!, { source: r.source })}`.

Append to `apps/web/src/styles.css`:

```css
.score-badge-lg.is-compliance {
  font-size: 22px;
  letter-spacing: 0;
}
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `npx vitest run src/lib/__tests__/inspection.test.ts src/components/__tests__/RestaurantReport.test.tsx`
Expected: PASS — all existing inspection tests plus 6 new, and 3 report tests.

Run: `npx vitest run`
Expected: PASS — every file.

Run: `npx tsc --noEmit && npx tsc --noEmit -p tsconfig.scripts.json`
Expected: no output.

- [ ] **Step 8: Commit**

```bash
git add apps/web/src/lib/inspection.ts apps/web/src/lib/sources.ts apps/web/src/lib/sourceHealth.ts apps/web/src/lib/meta.ts apps/web/src/components/RestaurantReport.tsx apps/web/src/styles.css apps/web/src/lib/__tests__/inspection.test.ts apps/web/src/components/__tests__/RestaurantReport.test.tsx
git commit -m "web: report page and source labels for Wyoming compliance records"
```

---

### Task 4: Map pins, cluster rings and legend for compliance results

**Files:**
- Create: `apps/web/src/lib/mapFeatures.ts`
- Modify: `apps/web/src/pages/MapPage.tsx`
- Test: `apps/web/src/lib/__tests__/mapFeatures.test.ts`

**Interfaces:**
- Consumes: `rowResult`, `resultTheme`, `resultTier`, `resultSpoken`, `RESULT_TIER_COLORS`, `COMPLIANCE_NOTE` from `lib/compliance.ts`; `COMPLIANCE_THEMES` from `scoring.ts`.
- Produces:
  - `toFeatureCollection(restaurants: Restaurant[]): GeoJSON.FeatureCollection` — each feature has `properties: { id, name, color, tier }`.
  - `dotLabel(r: Restaurant): string` — the accessible name of a single-restaurant marker.
  - `tierCounts(props: Record<string, number>): number[]` — reads `t0…t7` from a cluster's properties.

- [ ] **Step 1: Write the failing test**

Create `apps/web/src/lib/__tests__/mapFeatures.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { dotLabel, tierCounts, toFeatureCollection } from '../mapFeatures';
import { COMPLIANCE_THEMES, NO_SCORE_THEME, getScoreTheme } from '../../scoring';
import { row, wyRow } from './fixtures';

describe('map features', () => {
  const fc = toFeatureCollection([
    row({ id: 'a', latest_score: 97 }),
    wyRow({ id: 'b', latest_compliance: 'in' }),
    wyRow({ id: 'c', latest_compliance: 'out' }),
    wyRow({ id: 'd', latest_compliance: null }),
  ]);
  const props = fc.features.map((f) => f.properties as { id: string; color: string; tier: number });

  it('colors a scored place from the score ramp', () => {
    expect(props[0]).toMatchObject({ id: 'a', color: getScoreTheme(97).markerColor, tier: 0 });
  });

  it('gives In, Out and no-result places their own colors and tiers', () => {
    expect(props[1]).toMatchObject({ color: COMPLIANCE_THEMES.in.markerColor, tier: 6 });
    expect(props[2]).toMatchObject({ color: COMPLIANCE_THEMES.out.markerColor, tier: 7 });
    expect(props[3]).toMatchObject({ color: NO_SCORE_THEME.markerColor, tier: 5 });
  });

  it('places each point at the record’s coordinates', () => {
    expect(fc.features[1].geometry).toEqual({ type: 'Point', coordinates: [-104.452, 42.762] });
  });

  it('names a dot by its published result', () => {
    expect(dotLabel(row({ name: 'TEST CAFE', city: 'Pierre', latest_score: 97 }))).toBe('TEST CAFE, Pierre. Score 97 out of 100.');
    expect(dotLabel(wyRow({ latest_compliance: 'out' }))).toBe('BLOOMERS, LLC, Lusk. Out of compliance.');
    expect(dotLabel(wyRow({ latest_compliance: null }))).toBe('BLOOMERS, LLC, Lusk. No score published.');
  });

  it('reads all eight tier counts from a cluster, treating missing ones as zero', () => {
    expect(tierCounts({ t0: 3, t6: 2, t7: 1 })).toEqual([3, 0, 0, 0, 0, 0, 2, 1]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/lib/__tests__/mapFeatures.test.ts`
Expected: FAIL — `Failed to resolve import "../mapFeatures"`.

- [ ] **Step 3: Write the module**

Create `apps/web/src/lib/mapFeatures.ts`:

```ts
import { RESULT_TIER_COLORS, resultSpoken, resultTheme, resultTier, rowResult } from './compliance';
import type { Restaurant } from '../types';

// How a restaurant is drawn on the map. A dot takes the color of the result
// its agency published; `tier` lets a cluster ring count its mix.

export function toFeatureCollection(restaurants: Restaurant[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: restaurants.map((r) => {
      const res = rowResult(r);
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [r.longitude, r.latitude] },
        properties: {
          id: r.id,
          name: r.name,
          color: resultTheme(res).markerColor,
          tier: resultTier(res),
        },
      };
    }),
  };
}

/** Accessible name of a single-restaurant marker. */
export function dotLabel(r: Pick<Restaurant, 'name' | 'city' | 'latest_score' | 'latest_compliance'>): string {
  return `${r.name}, ${r.city}. ${resultSpoken(rowResult(r))}.`;
}

/** Per-tier counts (t0…tN) from a cluster feature's properties. */
export function tierCounts(props: Record<string, number>): number[] {
  return RESULT_TIER_COLORS.map((_, i) => props[`t${i}`] || 0);
}
```

- [ ] **Step 4: Use it in the map**

In `apps/web/src/pages/MapPage.tsx`:

Replace the import line `import { getScoreTheme, TIERS, SCORE_BANDS, NO_SCORE_THEME } from '../scoring';` with:

```tsx
import { SCORE_BANDS, NO_SCORE_THEME, COMPLIANCE_THEMES } from '../scoring';
import { COMPLIANCE_LABEL, RESULT_TIER_COLORS } from '../lib/compliance';
import { dotLabel, tierCounts, toFeatureCollection } from '../lib/mapFeatures';
```

Delete these three things, which the new module replaces: the local `function toFeatureCollection(...) { ... }`; the comment block and `function scoreTier(...) { ... }`; and the line `const TIER_COLORS = [...TIERS.map((t) => t.theme.markerColor), '#94a3b8'];`.

Replace the comment above `donutElement` with:

```tsx
// SVG donut for a cluster: ring segments proportional to each result tier's
// share (score bands best to worst, then no result, in and out of
// compliance), count in the hole.
```

Inside `donutElement`, replace both occurrences of `TIER_COLORS[i]` with `RESULT_TIER_COLORS[i]`.

Replace:

```tsx
        clusterProperties: {
          t0: tierCounter(0), t1: tierCounter(1), t2: tierCounter(2),
          t3: tierCounter(3), t4: tierCounter(4), t5: tierCounter(5),
        },
```

with:

```tsx
        clusterProperties: Object.fromEntries(
          RESULT_TIER_COLORS.map((_, i) => [`t${i}`, tierCounter(i)])
        ),
```

Replace:

```tsx
            const counts = [props.t0, props.t1, props.t2, props.t3, props.t4, props.t5].map(
              (c) => c || 0
            );
```

with:

```tsx
            const counts = tierCounts(props);
```

Replace:

```tsx
            const score =
              r.latest_score != null ? `Score ${r.latest_score} out of 100` : 'No score published';
            addMarker(key, el, [r.longitude, r.latitude], `${r.name}, ${r.city}. ${score}.`, () => {
```

with:

```tsx
            addMarker(key, el, [r.longitude, r.latitude], dotLabel(r), () => {
```

In the legend panel, directly after the closing `</ul>` of `<ul className="legend-list">`, add:

```tsx
              <div className="mf-label">Wyoming: published result</div>
              <ul className="legend-list">
                <li>
                  <span className="legend-dot" style={{ background: COMPLIANCE_THEMES.in.markerColor }} />
                  {COMPLIANCE_LABEL.in}
                </li>
                <li>
                  <span className="legend-dot" style={{ background: COMPLIANCE_THEMES.out.markerColor }} />
                  {COMPLIANCE_LABEL.out}
                </li>
              </ul>
              <p className="legend-note">
                Wyoming agencies publish no score. The state shows whether a place was in or out of
                compliance at its latest inspection; places with no published result use the gray dot.
              </p>
```

In the same panel, replace the sentence `the ring colors show their mix of scores.` with `the ring colors show their mix of results.`

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/lib/__tests__/mapFeatures.test.ts`
Expected: PASS — 5 tests.

Run: `npx tsc --noEmit`
Expected: no output. (If `tsc` reports `getScoreTheme` or `TIERS` unused or missing in `MapPage.tsx`, an old use was left behind — remove it.)

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/lib/mapFeatures.ts apps/web/src/lib/__tests__/mapFeatures.test.ts apps/web/src/pages/MapPage.tsx
git commit -m "web: map pins, cluster rings and legend carry compliance results"
```

---

### Task 5: Filters leave no-score places visible; hide out of compliance

**Files:**
- Create: `apps/web/src/lib/filters.ts`
- Modify: `apps/web/src/pages/MapPage.tsx`
- Modify: `apps/web/src/pages/SearchPage.tsx`
- Modify: `apps/web/src/pages/LatestPage.tsx`
- Test: `apps/web/src/lib/__tests__/filters.test.ts`

**Interfaces:**
- Consumes: `ScoreTheme`, `getScoreTheme` from `scoring.ts`; `Restaurant` type; fixtures.
- Produces:
  - `interface MapFilters { minScore: 'all' | '90' | '95'; noCritical: boolean; hideOutOfCompliance: boolean; favoritesOnly: boolean; excluded: string[] }`
  - `NO_FILTERS: MapFilters`
  - `passesMapFilters(r: Restaurant, f: MapFilters, isFavorite: (id: string) => boolean): boolean`
  - `activeMapFilterCount(f: MapFilters): number`
  - `type ScoreFilter = 'all' | '95' | '90' | 'below90'`
  - `matchesScoreFilter(r: Pick<Restaurant, 'latest_score'>, f: ScoreFilter): boolean`
  - `matchesScoreBand(score: number | null, band: { key: string; theme: ScoreTheme } | null): boolean`
  - `isOutOfCompliance(r: Pick<Restaurant, 'latest_score' | 'latest_compliance'>): boolean`
  - `NO_SCORE_NOTE: string`

- [ ] **Step 1: Write the failing test**

Create `apps/web/src/lib/__tests__/filters.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  NO_FILTERS,
  NO_SCORE_NOTE,
  activeMapFilterCount,
  isOutOfCompliance,
  matchesScoreBand,
  matchesScoreFilter,
  passesMapFilters,
} from '../filters';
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/lib/__tests__/filters.test.ts`
Expected: FAIL — `Failed to resolve import "../filters"`.

- [ ] **Step 3: Write the module**

Create `apps/web/src/lib/filters.ts`:

```ts
import { rowResult } from './compliance';
import type { ScoreTheme } from '../scoring';
import { getScoreTheme } from '../scoring';
import type { Restaurant } from '../types';

// Filter rules shared by the map, Search and Latest. A score filter is a
// statement about scores, so it only removes places that have one: an agency
// that publishes no score (all of Wyoming) is never filtered out by it.

export interface MapFilters {
  minScore: 'all' | '90' | '95';
  noCritical: boolean;
  hideOutOfCompliance: boolean;
  favoritesOnly: boolean;
  excluded: string[]; // violation category keys to exclude
}

export const NO_FILTERS: MapFilters = {
  minScore: 'all',
  noCritical: false,
  hideOutOfCompliance: false,
  favoritesOnly: false,
  excluded: [],
};

export const NO_SCORE_NOTE =
  'Wyoming agencies do not publish scores, so Wyoming places stay in view whatever score you choose.';

/** The agency's own "out of compliance" result on the latest inspection. */
export function isOutOfCompliance(r: Pick<Restaurant, 'latest_score' | 'latest_compliance'>): boolean {
  const res = rowResult(r);
  return res.kind === 'compliance' && res.compliance === 'out';
}

export function passesMapFilters(
  r: Restaurant,
  f: MapFilters,
  isFavorite: (id: string) => boolean
): boolean {
  if (f.minScore !== 'all' && r.latest_score != null && r.latest_score < Number(f.minScore)) return false;
  if (f.noCritical && r.has_critical_violations) return false;
  if (f.hideOutOfCompliance && isOutOfCompliance(r)) return false;
  if (f.favoritesOnly && !isFavorite(r.id)) return false;
  if (f.excluded.length && r.violation_categories.some((c) => f.excluded.includes(c))) return false;
  return true;
}

export function activeMapFilterCount(f: MapFilters): number {
  return (
    (f.minScore !== 'all' ? 1 : 0) +
    (f.noCritical ? 1 : 0) +
    (f.hideOutOfCompliance ? 1 : 0) +
    (f.favoritesOnly ? 1 : 0) +
    f.excluded.length
  );
}

export type ScoreFilter = 'all' | '95' | '90' | 'below90';

export function matchesScoreFilter(r: Pick<Restaurant, 'latest_score'>, f: ScoreFilter): boolean {
  if (f === 'all' || r.latest_score == null) return true;
  if (f === 'below90') return r.latest_score < 90;
  return r.latest_score >= Number(f);
}

/**
 * Latest feed band filter. `band.key === 'none'` asks for places with no
 * score; any other band keeps places in that band plus places with no score.
 */
export function matchesScoreBand(
  score: number | null,
  band: { key: string; theme: ScoreTheme } | null
): boolean {
  if (!band) return true;
  if (band.key === 'none') return score == null;
  // same band lookup the map and legend use, so the filter can't drift
  return score == null || getScoreTheme(score) === band.theme;
}
```

- [ ] **Step 4: Use it on the map**

In `apps/web/src/pages/MapPage.tsx`:

Delete the local `export interface MapFilters { ... }`, `const NO_FILTERS: MapFilters = { ... }`, and `function passesFilters(...) { ... }`.

Add the import:

```tsx
import { NO_FILTERS, NO_SCORE_NOTE, activeMapFilterCount, passesMapFilters } from '../lib/filters';
import type { MapFilters } from '../lib/filters';
```

Replace `.filter((r) => passesFilters(r, filters));` with `.filter((r) => passesMapFilters(r, filters, isFavorite));`.

Replace:

```tsx
  const filtering =
    filters.minScore !== 'all' ||
    filters.noCritical ||
    filters.favoritesOnly ||
    filters.excluded.length > 0;
  const activeFilterCount =
    (filters.minScore !== 'all' ? 1 : 0) +
    (filters.noCritical ? 1 : 0) +
    (filters.favoritesOnly ? 1 : 0) +
    filters.excluded.length;
```

with:

```tsx
  const activeFilterCount = activeMapFilterCount(filters);
  const filtering = activeFilterCount > 0;
```

In the filters panel, directly after the closing `</div>` of the `mf-chips` that holds the `Any` / `90+` / `95+` chips, add:

```tsx
                {filters.minScore !== 'all' && <p className="legend-note">{NO_SCORE_NOTE}</p>}
```

In the `aria-labelledby="mf-crit"` group, directly after the "Hide places with critical violations" `</button>`, add:

```tsx
                  <button
                    type="button"
                    className={`filter-chip${filters.hideOutOfCompliance ? ' active' : ''}`}
                    aria-pressed={filters.hideOutOfCompliance}
                    onClick={() =>
                      setFilters((f) => ({ ...f, hideOutOfCompliance: !f.hideOutOfCompliance }))
                    }
                  >
                    Hide out of compliance
                  </button>
```

- [ ] **Step 5: Use it on Search**

In `apps/web/src/pages/SearchPage.tsx`:

Add the import:

```tsx
import { NO_SCORE_NOTE, isOutOfCompliance, matchesScoreFilter } from '../lib/filters';
import type { ScoreFilter } from '../lib/filters';
```

Delete the local `type ScoreFilter = 'all' | '95' | '90' | 'below90';` and the local `function matchesScore(...) { ... }`.

Replace `type ParamKey = 'q' | 'city' | 'score' | 'critical' | 'saved' | 'sort';` with:

```tsx
  type ParamKey = 'q' | 'city' | 'score' | 'critical' | 'compliance' | 'saved' | 'sort';
```

After the `setCriticalOnly` line add:

```tsx
  const hideOut = params.get('compliance') === 'hide';
  const setHideOut = (v: boolean) => setParam('compliance', v ? 'hide' : '');
```

Replace:

```tsx
  const secondaryCount =
    (score !== 'all' ? 1 : 0) + (criticalOnly ? 1 : 0) + (savedOnly !== 'none' ? 1 : 0);
```

with:

```tsx
  const secondaryCount =
    (score !== 'all' ? 1 : 0) + (criticalOnly ? 1 : 0) + (hideOut ? 1 : 0) + (savedOnly !== 'none' ? 1 : 0);
```

Replace the two clear helpers:

```tsx
  const clearSecondary = () => clearParams(['score', 'critical', 'compliance', 'saved']);
  const clearFilters = () => clearParams(['score', 'critical', 'compliance', 'saved', 'city']);
```

In the `useMemo` that builds results, replace `list = list.filter((r) => matchesScore(r, score));` with:

```tsx
    if (hideOut) list = list.filter((r) => !isOutOfCompliance(r));
    list = list.filter((r) => matchesScoreFilter(r, score));
```

and add `hideOut` to that `useMemo`'s dependency array, after `criticalOnly`.

After the `if (criticalOnly) active.push(...)` statement add:

```tsx
  if (hideOut) active.push({ label: 'Hiding out of compliance', remove: () => setHideOut(false) });
```

In the "More filters" panel, directly after the closing `</div>` of the `mf-chips` in the `aria-labelledby="sf-score"` group, add:

```tsx
            {score !== 'all' && <p className="legend-note">{NO_SCORE_NOTE}</p>}
```

In the `aria-labelledby="sf-insp"` group, directly after the "Critical violations" `</button>`, add:

```tsx
              <button
                type="button"
                className={`filter-chip${hideOut ? ' active' : ''}`}
                aria-pressed={hideOut}
                onClick={() => setHideOut(!hideOut)}
              >
                Hide out of compliance
              </button>
```

- [ ] **Step 6: Use it on Latest**

In `apps/web/src/pages/LatestPage.tsx`:

Add the import:

```tsx
import { NO_SCORE_NOTE, matchesScoreBand } from '../lib/filters';
```

Replace:

```tsx
        // same band lookup the map and legend use, so the filter can't drift
        (!tier || getScoreTheme(r.latest_score) === tier.theme)
```

with:

```tsx
        matchesScoreBand(r.latest_score, tier)
```

Directly after the closing `</div>` of `<div className="field-row">`, add:

```tsx
      {tier && tier.key !== 'none' && <p className="legend-note">{NO_SCORE_NOTE}</p>}
```

(`getScoreTheme` stays imported: the `TIERS` constant at the top of the file still uses it.)

- [ ] **Step 7: Run the tests to verify they pass**

Run: `npx vitest run src/lib/__tests__/filters.test.ts`
Expected: PASS — 9 tests.

Run: `npx tsc --noEmit`
Expected: no output.

- [ ] **Step 8: Commit**

```bash
git add apps/web/src/lib/filters.ts apps/web/src/lib/__tests__/filters.test.ts apps/web/src/pages/MapPage.tsx apps/web/src/pages/SearchPage.tsx apps/web/src/pages/LatestPage.tsx
git commit -m "web: score filters keep no-score places; add hide out of compliance"
```

---

### Task 6: Show the state after the city; keep same-named towns in different states apart

Buffalo and Hudson exist in both South Dakota and Wyoming. Today cities are keyed by lower-cased name alone, so they would merge into one city option and one map footprint spanning both states.

**Files:**
- Modify: `apps/web/src/lib/search.ts`
- Modify: `apps/web/src/components/CitySearch.tsx`
- Modify: `apps/web/src/components/StackPicker.tsx`
- Modify: `apps/web/src/components/QuickView.tsx`
- Modify: `apps/web/src/pages/MapPage.tsx`
- Modify: `apps/web/src/pages/SearchPage.tsx`
- Modify: `apps/web/src/pages/LatestPage.tsx`
- Modify: `apps/web/src/lib/report.ts` (the wrong-location email hard-codes "SD")
- Test: `apps/web/src/lib/__tests__/cities.test.ts`

**Interfaces:**
- Consumes: fixtures.
- Produces:
  - `cityKey(r: Pick<Restaurant, 'city' | 'state'>): string` — lower-cased city for South Dakota (existing `?city=` links keep working), `"<city>, <st>"` lower-cased for any other state.
  - `CityOption` gains `state: string` and `label: string` (`"Lusk, WY"`).
  - `inCity(r: Pick<Restaurant, 'city' | 'state'>, key: string): boolean`.
  - `CityEntry` gains `key: string`, `state: string`, `label: string`.

- [ ] **Step 1: Write the failing test**

Create `apps/web/src/lib/__tests__/cities.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { buildCityOptions, cityKey, inCity } from '../search';
import { buildCityList } from '../../components/CitySearch';
import { locationReportMailto } from '../report';
import { row, wyRow } from './fixtures';

const sdBuffalo = (n: number) => row({ id: `sd${n}`, city: 'Buffalo', state: 'SD', latitude: 45.58, longitude: -103.55 });
const wyBuffalo = (n: number) => wyRow({ id: `wy${n}`, city: 'Buffalo', state: 'WY', latitude: 44.35, longitude: -106.7 });

describe('city keys', () => {
  it('keeps South Dakota keys as the bare city name, so existing links still work', () => {
    expect(cityKey({ city: 'Rapid City', state: 'SD' })).toBe('rapid city');
  });

  it('adds the state for every other state', () => {
    expect(cityKey({ city: 'Lusk', state: 'WY' })).toBe('lusk, wy');
    expect(cityKey({ city: ' Buffalo ', state: 'wy' })).toBe('buffalo, wy');
  });

  it('matches a restaurant to its own state’s city only', () => {
    expect(inCity(sdBuffalo(1), 'buffalo')).toBe(true);
    expect(inCity(wyBuffalo(1), 'buffalo')).toBe(false);
    expect(inCity(wyBuffalo(1), 'buffalo, wy')).toBe(true);
  });
});

describe('city options', () => {
  it('lists same-named towns in different states separately, labeled with the state', () => {
    const opts = buildCityOptions([sdBuffalo(1), sdBuffalo(2), sdBuffalo(3), wyBuffalo(1), wyBuffalo(2), wyBuffalo(3), wyBuffalo(4)]);
    expect(opts.map((o) => [o.key, o.label, o.count])).toEqual([
      ['buffalo, wy', 'Buffalo, WY', 4],
      ['buffalo', 'Buffalo, SD', 3],
    ]);
  });
});

describe('map city list', () => {
  it('gives each state’s town its own footprint', () => {
    const list = buildCityList([sdBuffalo(1), sdBuffalo(2), wyBuffalo(1), wyBuffalo(2), wyBuffalo(3)]);
    expect(list.map((c) => [c.key, c.label, c.count])).toEqual([
      ['buffalo, wy', 'Buffalo, WY', 3],
      ['buffalo', 'Buffalo, SD', 2],
    ]);
    const wy = list[0];
    // The Wyoming box sits around Buffalo WY, nowhere near Buffalo SD
    expect(wy.bounds[0][0]).toBeGreaterThan(-106.8);
    expect(wy.bounds[1][0]).toBeLessThan(-106.6);
  });

  it('still folds an address fragment into its real city within one state', () => {
    const rapid = Array.from({ length: 12 }, (_, i) => row({ id: `r${i}`, city: 'Rapid City', state: 'SD' }));
    const list = buildCityList([...rapid, row({ id: 'frag', city: 'STE B Rapid City', state: 'SD' })]);
    expect(list.map((c) => [c.label, c.count])).toEqual([['Rapid City, SD', 13]]);
  });
});

describe('wrong-location report', () => {
  it('states the restaurant’s own state', () => {
    expect(decodeURIComponent(locationReportMailto(wyRow()))).toContain('Address: 224 S Main ST, Lusk, WY');
    expect(decodeURIComponent(locationReportMailto(row()))).toContain('Address: 1 Main ST, Pierre, SD');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/lib/__tests__/cities.test.ts`
Expected: FAIL — `cityKey` is not exported from `../search`.

- [ ] **Step 3: Key city options by state**

In `apps/web/src/lib/search.ts`, replace everything from `export interface CityOption {` to the end of the file with:

```ts
/**
 * Key for a restaurant's city. South Dakota keeps the bare lower-cased name
 * (links like ?city=rapid+city predate Wyoming); any other state appends its
 * code, so Buffalo SD and Buffalo WY never merge.
 */
export function cityKey(r: Pick<Restaurant, 'city' | 'state'>): string {
  const name = (r.city ?? '').trim().toLowerCase();
  const state = (r.state ?? '').trim().toLowerCase();
  return !state || state === 'sd' ? name : `${name}, ${state}`;
}

export interface CityOption {
  /** Key used for matching and in URLs (see cityKey). */
  key: string;
  name: string;
  state: string;
  /** "City, ST" — what people read. */
  label: string;
  count: number;
}

/** City filter options, biggest first. Skips address fragments that leaked into the city field. */
export function buildCityOptions(restaurants: Restaurant[], minCount = 3): CityOption[] {
  const counts = new Map<string, CityOption>();
  for (const r of restaurants) {
    const name = (r.city ?? '').trim();
    if (!name || /\d/.test(name) || name.length > 30) continue;
    const key = cityKey(r);
    const c = counts.get(key);
    if (c) c.count++;
    else {
      const state = (r.state ?? '').trim().toUpperCase() || 'SD';
      counts.set(key, { key, name, state, label: `${name}, ${state}`, count: 1 });
    }
  }
  return [...counts.values()].filter((c) => c.count >= minCount).sort((a, b) => b.count - a.count);
}

export function inCity(r: Pick<Restaurant, 'city' | 'state'>, key: string): boolean {
  return cityKey(r) === key;
}
```

- [ ] **Step 4: Key the map's city list by state**

In `apps/web/src/components/CitySearch.tsx`:

Replace `import { buildSearchIndex, rankRestaurants, normalize } from '../lib/search';` with:

```tsx
import { buildSearchIndex, cityKey, rankRestaurants, normalize } from '../lib/search';
```

Replace the `CityEntry` interface with:

```tsx
export interface CityEntry {
  /** cityKey() for a city; the ZIP itself for a ZIP area. */
  key: string;
  name: string;
  /** Two-letter state; empty for a ZIP area. */
  state: string;
  /** "City, ST" or "ZIP 57701". */
  label: string;
  count: number;
  bounds: [[number, number], [number, number]]; // [[w,s],[e,n]]
}
```

Replace the whole `export function buildCityList(...) { ... }` with:

```tsx
export function buildCityList(restaurants: Restaurant[]): CityEntry[] {
  interface Acc {
    key: string;
    name: string;
    state: string;
    lower: string;
    lats: number[];
    lngs: number[];
  }
  const acc = new Map<string, Acc>();
  for (const r of restaurants) {
    const name = (r.city ?? '').trim();
    if (!name || /\d/.test(name) || name.length > 30) continue;
    const key = cityKey(r);
    const c = acc.get(key);
    if (c) {
      c.lats.push(r.latitude);
      c.lngs.push(r.longitude);
    } else {
      acc.set(key, {
        key,
        name,
        state: (r.state ?? '').trim().toUpperCase() || 'SD',
        lower: name.toLowerCase(),
        lats: [r.latitude],
        lngs: [r.longitude],
      });
    }
  }

  // Fold address fragments that leaked into the city field ("ST STE B Rapid
  // City") into the real city they end with — within the same state only.
  for (const [key, c] of acc) {
    for (const [otherKey, other] of acc) {
      if (
        key !== otherKey &&
        c.state === other.state &&
        c.lower.endsWith(' ' + other.lower) &&
        other.lats.length > c.lats.length * 5
      ) {
        other.lats.push(...c.lats);
        other.lngs.push(...c.lngs);
        acc.delete(key);
        break;
      }
    }
  }
  // Drop lone fragments that are a strict suffix of a bigger city ("Rapids")
  for (const [key, c] of acc) {
    if (c.lats.length === 1) {
      for (const [otherKey, other] of acc) {
        if (
          key !== otherKey &&
          c.state === other.state &&
          other.lower.endsWith(c.lower) &&
          other.lats.length > 3
        ) {
          acc.delete(key);
          break;
        }
      }
    }
  }

  return [...acc.values()]
    .sort((a, b) => b.lats.length - a.lats.length)
    .map((c) => {
      const lats = [...c.lats].sort((x, y) => x - y);
      const lngs = [...c.lngs].sort((x, y) => x - y);
      const pad = 0.004;
      return {
        key: c.key,
        name: c.name,
        state: c.state,
        label: `${c.name}, ${c.state}`,
        count: c.lats.length,
        bounds: [
          [percentile(lngs, 0.05) - pad, percentile(lats, 0.05) - pad],
          [percentile(lngs, 0.95) + pad, percentile(lats, 0.95) + pad],
        ] as CityEntry['bounds'],
      };
    });
}
```

In the `zips` memo, replace:

```tsx
      entries.push({
        name: zip,
```

with:

```tsx
      entries.push({
        key: zip,
        name: zip,
        state: '',
        label: `ZIP ${zip}`,
```

In the `options` memo, replace the ZIP, city and restaurant pushes:

```tsx
        out.push({ kind: 'area', id: `zip-${z.name}`, label: z.label, detail: `${z.count} on map`, entry: z });
```

```tsx
      out.push({ kind: 'area', id: `city-${c.key}`, label: c.label, detail: `${c.count} restaurants`, entry: c });
```

```tsx
        out.push({ kind: 'restaurant', id: `r-${r.id}`, label: r.name, detail: `${r.city}, ${r.state}`, restaurant: r });
```

- [ ] **Step 5: Use the keys and labels on the map page**

In `apps/web/src/pages/MapPage.tsx`:

Add the import `import { cityKey } from '../lib/search';`.

Replace:

```tsx
    cityBoundsRef.current = new Map(
      buildCityList(mappable).map((c) => [c.name.toLowerCase(), c])
    );
```

with:

```tsx
    cityBoundsRef.current = new Map(buildCityList(mappable).map((c) => [c.key, c]));
```

In `flyToRestaurant`, replace `const entry = cityBoundsRef.current.get((r.city ?? '').trim().toLowerCase());` with:

```tsx
      const entry = cityBoundsRef.current.get(cityKey(r));
```

In the List panel, replace `<span className="view-city"> · {r.city}</span>` with:

```tsx
                          <span className="view-city"> · {r.city}, {r.state}</span>
```

- [ ] **Step 6: Show the state in the quick view and the picker**

In `apps/web/src/components/QuickView.tsx`, replace:

```tsx
            {r.address}, {r.city}
```

with:

```tsx
            {r.address}, {r.city}, {r.state}
```

In `apps/web/src/components/StackPicker.tsx`, replace the `subtitle` expression with:

```tsx
  const subtitle =
    addresses.size === 1
      ? `${restaurants[0].address}, ${restaurants[0].city}, ${restaurants[0].state}`
      : cities.size === 1
        ? `Near each other in ${restaurants[0].city}, ${restaurants[0].state}`
        : 'Grouped on the map — tap one for details';
```

- [ ] **Step 7: Use labels in the Search and Latest city pickers**

In `apps/web/src/pages/SearchPage.tsx`, replace:

```tsx
  const cityName = cities.find((c) => c.key === city)?.name ?? (city ? params.get('city') : null);
```

with:

```tsx
  const cityName = cities.find((c) => c.key === city)?.label ?? (city ? params.get('city') : null);
```

and in the City `<select>`, replace `{c.name} ({c.count})` with `{c.label} ({c.count})`.

In `apps/web/src/pages/LatestPage.tsx`, replace:

```tsx
  const cityName = cities.find((c) => c.key === city)?.name ?? null;
```

with:

```tsx
  const cityName = cities.find((c) => c.key === city)?.label ?? null;
```

and in the City `<select>`, replace `{c.name} ({c.count})` with `{c.label} ({c.count})`.

- [ ] **Step 8: State the right state in the wrong-location email**

In `apps/web/src/lib/report.ts`, replace:

```ts
  r: Pick<Restaurant, 'id' | 'name' | 'address' | 'city' | 'latitude' | 'longitude'>
```

with:

```ts
  r: Pick<Restaurant, 'id' | 'name' | 'address' | 'city' | 'state' | 'latitude' | 'longitude'>
```

and replace:

```ts
    `Address: ${r.address}, ${r.city}, SD`,
```

with:

```ts
    `Address: ${r.address}, ${r.city}, ${r.state}`,
```

- [ ] **Step 9: Run the tests to verify they pass**

Run: `npx vitest run src/lib/__tests__/cities.test.ts src/lib/__tests__/search.test.ts`
Expected: PASS — 7 new city tests and every existing search test.

Run: `npx tsc --noEmit`
Expected: no output.

- [ ] **Step 10: Commit**

```bash
git add apps/web/src/lib/search.ts apps/web/src/lib/report.ts apps/web/src/lib/__tests__/cities.test.ts apps/web/src/components/CitySearch.tsx apps/web/src/components/StackPicker.tsx apps/web/src/components/QuickView.tsx apps/web/src/pages/MapPage.tsx apps/web/src/pages/SearchPage.tsx apps/web/src/pages/LatestPage.tsx
git commit -m "web: show the state after the city and keep same-named towns apart"
```

---

### Task 7: Copy — South Dakota and Wyoming

**Files:**
- Modify: `apps/web/src/lib/meta.ts`
- Modify: `apps/web/index.html`
- Modify: `apps/web/public/site.webmanifest`
- Modify: `apps/web/scripts/prerender.tsx`
- Modify: `apps/web/src/pages/MapPage.tsx`, `LatestPage.tsx`, `AboutPage.tsx`, `TermsPage.tsx`, `PrivacyPage.tsx`, `SupportPage.tsx`
- Modify: `apps/web/e2e/run.mjs` (four string checks)
- Test: `apps/web/src/lib/__tests__/copy.test.ts`

**Interfaces:**
- Consumes: `WY_WDA_SEARCH` from `lib/sources.ts` (Task 3); `BASIS_EXPLANATION.wyoming` (Task 3); `COMPLIANCE_NOTE` (Task 1).
- Produces: `HOME_INTRO` beginning `South Dakota and Wyoming restaurant health inspections.`

- [ ] **Step 1: Write the failing test**

Create `apps/web/src/lib/__tests__/copy.test.ts`:

```ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HOME_INTRO, SITE_NAME, SITE_ORIGIN, STATIC_META } from '../meta';

const web = new URL('../../../', import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, web), 'utf8');

describe('two-state copy', () => {
  it('keeps the name and the domain', () => {
    expect(SITE_NAME).toBe('DineSafeSD');
    expect(SITE_ORIGIN).toBe('https://dinesafesd.com');
  });

  it('introduces the site as covering both states', () => {
    expect(HOME_INTRO).toBe(
      'South Dakota and Wyoming restaurant health inspections. Search official scores, compliance results, violations, and inspection history. Free—no account needed.'
    );
    expect(STATIC_META['/'].title).toBe('DineSafeSD — South Dakota and Wyoming Restaurant Health Inspections');
    expect(STATIC_META['/search'].title).toContain('South Dakota and Wyoming');
    expect(STATIC_META['/latest'].title).toContain('South Dakota and Wyoming');
    expect(STATIC_META['/latest'].description).toContain('Wyoming Department of Agriculture');
    expect(STATIC_META['/terms'].description).toContain('South Dakota and Wyoming');
  });

  it('keeps the static shell in step with the metadata', () => {
    const shell = read('index.html');
    expect(shell).toContain(`<title>${STATIC_META['/'].title}</title>`);
    expect(shell).toContain(`content="${HOME_INTRO}"`);
    const manifest = JSON.parse(read('public/site.webmanifest')) as { description: string; short_name: string };
    expect(manifest.description).toBe('Restaurant health inspection results across South Dakota and Wyoming.');
    expect(manifest.short_name).toBe('DineSafeSD');
  });

  it('leaves no page describing the site as South Dakota only', () => {
    const alone = /South Dakota(?! and Wyoming| Department of Health|,)/;
    for (const f of ['src/pages/LatestPage.tsx', 'src/pages/PrivacyPage.tsx', 'scripts/prerender.tsx']) {
      expect(read(f), f).not.toMatch(alone);
    }
    const map = read('src/pages/MapPage.tsx');
    expect(map).toContain('Map of South Dakota and Wyoming restaurants.');
    expect(map).toContain('South Dakota and Wyoming restaurant health inspection map');
  });

  it('names the Wyoming source and its gaps on the About page', () => {
    const about = read('src/pages/AboutPage.tsx');
    for (const s of ['Wyoming Department of Agriculture', 'Sweetwater County', 'follow-up', 'Cheyenne', 'Casper', 'Jackson', 'WY_WDA_SEARCH']) {
      expect(about, s).toContain(s);
    }
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/lib/__tests__/copy.test.ts`
Expected: FAIL — `HOME_INTRO` still begins "South Dakota restaurant health inspections."

- [ ] **Step 3: Update the metadata**

In `apps/web/src/lib/meta.ts`, replace `HOME_INTRO` and the four changed `STATIC_META` entries:

```ts
export const HOME_INTRO =
  'South Dakota and Wyoming restaurant health inspections. Search official scores, compliance results, violations, and inspection history. Free—no account needed.';
```

```ts
  '/': {
    title: 'DineSafeSD — South Dakota and Wyoming Restaurant Health Inspections',
    description: HOME_INTRO,
    path: '/',
  },
  '/search': {
    title: 'Search South Dakota and Wyoming restaurant inspections | DineSafeSD',
    description:
      'Search South Dakota and Wyoming restaurants by name, city, ZIP, or address and see official health inspection results and violations.',
    path: '/search',
  },
  '/latest': {
    title: 'Latest South Dakota and Wyoming restaurant inspection reports | DineSafeSD',
    description:
      'The most recent restaurant health inspection reports published by the South Dakota Department of Health, the City of Sioux Falls, and the Wyoming Department of Agriculture.',
    path: '/latest',
  },
```

```ts
  '/terms': {
    title: 'Terms of Use | DineSafeSD',
    description: 'Terms of use for DineSafeSD, a free viewer for public South Dakota and Wyoming restaurant inspection records.',
    path: '/terms',
  },
```

- [ ] **Step 4: Update the static shell, manifest and prerender heading**

In `apps/web/index.html`, replace the `<title>` and the description `content`:

```html
    <title>DineSafeSD — South Dakota and Wyoming Restaurant Health Inspections</title>
    <meta
      name="description"
      content="South Dakota and Wyoming restaurant health inspections. Search official scores, compliance results, violations, and inspection history. Free—no account needed."
    />
```

In `apps/web/public/site.webmanifest`, replace the description line:

```json
  "description": "Restaurant health inspection results across South Dakota and Wyoming.",
```

In `apps/web/scripts/prerender.tsx`, in `HEADINGS`, replace the `'/'` entry:

```tsx
  '/': 'South Dakota and Wyoming restaurant health inspections',
```

- [ ] **Step 5: Update the map and Latest pages**

In `apps/web/src/pages/MapPage.tsx`:

Replace `'Map of South Dakota restaurants. Arrow keys pan, plus and minus zoom.'` with:

```tsx
      'Map of South Dakota and Wyoming restaurants. Arrow keys pan, plus and minus zoom.'
```

Replace `<h1 className="sr-only">South Dakota restaurant health inspection map</h1>` with:

```tsx
      <h1 className="sr-only">South Dakota and Wyoming restaurant health inspection map</h1>
```

(The "You're outside South Dakota" notice is replaced in Task 8.)

In `apps/web/src/pages/LatestPage.tsx`, replace `' across South Dakota'` with `' across South Dakota and Wyoming'`.

- [ ] **Step 6: Update the About page**

In `apps/web/src/pages/AboutPage.tsx`:

Replace the two imports:

```tsx
import { BASIS_EXPLANATION, SCORE_VS_CRITICAL, SWEEPS_ZERO_NOTE } from '../lib/inspection';
import { SD_DOH_SEARCH, SWEEPS_HOME, WY_WDA_SEARCH } from '../lib/sources';
```

and add:

```tsx
import { COMPLIANCE_LABEL, COMPLIANCE_NOTE } from '../lib/compliance';
import { COMPLIANCE_THEMES } from '../scoring';
```

(Keep the existing `import { SCORE_BANDS } from '../scoring';` — merge the two `../scoring` imports into `import { COMPLIANCE_THEMES, SCORE_BANDS } from '../scoring';`.)

Replace the first "Data source" paragraph (from `<p>` through `</p>`, the one beginning "Inspection data is public record") with:

```tsx
      <p>
        Inspection data is public record. South Dakota records come from the South Dakota
        Department of Health (covering all 66 counties) and the City of Sioux Falls Health
        Department&apos;s SWEEPS program. Wyoming records come from the Wyoming Department of
        Agriculture, Consumer Health Services, which inspects wherever there is no local health
        department. We check the official sources daily.
        {lastUpdated && <> Our copy was last refreshed on {format(lastUpdated, 'MMMM d, yyyy')}.</>}{' '}
        That refresh date is not an inspection date: every restaurant shows the date of its own
        latest inspection.
      </p>
```

Replace the "You can always consult" paragraph with:

```tsx
      <p>
        You can always consult the unadulterated official records directly:{' '}
        <a href={SD_DOH_SEARCH} target="_blank" rel="noopener noreferrer">
          SD DOH public inspection search
        </a>{' '}
        (South Dakota statewide), the{' '}
        <a href={SWEEPS_HOME} target="_blank" rel="noopener noreferrer">
          Sioux Falls SWEEPS database
        </a>{' '}
        (City of Sioux Falls), and the{' '}
        <a href={WY_WDA_SEARCH} target="_blank" rel="noopener noreferrer">
          Wyoming Consumer Health Services inspection search
        </a>{' '}
        (Wyoming state-inspected counties). Every full report page here links to the matching
        source.
      </p>
```

In the "Coverage and limitations" list, replace the "Tribal lands" item and the "Statewide history" item, and add four Wyoming items, so the list reads:

```tsx
      <ul>
        <li>
          <b>Tribal and federal lands:</b> restaurants on reservations and in national parks are
          typically inspected by the Indian Health Service, tribal authorities or federal
          agencies, not the state programs, so they may not appear here.
        </li>
        <li>
          <b>Sioux Falls history:</b> the city&apos;s SWEEPS system publishes full violation
          details only for each restaurant&apos;s two most recent inspections; older inspections
          show scores without itemized violations.
        </li>
        <li>
          <b>South Dakota history:</b> the state portal lists past inspection dates and violation
          counts; we fill in historical scores from the original inspection report PDFs where the
          state makes them available.
        </li>
        <li>
          <b>Wyoming, Cheyenne, Casper and Jackson:</b> Laramie, Natrona and Teton counties run
          their own inspection programs and are not in the state&apos;s records. We plan to add
          them in a later update.
        </li>
        <li>
          <b>Wyoming, Sweetwater County:</b> Rock Springs and Green River are inspected locally
          and no results are published online, so they do not appear here.
        </li>
        <li>
          <b>Wyoming follow-up inspections:</b> the state publishes routine inspections only, so
          a follow-up visit that cleared a violation will not show.
        </li>
        <li>
          <b>Wyoming map pins:</b> we only pin a restaurant once its exact location is verified.
          Wyoming places are searchable now and will appear on the map as each location is
          confirmed.
        </li>
        <li>
          <b>Scope:</b> we include food-service inspections only — lodging, pool, and other
          license types are out of scope.
        </li>
      </ul>
```

Directly after the closing `</ul>` of `<ul className="score-legend">`, add:

```tsx
      <p>
        Wyoming agencies do not publish a score, and we do not compute one. {COMPLIANCE_NOTE}{' '}
        Those results have their own colors so they are never mistaken for a score:
      </p>
      <ul className="score-legend">
        <li>
          <span className="legend-dot" style={{ background: COMPLIANCE_THEMES.in.markerColor }} />
          <b>{COMPLIANCE_LABEL.in}</b>
        </li>
        <li>
          <span className="legend-dot" style={{ background: COMPLIANCE_THEMES.out.markerColor }} />
          <b>{COMPLIANCE_LABEL.out}</b>
        </li>
      </ul>
```

In the severity list, replace the two "State" labels and add a Wyoming item, so the list reads:

```tsx
      <ul>
        <li>
          <b>Sioux Falls reports:</b> {BASIS_EXPLANATION.sweeps}
        </li>
        <li>
          <b>South Dakota scoresheets:</b> {BASIS_EXPLANATION.scoresheet}
        </li>
        <li>
          <b>South Dakota portal citations:</b> {BASIS_EXPLANATION.portal}
        </li>
        <li>
          <b>Wyoming records:</b> {BASIS_EXPLANATION.wyoming}
        </li>
      </ul>
```

- [ ] **Step 7: Update Terms, Privacy and Support**

In `apps/web/src/pages/SupportPage.tsx`, replace:

```tsx
        Inspection results come directly from the South Dakota Department of Health and the
        City of Sioux Falls Health Department and are refreshed daily. If a score looks wrong,
        it may reflect the most recent official record — you can verify with the source agency.
```

with:

```tsx
        Inspection results come directly from the South Dakota Department of Health, the City
        of Sioux Falls Health Department and the Wyoming Department of Agriculture, and are
        refreshed daily. If a result looks wrong, it may reflect the most recent official
        record — you can verify with the source agency.
```

In `apps/web/src/pages/PrivacyPage.tsx`, replace `health inspection data for South Dakota. This policy describes what information the app` with:

```tsx
        health inspection data for South Dakota and Wyoming. This policy describes what information the app
```

and replace `by the South Dakota Department of Health and the City of Sioux Falls Health Department.` with:

```tsx
        by the South Dakota Department of Health, the City of Sioux Falls Health Department and
        the Wyoming Department of Agriculture.
```

In `apps/web/src/pages/TermsPage.tsx`, replace `South Dakota Department of Health and the City of Sioux Falls Health Department.` with:

```tsx
        South Dakota Department of Health, the City of Sioux Falls Health Department and the
        Wyoming Department of Agriculture.
```

and replace `the State of South Dakota, the City of Sioux Falls, or any government agency.` with:

```tsx
        the State of South Dakota, the State of Wyoming, the City of Sioux Falls, or any
        government agency.
```

- [ ] **Step 8: Update the four e2e string checks**

In `apps/web/e2e/run.mjs`:

Replace `/South Dakota restaurant health inspections\./.test(document.querySelector('.map-intro')?.textContent ?? '')` with:

```js
/South Dakota and Wyoming restaurant health inspections\./.test(document.querySelector('.map-intro')?.textContent ?? '')
```

Replace `/South Dakota restaurant health inspections/.test(home.body.split('<body>')[1] ?? '')` with:

```js
/South Dakota and Wyoming restaurant health inspections/.test(home.body.split('<body>')[1] ?? '')
```

Replace `!/<title>DineSafeSD — South Dakota Restaurant Health Inspections<\/title>/.test(x.body)` with:

```js
!/<title>DineSafeSD — South Dakota and Wyoming Restaurant Health Inspections<\/title>/.test(x.body)
```

Replace `/Map of South Dakota/.test(back.what)` with:

```js
/Map of South Dakota and Wyoming/.test(back.what)
```

- [ ] **Step 9: Run the tests to verify they pass**

Run: `npx vitest run src/lib/__tests__/copy.test.ts`
Expected: PASS — 5 tests.

Run: `npx vitest run`
Expected: PASS — every file.

Run: `npx tsc --noEmit && npx tsc --noEmit -p tsconfig.scripts.json`
Expected: no output.

- [ ] **Step 10: Commit**

```bash
git add apps/web/src/lib/meta.ts apps/web/index.html apps/web/public/site.webmanifest apps/web/scripts/prerender.tsx apps/web/src/pages/MapPage.tsx apps/web/src/pages/LatestPage.tsx apps/web/src/pages/AboutPage.tsx apps/web/src/pages/TermsPage.tsx apps/web/src/pages/PrivacyPage.tsx apps/web/src/pages/SupportPage.tsx apps/web/e2e/run.mjs apps/web/src/lib/__tests__/copy.test.ts
git commit -m "web: copy covers South Dakota and Wyoming"
```

---

### Task 8: Two-state coverage bounds and fallback view

Geometry that fixes the numbers below: the coverage box is 14.62° wide. To fit it on a 320-pixel-wide phone the map must reach about zoom 3.7, and at that zoom a portrait phone shows about 22° of latitude. MapLibre zooms in to keep the view inside `maxBounds`, so `maxBounds` must be at least that tall or the two-state view can never be shown on a phone. Longitude is padded 2° as today; latitude is padded to 31°–56° for that reason; `minZoom` is 3.5.

**Files:**
- Create: `apps/web/src/lib/mapView.ts`
- Modify: `apps/web/src/pages/MapPage.tsx`
- Test: `apps/web/src/lib/__tests__/mapView.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `type LngLatBox = [[number, number], [number, number]]` — `[[west, south], [east, north]]`
  - `COVERAGE_BOUNDS: LngLatBox` = `[[-111.06, 40.99], [-96.44, 45.95]]`
  - `MAX_BOUNDS: LngLatBox` = `[[-113.06, 31], [-94.44, 56]]`
  - `MIN_ZOOM = 3.5`
  - `inCoverage(lng: number, lat: number): boolean`
  - `OUT_OF_AREA_NOTICE: string`

- [ ] **Step 1: Write the failing test**

Create `apps/web/src/lib/__tests__/mapView.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { COVERAGE_BOUNDS, MAX_BOUNDS, MIN_ZOOM, OUT_OF_AREA_NOTICE, inCoverage } from '../mapView';

describe('coverage area', () => {
  it('is one box around South Dakota and Wyoming', () => {
    expect(COVERAGE_BOUNDS).toEqual([
      [-111.06, 40.99],
      [-96.44, 45.95],
    ]);
  });

  it('contains towns in both states and on their borders', () => {
    const towns: Record<string, [number, number]> = {
      'Sioux Falls SD': [-96.73, 43.55],
      'Rapid City SD': [-103.23, 44.08],
      'North Sioux City SD': [-96.48, 42.53],
      'Cheyenne WY': [-104.82, 41.14],
      'Jackson WY': [-110.76, 43.48],
      'Evanston WY': [-110.96, 41.27],
      'Lusk WY': [-104.45, 42.76],
    };
    for (const [name, [lng, lat]] of Object.entries(towns)) {
      expect(inCoverage(lng, lat), name).toBe(true);
    }
  });

  it('excludes places outside both states', () => {
    expect(inCoverage(-104.99, 39.74)).toBe(false); // Denver
    expect(inCoverage(-93.27, 44.98)).toBe(false); // Minneapolis
    expect(inCoverage(-111.89, 40.76)).toBe(false); // Salt Lake City
    expect(inCoverage(-108.5, 45.78)).toBe(true); // Billings sits inside the box's rectangle
    expect(inCoverage(-100.78, 46.81)).toBe(false); // Bismarck
  });

  it('pads the outer limit 2° east and west so border towns can be centered', () => {
    expect(MAX_BOUNDS[0][0]).toBeCloseTo(COVERAGE_BOUNDS[0][0] - 2, 5);
    expect(MAX_BOUNDS[1][0]).toBeCloseTo(COVERAGE_BOUNDS[1][0] + 2, 5);
  });

  it('is tall enough for a portrait phone to show both states at once', () => {
    // At the zoom that fits 14.62° of longitude into 280px, a 700px-tall map
    // shows about 22° of latitude. MapLibre zooms in to stay inside maxBounds,
    // so a shorter limit would make the two-state view impossible on a phone.
    expect(MAX_BOUNDS[1][1] - MAX_BOUNDS[0][1]).toBeGreaterThanOrEqual(22);
    expect(MAX_BOUNDS[0][1]).toBeLessThan(COVERAGE_BOUNDS[0][1]);
    expect(MAX_BOUNDS[1][1]).toBeGreaterThan(COVERAGE_BOUNDS[1][1]);
  });

  it('lets a 320px-wide screen zoom out far enough to fit the box', () => {
    const widthDeg = COVERAGE_BOUNDS[1][0] - COVERAGE_BOUNDS[0][0];
    const fitZoom = Math.log2((360 * 280) / (512 * widthDeg));
    expect(MIN_ZOOM).toBeLessThanOrEqual(fitZoom);
  });

  it('names both states when someone is outside the area', () => {
    expect(OUT_OF_AREA_NOTICE).toBe("You're outside South Dakota and Wyoming — the map stays within the two states.");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/lib/__tests__/mapView.test.ts`
Expected: FAIL — `Failed to resolve import "../mapView"`.

- [ ] **Step 3: Write the module**

Create `apps/web/src/lib/mapView.ts`:

```ts
// Where the map may look, and where it starts. Mirrored by the mobile app
// (apps/mobile/app/(tabs)/index.tsx).

/** [[west, south], [east, north]] */
export type LngLatBox = [[number, number], [number, number]];

/** One box around South Dakota and Wyoming. The opening view fits it. */
export const COVERAGE_BOUNDS: LngLatBox = [
  [-111.06, 40.99],
  [-96.44, 45.95],
];

/**
 * The farthest the map can pan. East and west are padded 2° so towns on a
 * state line (Sioux Falls, Evanston) can still sit mid-screen. North and
 * south are padded much further: MapLibre zooms in to keep the view inside
 * these limits, and a portrait phone that fits the box's 14.62° of longitude
 * shows about 22° of latitude — a tighter limit would make the two-state
 * view impossible on a phone.
 */
export const MAX_BOUNDS: LngLatBox = [
  [-113.06, 31],
  [-94.44, 56],
];

/** Low enough that a 320px-wide screen can fit the coverage box (about 3.7). */
export const MIN_ZOOM = 3.5;

export function inCoverage(lng: number, lat: number): boolean {
  const [[w, s], [e, n]] = COVERAGE_BOUNDS;
  return lng >= w && lng <= e && lat >= s && lat <= n;
}

export const OUT_OF_AREA_NOTICE =
  "You're outside South Dakota and Wyoming — the map stays within the two states.";
```

- [ ] **Step 4: Use it in the map**

In `apps/web/src/pages/MapPage.tsx`:

Add the import:

```tsx
import { COVERAGE_BOUNDS, MAX_BOUNDS, MIN_ZOOM, OUT_OF_AREA_NOTICE } from '../lib/mapView';
```

Delete `const DEFAULT_CENTER: [number, number] = [-100.0, 44.4];`, the comment block above `SD_BOUNDS`, and the `const SD_BOUNDS … ];` constant.

Replace the `savedView` declaration and its comment with:

```tsx
// Survives SPA navigation (e.g. quick view → full report → back), so the map
// reopens exactly where the user left it instead of resetting to both
// states. Null until the map has been moved once.
const savedView: {
  center: [number, number] | null;
  zoom: number | null;
  selectedId: string | null;
} = { center: null, zoom: null, selectedId: null };
```

Replace the map construction:

```tsx
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: dark ? DARK_STYLE : LIGHT_STYLE,
      center: savedView.center,
      zoom: savedView.zoom,
      minZoom: 6,
      maxZoom: 19,
      maxBounds: SD_BOUNDS,
      attributionControl: { compact: true },
    });
```

with:

```tsx
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: dark ? DARK_STYLE : LIGHT_STYLE,
      // Resume where the user left off; otherwise open on both states
      ...(savedView.center && savedView.zoom != null
        ? { center: savedView.center, zoom: savedView.zoom }
        : { bounds: COVERAGE_BOUNDS, fitBoundsOptions: { padding: 20 } }),
      minZoom: MIN_ZOOM,
      maxZoom: 19,
      maxBounds: MAX_BOUNDS,
      attributionControl: { compact: true },
    });
```

Replace:

```tsx
    geolocate.on('outofmaxbounds', () => {
      noticeRef.current("You're outside South Dakota — the map stays within the state.");
    });
```

with:

```tsx
    geolocate.on('outofmaxbounds', () => {
      noticeRef.current(OUT_OF_AREA_NOTICE);
    });
```

Replace `'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 5, 12, 6, 17, 9],` with:

```tsx
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 4, 6, 5, 12, 6, 17, 9],
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/lib/__tests__/mapView.test.ts src/lib/__tests__/copy.test.ts`
Expected: PASS — 7 map-view tests and 5 copy tests.

Run: `npx tsc --noEmit`
Expected: no output.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/lib/mapView.ts apps/web/src/lib/__tests__/mapView.test.ts apps/web/src/pages/MapPage.tsx
git commit -m "web: map covers South Dakota and Wyoming and opens on both"
```

---

### Task 9: Open the map at the visitor's location

Facts about the current code that shape this task:
- `MapPage` reads no URL parameters; the map route is always `/`. "A URL that targets a place" is therefore implemented as "the map URL carries any query string or hash", which is false for every link the site produces today and stays correct if deep links are added later.
- The `GeolocateControl` moves the camera itself and would follow a fix anywhere inside `MAX_BOUNDS` (Denver is inside it). So the start-up fix is read directly first, checked against the coverage box, and only then handed to the control — which draws the location dot — with its zoom capped at 11 for that one move.

**Files:**
- Modify: `apps/web/src/lib/mapView.ts`
- Modify: `apps/web/src/pages/MapPage.tsx`
- Modify: `apps/web/e2e/run.mjs`
- Test: `apps/web/src/lib/__tests__/mapView.test.ts` (add cases)

**Interfaces:**
- Consumes: `inCoverage` from Task 8.
- Produces:
  - `LOCATION_START_ZOOM = 11`
  - `type LocationPermission = 'granted' | 'denied' | 'prompt' | 'unknown'`
  - `shouldStartAtLocation(o: { freshLoad: boolean; hasSavedView: boolean; urlHasTarget: boolean; hasGeolocation: boolean; permission: LocationPermission }): boolean`
  - `locationStartCamera(fix: { longitude: number; latitude: number } | null): { center: [number, number]; zoom: number } | null`

- [ ] **Step 1: Write the failing test**

Append to `apps/web/src/lib/__tests__/mapView.test.ts`, and change its import line to `import { COVERAGE_BOUNDS, LOCATION_START_ZOOM, MAX_BOUNDS, MIN_ZOOM, OUT_OF_AREA_NOTICE, inCoverage, locationStartCamera, shouldStartAtLocation } from '../mapView';`:

```ts
describe('location start', () => {
  const ok = {
    freshLoad: true,
    hasSavedView: false,
    urlHasTarget: false,
    hasGeolocation: true,
    permission: 'prompt' as const,
  };

  it('asks on a fresh load, and goes straight there when already allowed', () => {
    expect(shouldStartAtLocation(ok)).toBe(true);
    expect(shouldStartAtLocation({ ...ok, permission: 'granted' })).toBe(true);
    expect(shouldStartAtLocation({ ...ok, permission: 'unknown' })).toBe(true);
  });

  it('never asks again once location was refused', () => {
    expect(shouldStartAtLocation({ ...ok, permission: 'denied' })).toBe(false);
  });

  it('does nothing when returning to the map, when a view is restored, or when the URL names a place', () => {
    expect(shouldStartAtLocation({ ...ok, freshLoad: false })).toBe(false);
    expect(shouldStartAtLocation({ ...ok, hasSavedView: true })).toBe(false);
    expect(shouldStartAtLocation({ ...ok, urlHasTarget: true })).toBe(false);
  });

  it('does nothing in a browser with no location support', () => {
    expect(shouldStartAtLocation({ ...ok, hasGeolocation: false })).toBe(false);
  });

  it('moves to a fix inside the coverage area at town level', () => {
    expect(LOCATION_START_ZOOM).toBe(11);
    expect(locationStartCamera({ longitude: -103.231, latitude: 44.0805 })).toEqual({
      center: [-103.231, 44.0805],
      zoom: 11,
    });
  });

  it('stays put for a fix outside the area or no fix at all', () => {
    expect(locationStartCamera({ longitude: -104.99, latitude: 39.74 })).toBeNull(); // Denver
    expect(locationStartCamera(null)).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/lib/__tests__/mapView.test.ts`
Expected: FAIL — `shouldStartAtLocation` is not exported.

- [ ] **Step 3: Add the decisions**

Append to `apps/web/src/lib/mapView.ts`:

```ts
/** About a 30-mile-wide view: the visitor's town. */
export const LOCATION_START_ZOOM = 11;

export type LocationPermission = 'granted' | 'denied' | 'prompt' | 'unknown';

/**
 * Whether to request the visitor's location as the map opens. Only on a
 * fresh page load, never over a view the visitor already chose (a restored
 * camera or a URL that names a place), and never after a refusal.
 */
export function shouldStartAtLocation(o: {
  freshLoad: boolean;
  hasSavedView: boolean;
  urlHasTarget: boolean;
  hasGeolocation: boolean;
  permission: LocationPermission;
}): boolean {
  return (
    o.freshLoad &&
    !o.hasSavedView &&
    !o.urlHasTarget &&
    o.hasGeolocation &&
    o.permission !== 'denied'
  );
}

/** Where to move for a start-up fix; null leaves the two-state view alone. */
export function locationStartCamera(
  fix: { longitude: number; latitude: number } | null
): { center: [number, number]; zoom: number } | null {
  if (!fix || !inCoverage(fix.longitude, fix.latitude)) return null;
  return { center: [fix.longitude, fix.latitude], zoom: LOCATION_START_ZOOM };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/lib/__tests__/mapView.test.ts`
Expected: PASS — 13 tests.

- [ ] **Step 5: Wire it into the map**

In `apps/web/src/pages/MapPage.tsx`:

Change the `../lib/mapView` import to:

```tsx
import {
  COVERAGE_BOUNDS,
  MAX_BOUNDS,
  MIN_ZOOM,
  OUT_OF_AREA_NOTICE,
  locationStartCamera,
  shouldStartAtLocation,
} from '../lib/mapView';
import type { LocationPermission } from '../lib/mapView';
```

Directly after the `savedView` declaration add:

```tsx
// The location start runs once per page load: not when returning to the map
// from a report, and not when the map is rebuilt for a color-scheme change.
let locationStartTried = false;
// The "Near me" button zooms closer than the start-up move does
const NEAR_ME_FIT = { maxZoom: 15 };
```

Inside the map effect, directly after `if (!containerRef.current) return;`, add:

```tsx
    const freshLoad = !locationStartTried;
    locationStartTried = true;
    const hasSavedView = savedView.center !== null;
    let cancelled = false;
    // True only while the start-up move is in flight: its outcome is never
    // announced, because the visitor did not press anything.
    let autoLocating = false;
```

Replace `fitBoundsOptions: { maxZoom: 15 },` (in the `GeolocateControl` options) with:

```tsx
      fitBoundsOptions: NEAR_ME_FIT,
```

Replace the `geolocate.on('error', …)` and `geolocate.on('outofmaxbounds', …)` handlers with:

```tsx
    const endAutoLocate = () => {
      autoLocating = false;
      geolocate.options.fitBoundsOptions = NEAR_ME_FIT;
    };
    geolocate.on('geolocate', () => {
      if (autoLocating) endAutoLocate();
    });
    // Surface geolocation failures instead of a silently dead button
    geolocate.on('error', (e: GeolocationPositionError) => {
      if (autoLocating) {
        endAutoLocate();
        return;
      }
      const msg =
        e?.code === 1
          ? 'Location permission is blocked — allow location access for this site and try again.'
          : e?.code === 3
            ? 'Locating timed out — try again.'
            : 'Could not determine your location.';
      noticeRef.current(msg);
    });
    geolocate.on('outofmaxbounds', () => {
      if (autoLocating) {
        endAutoLocate();
        return;
      }
      noticeRef.current(OUT_OF_AREA_NOTICE);
    });

    // Open at the visitor's location. The fix is read here first so a
    // location outside both states leaves the two-state view alone; a fix
    // inside is handed to the control, which draws the location dot.
    const startAtLocation = async () => {
      let permission: LocationPermission = 'unknown';
      try {
        permission = (await navigator.permissions.query({ name: 'geolocation' })).state;
      } catch {
        /* Permissions API unavailable: asking is still fine */
      }
      const go = shouldStartAtLocation({
        freshLoad,
        hasSavedView,
        urlHasTarget: window.location.search.length > 1 || window.location.hash.length > 1,
        hasGeolocation: 'geolocation' in navigator,
        permission,
      });
      if (!go || cancelled) return;
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const camera = locationStartCamera(pos.coords);
          if (!camera || cancelled) return;
          autoLocating = true;
          geolocate.options.fitBoundsOptions = { maxZoom: camera.zoom };
          if (!geolocate.trigger()) {
            // Control not ready: still move, just without the dot
            endAutoLocate();
            map.easeTo(camera);
          }
        },
        () => {
          /* Refused or timed out: stay on both states and say nothing */
        },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
      );
    };
```

Replace:

```tsx
    if (map.isStyleLoaded()) setUp();
    else map.once('style.load', setUp);
```

with:

```tsx
    const ready = () => {
      setUp();
      void startAtLocation();
    };
    if (map.isStyleLoaded()) ready();
    else map.once('style.load', ready);
```

In the effect's cleanup, replace:

```tsx
    return () => {
      map.remove();
```

with:

```tsx
    return () => {
      cancelled = true;
      map.remove();
```

- [ ] **Step 6: Add browser checks**

In `apps/web/e2e/run.mjs`, add this function directly above the line `const ONLY = process.env.ONLY ?? '';`:

```js
async function locationStart(browser) {
  const open = async (coords) => {
    const ctx = await browser.createBrowserContext();
    if (coords) await ctx.overridePermissions(BASE, ['geolocation']);
    const page = await ctx.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    if (coords) await page.setGeolocation(coords);
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
    await waitForMap(page);
    return { ctx, page };
  };
  const view = (page) =>
    page.evaluate(() => {
      const m = window.__map;
      const b = m.getBounds();
      return {
        zoom: m.getZoom(),
        lng: m.getCenter().lng,
        lat: m.getCenter().lat,
        both: b.contains([-111.06, 40.99]) && b.contains([-96.44, 45.95]),
        notice: document.querySelector('.map-notice')?.textContent ?? '',
      };
    });

  // Allowed, inside the area (Rapid City): moves there at town level
  let { ctx, page } = await open({ latitude: 44.0805, longitude: -103.231 });
  await page
    .waitForFunction(() => window.__map.getZoom() > 10 && !window.__map.isMoving(), { timeout: 20000 })
    .catch(() => {});
  let v = await view(page);
  check(
    'location start: opens at the visitor’s town',
    Math.abs(v.zoom - 11) < 0.6 && Math.abs(v.lng + 103.231) < 0.2 && Math.abs(v.lat - 44.0805) < 0.2,
    JSON.stringify(v)
  );
  check('location start: says nothing on success', v.notice === '', v.notice);
  await ctx.close();

  // Allowed, outside the area (Denver): stays on both states, silently
  ({ ctx, page } = await open({ latitude: 39.74, longitude: -104.99 }));
  await new Promise((r) => setTimeout(r, 3000));
  v = await view(page);
  check('location start: outside the area stays on both states', v.both && v.zoom < 7, JSON.stringify(v));
  check('location start: outside the area shows no message', v.notice === '', v.notice);
  await ctx.close();

  // Not allowed: stays on both states, silently
  ({ ctx, page } = await open(null));
  await new Promise((r) => setTimeout(r, 3000));
  v = await view(page);
  check('location start: without permission stays on both states', v.both && v.zoom < 7, JSON.stringify(v));
  check('location start: without permission shows no message', v.notice === '', v.notice);

  // A phone-sized screen can show both states at once
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.reload({ waitUntil: 'networkidle0' });
  await waitForMap(page);
  v = await view(page);
  check('fallback view: both states fit on a 390px phone', v.both, JSON.stringify(v));
  await ctx.close();
}
```

In the `try {` block at the bottom of the file, after the `contentFlows` line, add:

```js
  if (!ONLY || ONLY === 'location') await locationStart(browser);
```

- [ ] **Step 7: Run the checks**

Run: `npx vitest run`
Expected: PASS — every file.

Run: `npx tsc --noEmit`
Expected: no output.

Then, in one terminal (from `apps/web`):

```bash
npm run build && npx wrangler@4 pages dev dist --port 8788 --compatibility-date 2026-05-01
```

and in a second terminal (from `apps/web`):

```bash
ONLY=location npm run test:e2e
```

Expected: `7 passed, 0 failed`. If the Rapid City check fails with a zoom near 5.8 and no error, the automation window is being throttled (MapLibre stalls when the window is occluded) — rerun with the terminal in the foreground before changing code.

- [ ] **Step 8: Commit**

```bash
git add apps/web/src/lib/mapView.ts apps/web/src/lib/__tests__/mapView.test.ts apps/web/src/pages/MapPage.tsx apps/web/e2e/run.mjs
git commit -m "web: open the map at the visitor's location"
```

---

### Task 10: Mobile app parity

The mobile app has no test runner, so this task is verified by type-check and by reading the changed screens in a development build. It mirrors the web rules; it does not add the "Hide out of compliance" filter or state-keyed city options, which the mobile app has no equivalent UI for.

**Files:**
- Modify: `apps/mobile/types/index.ts`
- Modify: `apps/mobile/utils/scoring.ts`
- Modify: `apps/mobile/components/restaurant/RestaurantCard.tsx`
- Modify: `apps/mobile/components/feed/FeedCard.tsx`
- Modify: `apps/mobile/components/map/RestaurantQuickView.tsx`
- Modify: `apps/mobile/app/restaurant/[id].tsx`
- Modify: `apps/mobile/hooks/useFilteredRestaurants.ts`
- Modify: `apps/mobile/app/(tabs)/index.tsx`
- Modify: `apps/mobile/app/(tabs)/profile.tsx`
- Modify: `apps/mobile/app/(tabs)/discover.tsx`

**Interfaces:**
- Consumes: the data contract in Global Constraints.
- Produces (in `apps/mobile/utils/scoring.ts`):
  - `type Compliance = 'in' | 'out'`
  - `COMPLIANCE_THEMES: Record<Compliance, ScoreTheme>`
  - `getResultTheme(score: number | null, compliance?: Compliance | null): ScoreTheme`
  - `complianceLabel(c: Compliance): string`
  - `resultPinText(score: number | null, compliance?: Compliance | null): string`

- [ ] **Step 1: Add the types**

In `apps/mobile/types/index.ts`, in `interface Restaurant`, after `latest_score: number | null;` add:

```ts
  /** Latest inspection's official In/Out result (Wyoming state portal); absent on older files. */
  latest_compliance?: 'in' | 'out' | null;
```

In `interface Inspection`, after `score: number | null;` add:

```ts
  compliance?: 'in' | 'out' | null;
```

- [ ] **Step 2: Add the result helpers**

In `apps/mobile/utils/scoring.ts`, after the `getScoreTheme` function add:

```ts
export type Compliance = 'in' | 'out';

/**
 * Published In/Out compliance results, for agencies that issue no score
 * (mirrors apps/web/src/scoring.ts). Deliberately off the score ramp.
 */
export const COMPLIANCE_THEMES: Record<Compliance, ScoreTheme> = {
  in: { color: '#0e7490', bg: '#ecfeff', markerColor: '#0e7490' },
  out: { color: '#7e22ce', bg: '#faf5ff', markerColor: '#7e22ce' },
};

/** Theme for whatever the agency published: a score, an In/Out result, or neither. */
export function getResultTheme(score: number | null, compliance?: Compliance | null): ScoreTheme {
  if (score !== null) return getScoreTheme(score);
  if (compliance === 'in' || compliance === 'out') return COMPLIANCE_THEMES[compliance];
  return NO_SCORE;
}

export function complianceLabel(c: Compliance): string {
  return c === 'in' ? 'In compliance' : 'Out of compliance';
}

/** Short text for a map pin or a small badge. */
export function resultPinText(score: number | null, compliance?: Compliance | null): string {
  if (score !== null) return String(score);
  if (compliance === 'in') return 'In';
  if (compliance === 'out') return 'Out';
  return '–';
}
```

- [ ] **Step 3: Restaurant card**

In `apps/mobile/components/restaurant/RestaurantCard.tsx`:

Replace `import { getScoreColor, getScoreBg, isPerfectScore } from '../../utils/scoring';` with:

```tsx
import { getResultTheme, complianceLabel, isPerfectScore } from '../../utils/scoring';
```

Replace:

```tsx
  const s = restaurant.latest_score ?? null;
  const color = getScoreColor(s);
```

with:

```tsx
  const s = restaurant.latest_score ?? null;
  const compliance = s === null ? restaurant.latest_compliance ?? null : null;
  const theme = getResultTheme(s, compliance);
  const color = theme.color;
```

Replace the score pill block:

```tsx
        <View style={[styles.scorePill, { backgroundColor: getScoreBg(s) }]}>
          <View style={styles.scoreNumRow}>
            <Text style={[styles.scoreNum, { color }]}>{s ?? '—'}</Text>
            {isPerfectScore(s) && (
              <Ionicons name="star" size={10} color="#ca8a04" style={{ marginLeft: 1, marginTop: -2 }} />
            )}
          </View>
          {s != null && <Text style={styles.scoreDenom}>/100</Text>}
        </View>
```

with:

```tsx
        <View style={[styles.scorePill, { backgroundColor: theme.bg }]}>
          {compliance ? (
            <Text style={[styles.complianceText, { color }]}>{complianceLabel(compliance)}</Text>
          ) : (
            <>
              <View style={styles.scoreNumRow}>
                <Text style={[styles.scoreNum, { color }]}>{s ?? '—'}</Text>
                {isPerfectScore(s) && (
                  <Ionicons name="star" size={10} color="#ca8a04" style={{ marginLeft: 1, marginTop: -2 }} />
                )}
              </View>
              {s != null && <Text style={styles.scoreDenom}>/100</Text>}
            </>
          )}
        </View>
```

In the file's `StyleSheet.create({ … })`, directly after the `scoreDenom: { … },` entry add:

```tsx
  complianceText: {
    fontSize: 10,
    fontWeight: '800',
    lineHeight: 12,
    textAlign: 'center',
    paddingHorizontal: 2,
  },
```

- [ ] **Step 4: Feed card**

In `apps/mobile/components/feed/FeedCard.tsx`:

In the import from `'../../utils/scoring'`, replace `getScoreColor,` and `getScoreBg,` with `getResultTheme,` and `complianceLabel,` (keep `isPerfectScore`).

Replace:

```tsx
  const s = restaurant.latest_score ?? null;
  const color = getScoreColor(s);
```

with:

```tsx
  const s = restaurant.latest_score ?? null;
  const compliance = s === null ? restaurant.latest_compliance ?? null : null;
  const theme = getResultTheme(s, compliance);
  const color = theme.color;
```

Replace the score pill block:

```tsx
      <View style={[styles.scorePill, { backgroundColor: getScoreBg(s) }]}>
        <View style={styles.scoreNumRow}>
          <Text style={[styles.scoreNum, { color }]}>{s ?? '—'}</Text>
          {isPerfectScore(s) && (
            <Ionicons
              name="star"
              size={9}
              color="#ca8a04"
              style={{ marginLeft: 1, marginTop: -1 }}
            />
          )}
        </View>
        {s != null && <Text style={styles.scoreDenom}>/100</Text>}
      </View>
```

with:

```tsx
      <View style={[styles.scorePill, { backgroundColor: theme.bg }]}>
        {compliance ? (
          <Text style={[styles.complianceText, { color }]}>{complianceLabel(compliance)}</Text>
        ) : (
          <>
            <View style={styles.scoreNumRow}>
              <Text style={[styles.scoreNum, { color }]}>{s ?? '—'}</Text>
              {isPerfectScore(s) && (
                <Ionicons
                  name="star"
                  size={9}
                  color="#ca8a04"
                  style={{ marginLeft: 1, marginTop: -1 }}
                />
              )}
            </View>
            {s != null && <Text style={styles.scoreDenom}>/100</Text>}
          </>
        )}
      </View>
```

In the file's `StyleSheet.create({ … })`, directly after the `scoreDenom: { … },` entry add:

```tsx
  complianceText: {
    fontSize: 10,
    fontWeight: '800',
    lineHeight: 12,
    textAlign: 'center',
    paddingHorizontal: 2,
  },
```

- [ ] **Step 5: Quick view**

In `apps/mobile/components/map/RestaurantQuickView.tsx`:

Replace `import { getScoreColor as scoreColor, getScoreBg as scoreBg, isPerfectScore } from '../../utils/scoring';` with:

```tsx
import { getResultTheme, complianceLabel, isPerfectScore } from '../../utils/scoring';
```

In `interface Props`, after `score: number | null;` add:

```tsx
  compliance: 'in' | 'out' | null;
```

In the component's parameter list, replace `name, address, city, score, inspectionDate, scoreHistory, scoreTrend,` with:

```tsx
  name, address, city, score, compliance, inspectionDate, scoreHistory, scoreTrend,
```

Replace `const color = scoreColor(score);` with:

```tsx
  const shownCompliance = score === null ? compliance : null;
  const theme = getResultTheme(score, shownCompliance);
  const color = theme.color;
```

Replace the score pill block:

```tsx
        <View style={[styles.scorePill, { backgroundColor: scoreBg(score) }]}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center' }}>
            <Text style={[styles.scoreNum, { color }]}>{score ?? '—'}</Text>
            {isPerfectScore(score) && (
              <Text style={{ fontSize: 9, color: '#ca8a04', marginLeft: 1, marginTop: -1 }}>{'★'}</Text>
            )}
          </View>
          {score != null && <Text style={styles.scoreDenom}>/100</Text>}
        </View>
```

with:

```tsx
        <View style={[styles.scorePill, { backgroundColor: theme.bg }]}>
          {shownCompliance ? (
            <Text style={[styles.complianceText, { color }]}>{complianceLabel(shownCompliance)}</Text>
          ) : (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center' }}>
                <Text style={[styles.scoreNum, { color }]}>{score ?? '—'}</Text>
                {isPerfectScore(score) && (
                  <Text style={{ fontSize: 9, color: '#ca8a04', marginLeft: 1, marginTop: -1 }}>{'★'}</Text>
                )}
              </View>
              {score != null && <Text style={styles.scoreDenom}>/100</Text>}
            </>
          )}
        </View>
```

In the file's `StyleSheet.create({ … })`, directly after the `scoreDenom: { … },` entry add:

```tsx
  complianceText: {
    fontSize: 10,
    fontWeight: '800',
    lineHeight: 12,
    textAlign: 'center',
    paddingHorizontal: 2,
  },
```

- [ ] **Step 6: Restaurant detail screen**

In `apps/mobile/app/restaurant/[id].tsx`:

Replace `import { getScoreColor, isPerfectScore } from '../../utils/scoring';` with:

```tsx
import { getScoreColor, getResultTheme, complianceLabel, resultPinText, isPerfectScore } from '../../utils/scoring';
```

Replace the share message line:

```tsx
      message: `Check out ${restaurant.name} on DineSafeSD — Score: ${restaurant.latest_score ?? 'N/A'}\n${restaurant.address}, ${restaurant.city}, ${restaurant.state}`,
```

with:

```tsx
      message: `Check out ${restaurant.name} on DineSafeSD — ${
        restaurant.latest_score != null
          ? `Score: ${restaurant.latest_score}`
          : restaurant.latest_compliance
            ? complianceLabel(restaurant.latest_compliance)
            : 'No score published'
      }\n${restaurant.address}, ${restaurant.city}, ${restaurant.state}`,
```

Replace:

```tsx
      <View style={[styles.headerBand, { backgroundColor: getScoreColor(restaurant.latest_score ?? null) }]} />
```

with:

```tsx
      <View
        style={[
          styles.headerBand,
          { backgroundColor: getResultTheme(restaurant.latest_score ?? null, restaurant.latest_compliance).markerColor },
        ]}
      />
```

Replace the "Current Score" badge block:

```tsx
        <View
          style={[
            styles.scoreBadge,
            { backgroundColor: getScoreColor(restaurant.latest_score ?? null) },
          ]}
        >
          <Text style={styles.scoreNumber}>
            {restaurant.latest_score ?? '?'}
          </Text>
          {isPerfectScore(restaurant.latest_score ?? null) && (
            <Text style={styles.starBadge}>{'★'} Perfect</Text>
          )}
          {!isPerfectScore(restaurant.latest_score ?? null) && (
            <Text style={styles.scoreLabel}>Current Score</Text>
          )}
        </View>
```

with:

```tsx
        <View
          style={[
            styles.scoreBadge,
            { backgroundColor: getResultTheme(restaurant.latest_score ?? null, restaurant.latest_compliance).markerColor },
          ]}
        >
          <Text style={styles.scoreNumber}>
            {resultPinText(restaurant.latest_score ?? null, restaurant.latest_compliance)}
          </Text>
          {isPerfectScore(restaurant.latest_score ?? null) && (
            <Text style={styles.starBadge}>{'★'} Perfect</Text>
          )}
          {!isPerfectScore(restaurant.latest_score ?? null) && (
            <Text style={styles.scoreLabel}>
              {restaurant.latest_score != null
                ? 'Current Score'
                : restaurant.latest_compliance
                  ? complianceLabel(restaurant.latest_compliance)
                  : 'No score published'}
            </Text>
          )}
        </View>
```

In the inspection row, replace:

```tsx
        <View
          style={[
            itemStyles.scoreBadge,
            { backgroundColor: getScoreColor(inspection.score ?? null) },
          ]}
        >
          <Text style={itemStyles.score}>{inspection.score ?? '?'}</Text>
        </View>
```

with:

```tsx
        <View
          style={[
            itemStyles.scoreBadge,
            { backgroundColor: getResultTheme(inspection.score ?? null, inspection.compliance).markerColor },
          ]}
        >
          <Text style={itemStyles.score}>{resultPinText(inspection.score ?? null, inspection.compliance)}</Text>
        </View>
```

- [ ] **Step 7: Minimum-score filter keeps no-score places**

In `apps/mobile/hooks/useFilteredRestaurants.ts`, replace:

```ts
      // Min score
      if (filters.minScore > 0) {
        if (r.latest_score === null || r.latest_score === undefined || r.latest_score < filters.minScore) return false;
      }
```

with:

```ts
      // Min score: a statement about scores, so it only removes places that
      // have one. Wyoming agencies publish no score and stay in view.
      if (filters.minScore > 0) {
        if (r.latest_score != null && r.latest_score < filters.minScore) return false;
      }
```

- [ ] **Step 8: Map screen — bounds, fallback, launch zoom, pins**

In `apps/mobile/app/(tabs)/index.tsx`:

Replace `import { getMarkerColor, isPerfectScore } from '../../utils/scoring';` with:

```tsx
import { getResultTheme, resultPinText, isPerfectScore } from '../../utils/scoring';
```

Replace:

```tsx
// Center of South Dakota
const DEFAULT_CENTER: [number, number] = [-100.3, 44.4];
const DEFAULT_ZOOM = 6;
```

with:

```tsx
// South Dakota + Wyoming (mirrors apps/web/src/lib/mapView.ts)
const COVERAGE = { west: -111.06, south: 40.99, east: -96.44, north: 45.95 };
// Opening view: fit both states
const COVERAGE_CAMERA = {
  bounds: {
    ne: [COVERAGE.east, COVERAGE.north],
    sw: [COVERAGE.west, COVERAGE.south],
    paddingLeft: 20,
    paddingRight: 20,
    paddingTop: 20,
    paddingBottom: 20,
  },
};
// The farthest the map can pan: 2° east and west of the coverage box; much
// more north and south so a portrait phone can still fit both states.
const MAX_BOUNDS = { ne: [-94.44, 56], sw: [-113.06, 31] };
const MIN_ZOOM = 3.5;
// Middle of the coverage box, and roughly the zoom that fits it on a phone
const DEFAULT_CENTER: [number, number] = [-103.75, 43.47];
const DEFAULT_ZOOM = 4;
// About a 30-mile-wide view: the user's town
const LOCATION_START_ZOOM = 11;

function inCoverage(lng: number, lat: number): boolean {
  return lng >= COVERAGE.west && lng <= COVERAGE.east && lat >= COVERAGE.south && lat <= COVERAGE.north;
}
```

Replace `const [radiusMiles, setRadiusMiles] = useState(250);` with:

```tsx
  // Wide enough to reach every corner of both states from the middle
  const [radiusMiles, setRadiusMiles] = useState(450);
```

Replace the launch block:

```tsx
      // SD + WY bounding box
      if (c.latitude > 41 && c.latitude < 46 && c.longitude > -111.5 && c.longitude < -96.5) {
        setCenter([c.longitude, c.latitude]);
        cameraRef.current?.setCamera({
          centerCoordinate: [c.longitude, c.latitude],
          zoomLevel: 10,
          animationDuration: 1000,
        });
      }
```

with:

```tsx
      // Inside South Dakota or Wyoming: open on the user's town. Anywhere
      // else, stay on the two-state view.
      if (inCoverage(c.longitude, c.latitude)) {
        setCenter([c.longitude, c.latitude]);
        cameraRef.current?.setCamera({
          centerCoordinate: [c.longitude, c.latitude],
          zoomLevel: LOCATION_START_ZOOM,
          animationDuration: 1000,
        });
      }
```

In `onRegionDidChange`, replace `else setRadiusMiles(400);` with `else setRadiusMiles(450);`.

In `handleZoomOut`, replace `Math.max(zoomLevel - 1.5, 3)` with `Math.max(zoomLevel - 1.5, MIN_ZOOM)`.

Replace:

```tsx
          <MapLibreGL.Camera
            ref={cameraRef}
            defaultSettings={{ centerCoordinate: DEFAULT_CENTER, zoomLevel: DEFAULT_ZOOM }}
          />
```

with:

```tsx
          <MapLibreGL.Camera
            ref={cameraRef}
            defaultSettings={COVERAGE_CAMERA}
            maxBounds={MAX_BOUNDS}
            minZoomLevel={MIN_ZOOM}
          />
```

Replace the pin body:

```tsx
                style={[
                  styles.pin,
                  { backgroundColor: getMarkerColor(r.latest_score ?? null) },
                  selectedRestaurant?.id === r.id && styles.pinActive,
                ]}
              >
                <Text style={styles.pinText}>
                  {r.latest_score ?? '?'}
                  {isPerfectScore(r.latest_score ?? null) ? ' ★' : ''}
                </Text>
```

with:

```tsx
                style={[
                  styles.pin,
                  { backgroundColor: getResultTheme(r.latest_score ?? null, r.latest_compliance).markerColor },
                  selectedRestaurant?.id === r.id && styles.pinActive,
                ]}
              >
                <Text style={styles.pinText}>
                  {resultPinText(r.latest_score ?? null, r.latest_compliance)}
                  {isPerfectScore(r.latest_score ?? null) ? ' ★' : ''}
                </Text>
```

In the `<RestaurantQuickView … />` element, directly after `score={selectedRestaurant.latest_score ?? null}` add:

```tsx
            compliance={selectedRestaurant.latest_compliance ?? null}
```

- [ ] **Step 9: Mobile copy**

In `apps/mobile/app/(tabs)/profile.tsx`, replace:

```tsx
          DineSafeSD lets you browse restaurant health inspection results across
          South Dakota. Search by name or location, view scores, and read
          detailed inspection reports — all in one place.
```

with:

```tsx
          DineSafeSD lets you browse restaurant health inspection results across
          South Dakota and Wyoming. Search by name or location, view scores and
          compliance results, and read detailed inspection reports — all in one place.
```

and replace:

```tsx
          Inspection data is public record, sourced from the South Dakota
          Department of Health (covering all 66 counties) and the City of
          Sioux Falls Health Department&apos;s SWEEPS program. Data is
          refreshed daily.
```

with:

```tsx
          Inspection data is public record, sourced from the South Dakota
          Department of Health (covering all 66 counties), the City of
          Sioux Falls Health Department&apos;s SWEEPS program, and the Wyoming
          Department of Agriculture, Consumer Health Services. Wyoming
          publishes an in or out of compliance result instead of a score.
          Data is refreshed daily.
```

In `apps/mobile/app/(tabs)/discover.tsx`, replace `<Text style={styles.pageSubtitle}>South Dakota food safety intelligence</Text>` with:

```tsx
          <Text style={styles.pageSubtitle}>South Dakota and Wyoming food safety intelligence</Text>
```

- [ ] **Step 10: Verify**

Run (from `apps/mobile`): `npx tsc --noEmit`
Expected: no output.

Run (from the repo root): `grep -rn "getScoreBg\|getMarkerColor\|scoreBg(\|scoreColor(" apps/mobile/app apps/mobile/components`
Expected: no lines in `RestaurantCard.tsx`, `FeedCard.tsx`, `RestaurantQuickView.tsx` or `app/(tabs)/index.tsx`.

Run (from the repo root): `grep -rn "South Dakota" apps/mobile/app | grep -v "and Wyoming" | grep -v "South Dakota$" | grep -v "Department"`
Expected: no output.

- [ ] **Step 11: Commit**

```bash
git add apps/mobile/types/index.ts apps/mobile/utils/scoring.ts apps/mobile/components/restaurant/RestaurantCard.tsx apps/mobile/components/feed/FeedCard.tsx apps/mobile/components/map/RestaurantQuickView.tsx "apps/mobile/app/restaurant/[id].tsx" apps/mobile/hooks/useFilteredRestaurants.ts "apps/mobile/app/(tabs)/index.tsx" "apps/mobile/app/(tabs)/profile.tsx" "apps/mobile/app/(tabs)/discover.tsx"
git commit -m "mobile: compliance results, two-state map and town-level location start"
```

---

### Task 11: Full verification

**Files:**
- Modify: none (unless a check below fails)

**Interfaces:**
- Consumes: everything above.
- Produces: a verified build.

- [ ] **Step 1: Unit tests and types**

Run (from `apps/web`): `npx vitest run`
Expected: PASS — 12 test files (4 original, 8 new), 0 failures.

Run: `npx tsc --noEmit && npx tsc --noEmit -p tsconfig.scripts.json`
Expected: no output.

- [ ] **Step 2: Production build with prerender**

Run (from `apps/web`): `npm run build`
Expected: ends with a line starting `prerender:` that reports the restaurant page count and `7 static pages`, and exits 0.

Run: `grep -c "South Dakota and Wyoming" dist/index.html`
Expected: `3` or more.

- [ ] **Step 3: Browser checks**

In one terminal (from `apps/web`): `npx wrangler@4 pages dev dist --port 8788 --compatibility-date 2026-05-01`

In a second terminal (from `apps/web`): `npm run test:e2e`
Expected: final line `N passed, 0 failed`. Two kinds of failure are expected to need a look, not a code change in this plan:
- A layout check that depended on the old statewide opening view (zoom 6.4). The opening view is now both states; if a check hard-codes a count or a marker at that zoom, update the check to first run `window.__map.jumpTo({ center: [-100, 44.4], zoom: 6.4 })`, as the list-paging check already does.
- A screenshot diff in `e2e/screenshots/` — these are regenerated by the run and are not assertions.

- [ ] **Step 4: See Wyoming display with a temporary fixture**

Wyoming data does not exist until the pipeline plan runs, so check the display by hand once:

```bash
cd apps/web
node -e "
const fs=require('fs');const p='public/data/index.json';const i=JSON.parse(fs.readFileSync(p));
const base=i.restaurants.find(r=>r.source==='sd_doh'&&r.geo_precision==='rooftop');
const mk=(id,name,c,lat,lng)=>({...base,id,name,address:'224 S Main ST',city:'Lusk',state:'WY',zip_code:'82225',source:'wy_wda',latest_score:null,average_score:null,score_history:[],score_trend:null,latest_compliance:c,latitude:lat,longitude:lng,latest_inspection_date:'2026-11-19',violation_history:[{date:'2026-11-19',count:c==='out'?2:0}],violation_categories:[],has_critical_violations:false});
i.restaurants.push(mk('wy_wda_fixture-in','FIXTURE IN','in',42.762,-104.452),mk('wy_wda_fixture-out','FIXTURE OUT','out',42.764,-104.45),mk('wy_wda_fixture-none','FIXTURE NONE',null,42.766,-104.448));
fs.writeFileSync(p,JSON.stringify(i)+'\n');"
npm run dev
```

Open `http://localhost:5173/`, search "fixture", and confirm: three suggestions with teal, purple and gray dots and "Lusk, WY"; the map at Lusk shows three pins in those colors; the legend has the Wyoming rows; setting Minimum score 95+ keeps all three and shows the note; "Hide out of compliance" removes only FIXTURE OUT. Opening a fixture's full report will say it could not be found — the fixture adds index rows only.

Then remove the fixture:

```bash
git checkout -- public/data/index.json
git status --short public/data
```

Expected: no output from `git status`.

- [ ] **Step 5: Commit any check updates**

If Step 3 required updating an e2e check:

```bash
git add apps/web/e2e/run.mjs
git commit -m "web: e2e checks follow the two-state opening view"
```

If nothing changed, there is nothing to commit.
