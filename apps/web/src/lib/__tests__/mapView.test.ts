import { describe, expect, it } from 'vitest';
import { COVERAGE_BOUNDS, LOCATION_START_ZOOM, MAX_BOUNDS, MIN_ZOOM, OUT_OF_AREA_NOTICE, inCoverage, locationStartCamera, shouldStartAtLocation } from '../mapView';
import { TWO_STATE_COVERAGE, WY_COVERAGE, coverageFor } from '../scope';

describe('coverage area', () => {
  it('is the main site’s box: South Dakota while Wyoming is concealed', () => {
    expect(COVERAGE_BOUNDS).toEqual(coverageFor('sd').bounds);
    expect(COVERAGE_BOUNDS).toEqual([
      [-104.06, 42.48],
      [-96.44, 45.95],
    ]);
    expect(MAX_BOUNDS).toEqual(coverageFor('sd').maxBounds);
    expect(MIN_ZOOM).toBe(coverageFor('sd').minZoom);
  });

  it('contains South Dakota towns, including border towns', () => {
    const towns: Record<string, [number, number]> = {
      'Sioux Falls SD': [-96.73, 43.55],
      'Rapid City SD': [-103.23, 44.08],
      'North Sioux City SD': [-96.48, 42.53],
      'Spearfish SD': [-103.86, 44.49],
    };
    for (const [name, [lng, lat]] of Object.entries(towns)) {
      expect(inCoverage(lng, lat), name).toBe(true);
    }
  });

  it('excludes Wyoming and other neighbors while Wyoming is concealed', () => {
    expect(inCoverage(-104.82, 41.14)).toBe(false); // Cheyenne
    expect(inCoverage(-105.5, 44.29)).toBe(false); // Gillette
    expect(inCoverage(-104.99, 39.74)).toBe(false); // Denver
    expect(inCoverage(-93.27, 44.98)).toBe(false); // Minneapolis
    expect(inCoverage(-100.78, 46.81)).toBe(false); // Bismarck
  });

  it('checks any box it is given: the two-state box and the Wyoming box', () => {
    const both = TWO_STATE_COVERAGE.bounds;
    for (const [lng, lat] of [[-96.73, 43.55], [-104.82, 41.14], [-110.76, 43.48], [-110.96, 41.27], [-104.45, 42.76]]) {
      expect(inCoverage(lng, lat, both)).toBe(true);
    }
    expect(inCoverage(-111.89, 40.76, both)).toBe(false); // Salt Lake City
    expect(inCoverage(-108.5, 45.78, both)).toBe(true); // Billings sits inside the box's rectangle
    expect(inCoverage(-104.82, 41.14, WY_COVERAGE.bounds)).toBe(true);
    expect(inCoverage(-96.73, 43.55, WY_COVERAGE.bounds)).toBe(false);
  });

  it('names the state when someone is outside the area', () => {
    expect(OUT_OF_AREA_NOTICE).toBe("You're outside South Dakota — the map stays within the state.");
    expect(TWO_STATE_COVERAGE.outOfArea).toBe("You're outside South Dakota and Wyoming — the map stays within the two states.");
  });
});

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
    expect(locationStartCamera({ longitude: -104.82, latitude: 41.14 })).toBeNull(); // Cheyenne, main site
    expect(locationStartCamera(null)).toBeNull();
  });

  it('uses the scope’s own box: a Wyoming fix starts the Wyoming map, not the main one', () => {
    const cheyenne = { longitude: -104.82, latitude: 41.14 };
    expect(locationStartCamera(cheyenne, WY_COVERAGE.bounds)).toEqual({ center: [-104.82, 41.14], zoom: 11 });
    expect(locationStartCamera({ longitude: -103.231, latitude: 44.0805 }, WY_COVERAGE.bounds)).toBeNull();
    expect(locationStartCamera(cheyenne, TWO_STATE_COVERAGE.bounds)).not.toBeNull();
  });
});
