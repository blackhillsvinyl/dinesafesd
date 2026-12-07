import { describe, expect, it } from 'vitest';
import { decideOsm, nameKey, type OsmPlace } from '../osm-match';

const CODY = { lat: 44.5263, lng: -109.0564 };
const place = (name: string | null, address: string | null, lat = 44.52, lng = -109.05): OsmPlace => ({ name, address, lat, lng });
const rec = (name: string, address: string, chainInTown = false) => ({ name, address, anchor: CODY, chainInTown });

describe('name key', () => {
  it('drops store numbers, company suffixes, punctuation and a leading THE', () => {
    expect(nameKey("Wendy's #1234")).toBe('WENDYS');
    expect(nameKey('THE IRMA HOTEL, LLC')).toBe('IRMA HOTEL');
    expect(nameKey('Pizza Hut (Mobile)')).toBe('PIZZA HUT');
    expect(nameKey('A & W Drive In')).toBe('A AND W DRIVE IN');
    expect(nameKey('MAVERIK 166')).toBe('MAVERIK');
  });
});

describe('OSM decision', () => {
  it('matches by tagged street address, whatever the business is called', () => {
    const d = decideOsm(rec('CODY CATERING', '1312 10th ST'), [place('Something Else', '1312 10th Street', 44.53, -109.06)]);
    expect(d).toMatchObject({ kind: 'address', lat: 44.53, lng: -109.06 });
  });
  it('a strip mall (several places at one address, together) is averaged', () => {
    const d = decideOsm(rec('X', '100 MAIN ST'), [place('A', '100 Main St', 44.5200, -109.05), place('B', '100 Main St', 44.5202, -109.05)]);
    expect(d).toMatchObject({ kind: 'address', lat: 44.5201 });
  });
  it('the same address in two places is ambiguous', () => {
    expect(decideOsm(rec('X', '100 MAIN ST'), [place('A', '100 Main St', 44.52, -109.05), place('B', '100 Main St', 44.60, -109.05)]).kind).toBe('ambiguous');
  });
  it('places beyond 25 km of the town are ignored', () => {
    expect(decideOsm(rec('IRMA HOTEL', '1192 Sheridan AVE'), [place('Irma Hotel', null, 45.0, -109.05)]).kind).toBe('none');
  });
  it('matches by unique name near the town', () => {
    expect(decideOsm(rec('THE IRMA HOTEL, LLC', '1192 Sheridan AVE'), [place('Irma Hotel', null)])).toMatchObject({ kind: 'name', matched: 'Irma Hotel' });
    expect(decideOsm(rec('PIZZA HUT #210', '736 Yellowstone AVE'), [place('Pizza Hut', null)])).toMatchObject({ kind: 'name' });
  });
  it('a name match whose OSM house number disagrees is a different branch', () => {
    expect(decideOsm(rec('PIZZA HUT', '736 Yellowstone AVE'), [place('Pizza Hut', '2320 Sheridan Ave')]).kind).toBe('conflict');
  });
  it('a chain with two branches in our data for this town cannot match by name', () => {
    expect(decideOsm(rec('SUBWAY', '1 Main St', true), [place('Subway', null)]).kind).toBe('ambiguous');
  });
  it('two same-named places apart are ambiguous; a short name never matches by name', () => {
    expect(decideOsm(rec('SUBWAY', '1 Main St'), [place('Subway', null, 44.52, -109.05), place('Subway', null, 44.55, -109.10)]).kind).toBe('ambiguous');
    expect(decideOsm(rec('KFC', '1 Main St'), [place('KFC', null)]).kind).toBe('none');
  });
});
