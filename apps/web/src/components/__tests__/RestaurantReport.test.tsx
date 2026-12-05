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
