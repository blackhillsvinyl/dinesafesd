import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ageLabel, inspectionAge } from '@dinesafe/inspection/age';
import ResultCard from '../../components/ResultCard';
import RestaurantReport from '../../components/RestaurantReport';
import { dotLabel, toFeatureCollection } from '../mapFeatures';
import { row } from './fixtures';

const NOW = new Date(2027, 0, 1, 9);
const age = (date: string | null) => inspectionAge(date, NOW);

describe('time since the last inspection', () => {
  it('steps at 12, 18 and 24 months, on the day', () => {
    expect(age('2026-01-02')).toBeNull();
    expect(age('2026-01-01')).toBe(12);
    expect(age('2025-07-02')).toBe(12);
    expect(age('2025-07-01')).toBe(18);
    expect(age('2025-01-02')).toBe(18);
    expect(age('2025-01-01')).toBe(24);
    expect(age('2016-05-10')).toBe(24);
  });

  it('claims nothing without a date', () => {
    expect(age(null)).toBeNull();
  });

  it('states the gap, never that a place has closed', () => {
    expect(ageLabel(12)).toBe('12+ months since last inspection');
    expect(ageLabel(18)).toBe('18+ months since last inspection');
    expect(ageLabel(24)).toBe('24+ months since last inspection');
  });
});

describe('where the gap is shown', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });

  const old = row({ id: 'old', latest_inspection_date: '2025-06-01' });
  const recent = row({ id: 'recent', latest_inspection_date: '2026-10-01' });
  const html = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);

  it('puts a chip on old result cards only', () => {
    expect(html(<ResultCard restaurant={old} />)).toContain('18+ months since last inspection');
    expect(html(<ResultCard restaurant={recent} />)).not.toContain('since last inspection');
  });

  it('puts the chip and an explanation on the report', () => {
    const report = (r: typeof old) =>
      html(<RestaurantReport restaurant={{ ...r, inspections: [{
        date: r.latest_inspection_date!, score: 96, grade: null, inspection_type: null,
        comments: '', violation_count: 0, violations: [],
      }] }} />);
    expect(report(old)).toContain('18+ months since last inspection');
    expect(report(old)).toContain('may have closed');
    expect(report(recent)).not.toContain('may have closed');
  });

  it('keeps old places on the map, marked, with their result color unchanged', () => {
    const [a, b] = toFeatureCollection([old, recent]).features.map((f) => f.properties!);
    expect(a.overdue).toBe(true);
    expect(b.overdue).toBe(false);
    expect(a.color).toBe(b.color);
    expect(dotLabel(old)).toBe('TEST CAFE, Pierre. Score 96 out of 100. 18+ months since last inspection.');
  });
});
