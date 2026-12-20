import { describe, expect, it } from 'vitest';
import { isMappable, isVerifiedLocation, mapPlacement } from '@dinesafe/inspection/geo';
import { row } from './fixtures';

describe('shared location rules for web and native', () => {
  it.each(['street', 'city', null, undefined] as const)(
    'does not use %s precision for distance or map actions even with numeric coordinates',
    geo_precision => {
      const place = row({ geo_precision });
      expect(isVerifiedLocation(place)).toBe(false);
      expect(isMappable(place)).toBe(false);
      expect(mapPlacement(place)).toBe('not-located');
    },
  );

  it.each(['address', 'rooftop'] as const)('allows verified %s coordinates', geo_precision => {
    const place = row({ geo_precision });
    expect(isVerifiedLocation(place)).toBe(true);
    expect(isMappable(place)).toBe(true);
    expect(mapPlacement(place)).toBe('on-map');
  });

  it('keeps an old inspection searchable without offering a pin', () => {
    const place = row({ latest_inspection_date: '2023-10-04' });
    expect(isVerifiedLocation(place)).toBe(true);
    expect(isMappable(place)).toBe(false);
    expect(mapPlacement(place)).toBe('off-map');
  });
});
