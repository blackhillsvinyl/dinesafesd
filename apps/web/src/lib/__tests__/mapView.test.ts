import { describe, expect, it } from 'vitest';
import { COVERAGE_BOUNDS, LOCATION_START_ZOOM, MAX_BOUNDS, MIN_ZOOM, OUT_OF_AREA_NOTICE, inCoverage, locationStartCamera, shouldStartAtLocation } from '../mapView';

describe('coverage area', () => {
  it('is one box around South Dakota and Wyoming', () => {
    expect(COVERAGE_BOUNDS).toEqual([
      [-111.06, 40.99],
      [-96.44, 45.95],
    ]);
  });

  it('contains towns in both states and on their borders', () => {
    const towns: Record<string, [number, number]> = {
      'Sioux Falls SD': [-96.73, 43.55],
      'Rapid City SD': [-103.23, 44.08],
      'North Sioux City SD': [-96.48, 42.53],
      'Cheyenne WY': [-104.82, 41.14],
      'Jackson WY': [-110.76, 43.48],
      'Evanston WY': [-110.96, 41.27],
      'Lusk WY': [-104.45, 42.76],
    };
    for (const [name, [lng, lat]] of Object.entries(towns)) {
      expect(inCoverage(lng, lat), name).toBe(true);
    }
  });

  it('excludes places outside both states', () => {
    expect(inCoverage(-104.99, 39.74)).toBe(false); // Denver
    expect(inCoverage(-93.27, 44.98)).toBe(false); // Minneapolis
    expect(inCoverage(-111.89, 40.76)).toBe(false); // Salt Lake City
    expect(inCoverage(-108.5, 45.78)).toBe(true); // Billings sits inside the box's rectangle
    expect(inCoverage(-100.78, 46.81)).toBe(false); // Bismarck
  });

  it('pads the outer limit 2° east and west so border towns can be centered', () => {
    expect(MAX_BOUNDS[0][0]).toBeCloseTo(COVERAGE_BOUNDS[0][0] - 2, 5);
    expect(MAX_BOUNDS[1][0]).toBeCloseTo(COVERAGE_BOUNDS[1][0] + 2, 5);
  });

  it('is tall enough for a portrait phone to show both states at once', () => {
    // At the zoom that fits 14.62° of longitude into 280px, a 700px-tall map
    // shows about 22° of latitude. MapLibre zooms in to stay inside maxBounds,
    // so a shorter limit would make the two-state view impossible on a phone.
    expect(MAX_BOUNDS[1][1] - MAX_BOUNDS[0][1]).toBeGreaterThanOrEqual(22);
    expect(MAX_BOUNDS[0][1]).toBeLessThan(COVERAGE_BOUNDS[0][1]);
    expect(MAX_BOUNDS[1][1]).toBeGreaterThan(COVERAGE_BOUNDS[1][1]);
  });

  it('lets a 320px-wide screen zoom out far enough to fit the box', () => {
    const widthDeg = COVERAGE_BOUNDS[1][0] - COVERAGE_BOUNDS[0][0];
    const fitZoom = Math.log2((360 * 280) / (512 * widthDeg));
    expect(MIN_ZOOM).toBeLessThanOrEqual(fitZoom);
  });

  it('names both states when someone is outside the area', () => {
    expect(OUT_OF_AREA_NOTICE).toBe("You're outside South Dakota and Wyoming — the map stays within the two states.");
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
    expect(locationStartCamera(null)).toBeNull();
  });
});
