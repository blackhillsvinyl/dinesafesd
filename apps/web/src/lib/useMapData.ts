import { useEffect, useRef, useState, type RefObject } from 'react';
import type maplibregl from 'maplibre-gl';
import { buildCityList, type CityEntry } from '../components/CitySearch';
import { isVerifiedLocation, mapPlacement } from './geo';
import { isFavorite, useSavedVersion } from './saved';
import { inCoverage } from './mapView';
import { coverageFor, scopeFeatures, type Scope } from './scope';
import { toFeatureCollection } from './mapFeatures';
import { passesMapFilters, type MapFilters } from './filters';
import type { Restaurant, RestaurantIndex } from '../types';

export function useMapData(
  mapRef: RefObject<maplibregl.Map | null>, scope: Scope,
  index: RestaurantIndex | undefined, filters: MapFilters,
) {
  const features = scopeFeatures(scope);
  const coverage = coverageFor(scope);
  const savedVersion = useSavedVersion();
  const byId = useRef<Map<string, Restaurant>>(new Map());
  const mappableRef = useRef<Restaurant[]>([]);
  // Places with no verified location: listed (Wyoming preview), never pinned
  const unlocatedRef = useRef<Restaurant[]>([]);
  const dataRef = useRef<GeoJSON.FeatureCollection>({ type: 'FeatureCollection', features: [] });
  const cityBoundsRef = useRef<Map<string, CityEntry>>(new Map());
  const [shownCount, setShownCount] = useState<number | null>(null);
  const [unlocatedCount, setUnlocatedCount] = useState(0);
  const [inView, setInView] = useState<Restaurant[]>([]);
  // Push the latest feature data into every map source. Safe to call any
  // time: no-ops until the style (and thus the sources) actually exists —
  // the 'idle' listener in the map effect re-runs it after initial load, so
  // the first data arrival can never race the style and leave a source
  // empty.
  const syncSources = (map: maplibregl.Map | null) => {
    if (!map) return;
    // Gate on our own source existing, not on isStyleLoaded(): that is false
    // while any base-map tile is pending or failing, which used to leave the
    // restaurants off the map whenever the tile host was slow or down.
    let src: maplibregl.GeoJSONSource | undefined;
    try {
      src = map.getSource('restaurants-fine') as maplibregl.GeoJSONSource | undefined;
    } catch {
      return; // style not created yet — setUp() reads dataRef when it runs
    }
    if (src) src.setData(dataRef.current);
  };
  const syncRef = useRef(syncSources);
  syncRef.current = syncSources;

  // Text alternative to the map: the restaurants inside the current view
  const refreshInView = () => {
    const map = mapRef.current;
    if (!map) return;
    const b = map.getBounds();
    // Not-yet-located places sit at their town's coordinates, so "in view"
    // means their town is in view.
    setInView(
      [...mappableRef.current, ...unlocatedRef.current]
        .filter((r) => b.contains([r.longitude, r.latitude]))
        .sort((x, y) => x.name.localeCompare(y.name))
    );
  };
  const refreshInViewRef = useRef(refreshInView);
  refreshInViewRef.current = refreshInView;

  // Keep an id→restaurant lookup + current feature data. Push into the source
  // if it already exists; otherwise the map 'load' handler reads dataRef.
  useEffect(() => {
    if (!index) return;
    // Pins, city bubbles, and city bounds all come from verified locations
    // only — an unverified coordinate must never place anything on the map.
    // User filters (score / critical / category exclusions) apply on top.
    const mappable = index.restaurants
      .filter(isVerifiedLocation)
      .filter((r) => passesMapFilters(r, filters, isFavorite));
    byId.current = new Map(index.restaurants.map((r) => [r.id, r]));
    mappableRef.current = mappable;
    const unlocated = features.listsUnlocated
      ? index.restaurants.filter(
          (r) =>
            mapPlacement(r) === 'not-located' &&
            inCoverage(r.longitude, r.latitude, coverage.bounds) &&
            passesMapFilters(r, filters, isFavorite)
        )
      : [];
    unlocatedRef.current = unlocated;
    setShownCount(mappable.length);
    setUnlocatedCount(unlocated.length);
    dataRef.current = toFeatureCollection(mappable);
    cityBoundsRef.current = new Map(buildCityList(mappable).map((c) => [c.key, c]));
    syncSources(mapRef.current);
    refreshInView();
  }, [index, filters, savedVersion, scope]);

  return { byId, dataRef, cityBoundsRef, syncRef, refreshInViewRef, inView, shownCount, unlocatedCount };
}
