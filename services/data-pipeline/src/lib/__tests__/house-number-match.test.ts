import { describe, expect, it } from 'vitest';
import { decideHouseNumber } from '../house-number-match';

const pt = (lat: number, lng: number, ...parcelAddresses: string[]) => ({ lat, lng, parcelAddresses });

describe('house-number point + parcel street', () => {
  it('the point gives the number, its parcel the street (parcel recorded under a neighbouring number)', () => {
    expect(decideHouseNumber('1312 10th ST', [pt(44.5235, -109.0676, '1314 10TH ST'), pt(44.53, -109.05, '1312 BECK AVE')])).toMatchObject({
      kind: 'match',
      lat: 44.5235,
      via: '1314 10TH ST',
    });
  });
  it('a parcel recorded as a range works the same way', () => {
    expect(decideHouseNumber('61 N Main', [pt(44.3482, -106.6988, '61-69 N MAIN ST')]).kind).toBe('match');
  });
  it('no point on our street is no match; a parcel with no address confirms nothing', () => {
    expect(decideHouseNumber('300 S Spruce ST', [pt(44.35, -106.7, '300 N MAIN ST'), pt(44.36, -106.7)]).kind).toBe('none');
  });
  it('the other side of town on the same street name is ambiguous', () => {
    expect(decideHouseNumber('100 MAIN ST', [pt(44.50, -109.0, '100 MAIN ST'), pt(44.56, -109.0, '102 MAIN ST')]).kind).toBe('ambiguous');
  });
  it('directional and type must agree where both are given', () => {
    expect(decideHouseNumber('100 N MAIN ST', [pt(44.5, -109.0, '100 S MAIN ST')]).kind).toBe('none');
    expect(decideHouseNumber('100 MAIN AVE', [pt(44.5, -109.0, '100 MAIN ST')]).kind).toBe('none');
  });
});
