import { describe, expect, it } from 'vitest';
import { townAnchor } from '../town-anchors';

const places = {
  gillette: { name: 'Gillette', lat: 44.29, lng: -105.5 },
  mountainview: { name: 'Mountain View', lat: 41.27, lng: -110.34 },
  fortbridger: { name: 'Fort Bridger', lat: 41.32, lng: -110.38 },
  lagrange: { name: 'La Grange', lat: 41.64, lng: -104.16 },
  pinehaven: { name: 'Pine Haven', lat: 44.36, lng: -104.81 },
  hotsprings: { name: 'Hot Springs', lat: 43.6, lng: -108.2 },
};

describe('town anchors', () => {
  it('finds a town whatever the case', () => {
    expect(townAnchor('WY', 'GILLETTE', places)).toEqual({ name: 'Gillette', lat: 44.29, lng: -105.5, addressPrefix: '' });
    expect(townAnchor('WY', 'Hot Springs', places)?.name).toBe('Hot Springs');
  });
  it('matches abbreviated and joined spellings', () => {
    expect(townAnchor('WY', 'MT. VIEW', places)?.name).toBe('Mountain View');
    expect(townAnchor('WY', 'MT.VIEW', places)?.name).toBe('Mountain View');
    expect(townAnchor('WY', 'FT BRIDGER', places)?.name).toBe('Fort Bridger');
    expect(townAnchor('WY', 'LAGRANGE', places)?.name).toBe('La Grange');
    expect(townAnchor('WY', 'PINEHAVEN', places)?.name).toBe('Pine Haven');
  });
  it('hands back street words that leaked into the city', () => {
    expect(townAnchor('WY', 'RD STE 108 GILLETTE', places)).toEqual({
      name: 'Gillette',
      lat: 44.29,
      lng: -105.5,
      addressPrefix: 'RD STE 108',
    });
    expect(townAnchor('WY', '2ND AVE STE 123 LAGRANGE', places)?.addressPrefix).toBe('2ND AVE STE 123');
  });
  it('an unknown place has no anchor', () => {
    expect(townAnchor('WY', 'CAMP GUERNSEY', places)).toBeNull();
    expect(townAnchor('WY', '', places)).toBeNull();
    expect(townAnchor('ZZ', 'Gillette')).toBeNull(); // no place file for the state
  });
  it('the committed Wyoming file resolves real towns', () => {
    expect(townAnchor('WY', 'LUSK')?.name).toBe('Lusk');
    expect(townAnchor('WY', 'THERMOPOLIS')?.lat).toBeGreaterThan(43);
  });
});
