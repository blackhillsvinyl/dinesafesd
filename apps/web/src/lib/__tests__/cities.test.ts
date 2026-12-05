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
