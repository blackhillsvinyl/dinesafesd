import { describe, expect, it } from 'vitest';
import { isVerifiedLocation, mapPlacement } from '@dinesafe/inspection/geo';
import { row } from './fixtures';

describe('shared location rules for web and native', () => {
  it.each(['street', 'city', null, undefined] as const)(
    'does not use %s precision for distance or map actions even with numeric coordinates',
    geo_precision => {
      const place = row({ geo_precision });
      expect(isVerifiedLocation(place)).toBe(false);
      expect(mapPlacement(place)).toBe('not-located');
    },
  );

  it.each(['address', 'rooftop'] as const)('allows verified %s coordinates', geo_precision => {
    const place = row({ geo_precision });
    expect(isVerifiedLocation(place)).toBe(true);
    expect(mapPlacement(place)).toBe('on-map');
  });

  it('keeps a pin however old the last inspection is', () => {
    expect(mapPlacement(row({ latest_inspection_date: '2016-10-04' }))).toBe('on-map');
  });
});
