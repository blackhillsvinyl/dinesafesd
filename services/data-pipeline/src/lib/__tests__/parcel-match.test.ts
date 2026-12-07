import { describe, expect, it } from 'vitest';
import { canonStreet, decideParcel, ringCentroid, type ParcelCandidate } from '../parcel-match';

const LUSK = { lat: 42.7625, lng: -104.4522 };
const LUSK_FAR_OK = { lat: 44.3482, lng: -106.6988 }; // Buffalo
const p = (address: string, lat = 42.76314, lng = -104.45246, acres: number | null = 0.06): ParcelCandidate => ({ address, acres, lat, lng });

describe('canonical street', () => {
  it('normalizes case, spelled words, units and doubled spaces', () => {
    expect(canonStreet('224 S Main ST')).toEqual({ num: '224', dir: 'S', name: 'MAIN', type: 'ST' });
    expect(canonStreet('224 SOUTH MAIN STREET STE B')).toEqual({ num: '224', dir: 'S', name: 'MAIN', type: 'ST' });
    expect(canonStreet('224 S ELM  ST')).toEqual({ num: '224', dir: 'S', name: 'ELM', type: 'ST' });
    expect(canonStreet('611 E SIXTH ST')).toEqual({ num: '611', dir: 'E', name: '6TH', type: 'ST' });
    expect(canonStreet('100 MAIN ST N')).toEqual({ num: '100', dir: 'N', name: 'MAIN', type: 'ST' });
  });
  it('a street named for a direction keeps its name', () => {
    expect(canonStreet('12 NORTH ST')).toEqual({ num: '12', dir: '', name: 'NORTH', type: 'ST' });
  });
  it('route forms agree', () => {
    for (const s of ['2286 HWY 30', '2286 US HWY 30', '2286 HIGHWAY 30', '2286 US HIGHWAY 30', '2286 US 30 HWY']) {
      expect(canonStreet(s)).toEqual({ num: '2286', dir: '', name: 'HWY 30', type: '' });
    }
  });
  it('paired routes written with a slash or a dash agree', () => {
    expect(canonStreet('1001 N 14/16 HWY')).toEqual({ num: '1001', dir: 'N', name: 'HWY 14-16', type: '' });
    expect(canonStreet('1001 N HWY 14-16')).toEqual({ num: '1001', dir: 'N', name: 'HWY 14-16', type: '' });
  });
  it('no house number means no match is possible', () => {
    expect(canonStreet('PO BOX 247')).toBeNull();
    expect(canonStreet('6TH & OAK ST')).toBeNull();
  });
});

describe('parcel decision', () => {
  const block = [p('224 S OAK ST', 42.76306, -104.44974), p('224 S MAIN ST'), p('224 W GRIFFITH  BLVD', 42.76538, -104.45475)];

  it('matches the one parcel with the same address', () => {
    expect(decideParcel('224 S Main ST', LUSK, block)).toMatchObject({ kind: 'match', lat: 42.76314, lng: -104.45246, relaxed: false });
  });
  it('same number on a different street is not a match', () => {
    expect(decideParcel('224 S PINE ST', LUSK, block).kind).toBe('none');
  });
  it('north and south of the same street are different places', () => {
    const both = [p('224 S MAIN ST'), p('224 N MAIN ST', 42.768, -104.4525)];
    expect(decideParcel('224 N MAIN ST', LUSK, both)).toMatchObject({ kind: 'match', lat: 42.768 });
    // The source left the directional off: either could be meant
    expect(decideParcel('224 MAIN ST', LUSK, both).kind).toBe('ambiguous');
  });
  it('a missing directional or type is accepted when only one address fits', () => {
    expect(decideParcel('224 MAIN', LUSK, [p('224 S MAIN ST')])).toMatchObject({ kind: 'match', relaxed: true });
    expect(decideParcel('425 S MAPLE', LUSK, [p('425 S MAPLE ST'), p('425 S ELM ST')])).toMatchObject({ kind: 'match', relaxed: true });
  });
  it('a different street type is a different street', () => {
    expect(decideParcel('100 PARK AVE', LUSK, [p('100 PARK ST')]).kind).toBe('none');
  });
  it('adjoining lots with one address are averaged', () => {
    const lots = [p('731 S MAIN ST', 42.7600, -104.4520), p('731 S MAIN ST', 42.7604, -104.4520)];
    expect(decideParcel('731 S Main ST', LUSK, lots)).toMatchObject({ kind: 'match', lat: 42.7602 });
  });
  it('the same address in two places is ambiguous', () => {
    const far = [p('731 S MAIN ST', 42.76, -104.452), p('731 S MAIN ST', 42.80, -104.50)];
    expect(decideParcel('731 S Main ST', LUSK, far).kind).toBe('ambiguous');
  });
  it('a parcel holding a number range covers the numbers on its side of the street', () => {
    const range = [p('61-69 N MAIN ST', 44.3482, -106.6988)];
    expect(decideParcel('61 N Main', LUSK_FAR_OK, range)).toMatchObject({ kind: 'match', lat: 44.3482 });
    expect(decideParcel('65 N MAIN ST', LUSK_FAR_OK, range).kind).toBe('match');
    expect(decideParcel('64 N MAIN ST', LUSK_FAR_OK, range).kind).toBe('none'); // other side of the street
    expect(decideParcel('71 N MAIN ST', LUSK_FAR_OK, range).kind).toBe('none');
  });
  it('a ranch-sized or unsized parcel is refused', () => {
    expect(decideParcel('4080 W HWY 20', LUSK, [p('4080 W US HWY 20', 42.77, -104.50, 640)]).kind).toBe('too-large');
    expect(decideParcel('4080 W HWY 20', LUSK, [p('4080 W US HWY 20', 42.77, -104.50, null)]).kind).toBe('too-large');
  });
  it('a parcel far from the town is refused', () => {
    expect(decideParcel('224 S MAIN ST', LUSK, [p('224 S MAIN ST', 43.2, -104.45)]).kind).toBe('too-far');
  });
});

describe('ring centroid', () => {
  it('finds the center of a square', () => {
    const c = ringCentroid([[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]]);
    expect(c).toEqual({ lat: 1, lng: 1 });
  });
  it('uses the largest ring and ignores degenerate ones', () => {
    const c = ringCentroid([[[10, 10], [10.1, 10], [10.1, 10.1], [10, 10.1], [10, 10]], [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]], [[1, 1], [1, 1]]]);
    expect(c).toEqual({ lat: 2, lng: 2 });
    expect(ringCentroid([])).toBeNull();
  });
});
