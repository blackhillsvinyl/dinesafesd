import { useEffect, useRef, useState } from 'react';
import { useMapData } from './useMapData';
import { coverageFor, scopeCopy, type Scope } from './scope';
import type { MapFilters } from './filters';
import type { Restaurant, RestaurantIndex } from '../types';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { RESULT_TIER_COLORS } from './compliance';
import { OVERDUE_OUTLINE, dotLabel, tierCounts } from './mapFeatures';
import { useEffectiveDark } from './theme';
import { locationStartCamera, shouldStartAtLocation } from './mapView';
import type { LocationPermission } from './mapView';

const LIGHT_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const DARK_STYLE = 'https://tiles.openfreemap.org/styles/dark';

// One uniform clustered view at every zoom: cluster counts only ever
// reflect the points inside them (viewport-true), and groups split
// progressively with each zoom step — no hard city-rollup thresholds.

// SVG donut for a cluster: ring segments proportional to each result tier's
// share (score bands best to worst, then no result, in and out of
// compliance), count in the hole.
function donutElement(counts: number[], total: number, dark: boolean): HTMLDivElement {
  const r = total >= 500 ? 30 : total >= 100 ? 25 : total >= 10 ? 20 : 16;
  const ring = Math.max(5, Math.round(r * 0.3));
  const r0 = r - ring;
  const w = r * 2;
  let angle = -Math.PI / 2; // start at 12 o'clock
  const segs: string[] = [];
  for (let i = 0; i < counts.length; i++) {
    if (!counts[i]) continue;
    const frac = counts[i] / total;
    const a0 = angle;
    const a1 = angle + frac * 2 * Math.PI;
    angle = a1;
    if (frac >= 0.999) {
      segs.push(
        `<circle cx="${r}" cy="${r}" r="${(r + r0) / 2}" fill="none" stroke="${RESULT_TIER_COLORS[i]}" stroke-width="${ring}"/>`
      );
      continue;
    }
    const mid = (r + r0) / 2;
    const x0 = r + mid * Math.cos(a0);
    const y0 = r + mid * Math.sin(a0);
    const x1 = r + mid * Math.cos(a1);
    const y1 = r + mid * Math.sin(a1);
    const large = a1 - a0 > Math.PI ? 1 : 0;
    segs.push(
      `<path d="M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${mid} ${mid} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}" fill="none" stroke="${RESULT_TIER_COLORS[i]}" stroke-width="${ring}"/>`
    );
  }
  const bg = dark ? '#101a2e' : '#ffffff';
  const ink = dark ? '#e2e8f0' : '#0f172a';
  const fontSize = total >= 1000 ? 11 : total >= 100 ? 12 : 12;
  const label = total >= 1000 ? `${(total / 1000).toFixed(1)}k` : String(total);
  const el = document.createElement('div');
  el.innerHTML =
    `<svg width="${w}" height="${w}" viewBox="0 0 ${w} ${w}" aria-hidden="true" focusable="false" style="display:block;cursor:pointer">` +
    `<circle cx="${r}" cy="${r}" r="${r0 + 1}" fill="${bg}"/>` +
    segs.join('') +
    `<text x="${r}" y="${r}" text-anchor="middle" dominant-baseline="central" font-size="${fontSize}" font-weight="700" fill="${ink}" font-family="-apple-system,Segoe UI,Roboto,sans-serif">${label}</text>` +
    `</svg>`;
  return el;
}

// The location start runs once per page load and scope: not when returning
// to the map from a report, and not when the map is rebuilt for a
// color-scheme change.
const locationStartTried: Record<Scope, boolean> = { sd: false, wy: false };
// The "Near me" button zooms closer than the start-up move does
const NEAR_ME_FIT = { maxZoom: 15 };

// Individual dots get a focusable stand-in only while there are few enough
// in view to be useful; beyond this, rings and the list cover the same ground.
const MAX_DOT_PROXIES = 150;

interface CameraMemory {
  center: [number, number] | null;
  zoom: number | null;
  selectedId: string | null;
}

export function useMapController(
  scope: Scope, index: RestaurantIndex | undefined, filters: MapFilters, savedView: CameraMemory,
) {
  const coverage = coverageFor(scope);
  const copy = scopeCopy(scope);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const geolocateRef = useRef<maplibregl.GeolocateControl | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [selected, setSelected] = useState<Restaurant | null>(null);
  const [stack, setStack] = useState<Restaurant[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dark = useEffectiveDark();
  const showNotice = (msg: string) => {
    setNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 8000);
  };
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);
  const { byId, dataRef, cityBoundsRef, syncRef, refreshInViewRef, inView, shownCount, unlocatedCount } =
    useMapData(mapRef, scope, index, filters);

  // Restore only after the scoped index is available.
  useEffect(() => {
    if (index && savedView.selectedId) setSelected(byId.current.get(savedView.selectedId) ?? null);
  }, [index, savedView, byId]);

  // Remember selection (and clear it when closed) across navigation
  useEffect(() => {
    if (index) savedView.selectedId = selected?.id ?? null;
  }, [selected, index]);

  useEffect(() => {
    if (!containerRef.current) return;
    const freshLoad = !locationStartTried[scope];
    locationStartTried[scope] = true;
    const hasSavedView = savedView.center !== null;
    let cancelled = false;
    // True only while the start-up move is in flight: its outcome is never
    // announced, because the visitor did not press anything.
    let autoLocating = false;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: dark ? DARK_STYLE : LIGHT_STYLE,
      // Resume where the user left off; otherwise open on the whole area
      ...(savedView.center && savedView.zoom != null
        ? { center: savedView.center, zoom: savedView.zoom }
        : { bounds: coverage.bounds, fitBoundsOptions: { padding: 20 } }),
      minZoom: coverage.minZoom,
      maxZoom: 19,
      maxBounds: coverage.maxBounds,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    refreshInViewRef.current();
    const resized = new ResizeObserver(() => map.resize());
    resized.observe(containerRef.current);
    // Exposed for end-to-end tests (canvas layers aren't DOM-inspectable)
    (window as unknown as { __map: maplibregl.Map }).__map = map;
    map.getCanvas().setAttribute('aria-label', copy.mapLabel);
    // Zoom buttons sit bottom-right so the search and filter bar owns the top
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    // The control draws the location dot; its icon-only button is hidden in
    // CSS and replaced by the labeled "Near me" button in the toolbar.
    const geolocate = new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
      fitBoundsOptions: NEAR_ME_FIT,
      showAccuracyCircle: true,
    });
    map.addControl(geolocate, 'bottom-right');
    geolocateRef.current = geolocate;
    const endAutoLocate = () => {
      autoLocating = false;
      geolocate.options.fitBoundsOptions = NEAR_ME_FIT;
    };
    geolocate.on('geolocate', () => {
      if (autoLocating) endAutoLocate();
    });
    // Surface geolocation failures instead of a silently dead button
    geolocate.on('error', (e: GeolocationPositionError) => {
      if (autoLocating) {
        endAutoLocate();
        return;
      }
      const msg =
        e?.code === 1
          ? 'Location permission is blocked — allow location access for this site and try again.'
          : e?.code === 3
            ? 'Locating timed out — try again.'
            : 'Could not determine your location.';
      showNotice(msg);
    });
    geolocate.on('outofmaxbounds', () => {
      if (autoLocating) {
        endAutoLocate();
        return;
      }
      showNotice(coverage.outOfArea);
    });

    // Open at the visitor's location. The fix is read here first so a
    // location outside the area leaves the opening view alone; a fix inside
    // is handed to the control, which draws the location dot.
    const startAtLocation = async () => {
      let permission: LocationPermission = 'unknown';
      try {
        permission = (await navigator.permissions.query({ name: 'geolocation' })).state;
      } catch {
        /* Permissions API unavailable: asking is still fine */
      }
      const go = shouldStartAtLocation({
        freshLoad,
        hasSavedView,
        urlHasTarget: window.location.search.length > 1 || window.location.hash.length > 1,
        hasGeolocation: 'geolocation' in navigator,
        permission,
      });
      if (!go || cancelled) return;
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const camera = locationStartCamera(pos.coords, coverage.bounds);
          if (!camera || cancelled) return;
          autoLocating = true;
          geolocate.options.fitBoundsOptions = { maxZoom: camera.zoom };
          if (!geolocate.trigger()) {
            // Control not ready: still move, just without the dot
            endAutoLocate();
            map.easeTo(camera);
          }
        },
        () => {
          /* Refused or timed out: stay on the whole area and say nothing */
        },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
      );
    };

    // Set up restaurants as soon as the style is ready. Waiting for the map's
    // 'load' event would also wait for every base-map tile, so a slow or
    // failing tile host would leave the map with no restaurants at all.
    const setUp = () => {
      // The dark basemap draws place names in mid-gray at 10px on near-black.
      // Same style, same fonts — just enough ink to read them.
      if (dark) {
        for (const layer of map.getStyle().layers ?? []) {
          if (layer.type !== 'symbol' || !layer.layout?.['text-field']) continue;
          const place = layer.id.startsWith('place_');
          map.setPaintProperty(layer.id, 'text-color', place ? '#d5dde8' : '#9fb0c6');
          map.setPaintProperty(layer.id, 'text-halo-color', 'rgba(5, 10, 20, 0.9)');
          map.setPaintProperty(layer.id, 'text-halo-width', 1.4);
          if (place && typeof layer.layout['text-size'] === 'number') {
            map.setLayoutProperty(layer.id, 'text-size', layer.layout['text-size'] + 2);
          }
        }
      }

      // One clustered source at every zoom. Cluster counts are viewport-
      // true (a cluster only counts the points inside it) and split
      // progressively as you zoom; same-address stacks that never separate
      // open a picker on tap.
      const tierCounter = (i: number): maplibregl.ExpressionSpecification =>
        ['+', ['case', ['==', ['get', 'tier'], i], 1, 0]] as unknown as maplibregl.ExpressionSpecification;
      map.addSource('restaurants-fine', {
        type: 'geojson',
        data: dataRef.current,
        maxzoom: 20, // must exceed clusterMaxZoom or expansion zoom saturates
        cluster: true,
        clusterRadius: 35,
        clusterMaxZoom: 19,
        clusterProperties: Object.fromEntries(
          RESULT_TIER_COLORS.map((_, i) => [`t${i}`, tierCounter(i)])
        ),
      });
      // Text/halo colors for our labels, tuned per basemap
      const labelInk = dark ? '#f1f5f9' : '#1e293b';
      const labelHalo = dark ? '#050a14' : '#ffffff';

      map.addLayer({
        id: 'fine-dot',
        type: 'circle',
        source: 'restaurants-fine',
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': ['get', 'color'],
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 4, 6, 5, 12, 6, 17, 9],
          // Dark outline: 12+ months since the last inspection. The fill keeps
          // the result color; fading it would read as a different score band.
          'circle-stroke-color': ['case', ['get', 'overdue'], OVERDUE_OUTLINE, '#ffffff'],
          'circle-stroke-width': ['case', ['get', 'overdue'], 3, 2],
        },
      });
      // Names once zoomed in enough for points to separate — no need to tap
      // a blank dot to find out what it is. (City names come from the
      // basemap at every zoom.)
      map.addLayer({
        id: 'restaurant-label',
        type: 'symbol',
        source: 'restaurants-fine',
        minzoom: 13,
        filter: ['!', ['has', 'point_count']],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': 12,
          'text-anchor': 'top',
          'text-offset': [0, 0.9],
          'text-max-width': 9,
          'text-optional': true,
        },
        paint: {
          'text-color': labelInk,
          'text-halo-color': labelHalo,
          'text-halo-width': 1.8,
        },
      });

      // Rings (clusters) and dots are exposed as named DOM buttons. Rings are
      // drawn by their DOM element; dots are drawn on the canvas with an
      // invisible button on top. All of them share ONE tab stop: Tab reaches
      // the group, arrow keys move between markers in view.
      interface Marker {
        marker: maplibregl.Marker;
        el: HTMLElement;
        lngLat: [number, number];
        activate: (viaKeyboard: boolean) => void;
      }
      const pool = new Map<string, Marker>();
      let rovingKey: string | null = null;
      let focusAfterMove = false;
      const src = () => map.getSource('restaurants-fine') as maplibregl.GeoJSONSource;

      const onScreen = (lngLat: [number, number]) => {
        const p = map.project(lngLat);
        const c = map.getContainer();
        return p.x >= 0 && p.y >= 0 && p.x <= c.clientWidth && p.y <= c.clientHeight;
      };
      // Reading order: rows top to bottom, left to right within a row
      const orderedKeys = () =>
        [...pool.entries()]
          .filter(([, m]) => onScreen(m.lngLat))
          .map(([key, m]) => ({ key, p: map.project(m.lngLat) }))
          .sort((a, b) => Math.round(a.p.y / 56) - Math.round(b.p.y / 56) || a.p.x - b.p.x)
          .map((x) => x.key);
      const syncRoving = () => {
        const keys = orderedKeys();
        if (!rovingKey || !keys.includes(rovingKey)) rovingKey = keys[0] ?? null;
        const visible = new Set(keys);
        for (const [key, m] of pool) {
          m.el.tabIndex = key === rovingKey ? 0 : -1;
          // Markers outside the view are neither focusable nor announced
          if (visible.has(key)) m.el.removeAttribute('aria-hidden');
          else m.el.setAttribute('aria-hidden', 'true');
        }
      };
      const addMarker = (
        key: string,
        el: HTMLElement,
        lngLat: [number, number],
        label: string,
        activate: (viaKeyboard: boolean) => void
      ) => {
        el.classList.add('map-marker-btn');
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', label);
        el.tabIndex = -1;
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          activate(false);
        });
        el.addEventListener('focus', () => {
          rovingKey = key;
        });
        el.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            ev.stopPropagation();
            activate(true);
            return;
          }
          const step =
            ev.key === 'ArrowRight' || ev.key === 'ArrowDown'
              ? 1
              : ev.key === 'ArrowLeft' || ev.key === 'ArrowUp'
                ? -1
                : 0;
          if (!step && ev.key !== 'Home' && ev.key !== 'End') return;
          ev.preventDefault();
          ev.stopPropagation(); // don't also pan the map
          const keys = orderedKeys();
          if (!keys.length) return;
          const at = keys.indexOf(key);
          const next =
            ev.key === 'Home'
              ? keys[0]
              : ev.key === 'End'
                ? keys[keys.length - 1]
                : keys[(at + step + keys.length) % keys.length];
          rovingKey = next;
          syncRoving();
          pool.get(next)?.el.focus();
        });
        const marker = new maplibregl.Marker({ element: el }).setLngLat(lngLat).addTo(map);
        // addTo() only fills in a generic label when none is set; make sure
        // ours survives regardless of library version.
        el.setAttribute('aria-label', label);
        pool.set(key, { marker, el, lngLat, activate });
      };

      const clusterClick = (clusterId: number, coords: [number, number], viaKeyboard: boolean) => {
        src()
          .getClusterExpansionZoom(clusterId)
          .then((zoom) => {
            if (zoom <= map.getMaxZoom() && zoom > map.getZoom() + 0.05) {
              focusAfterMove = viaKeyboard;
              map.easeTo({ center: coords, zoom });
            } else {
              src()
                .getClusterLeaves(clusterId, 100, 0)
                .then((leaves) => {
                  const group = leaves
                    .map((l) => byId.current.get((l.properties as { id?: string })?.id ?? ''))
                    .filter((rr): rr is Restaurant => !!rr);
                  if (group.length) {
                    setSelected(null);
                    setStack(group);
                  }
                });
            }
          });
      };
      const updateClusterMarkers = () => {
        if (!map.getSource('restaurants-fine')) return;
        const feats = map.querySourceFeatures('restaurants-fine', {
          filter: ['has', 'point_count'],
        } as never);
        const seen = new Set<string>();
        for (const f of feats) {
          const props = f.properties as Record<string, number>;
          const id = props.cluster_id;
          const key = `c:${id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (!pool.has(key)) {
            const total = props.point_count;
            const counts = tierCounts(props);
            const el = donutElement(counts, total, dark);
            const coords = (f.geometry as GeoJSON.Point).coordinates as [number, number];
            // The name starts with the text drawn in the ring ("1.1k") so
            // speech-input users can say what they see.
            const shown = total >= 1000 ? `${(total / 1000).toFixed(1)}k (${total.toLocaleString()})` : String(total);
            addMarker(key, el, coords, `${shown} restaurants. Activate to zoom in.`, (viaKeyboard) => {
              openerRef.current = el;
              clusterClick(id, coords, viaKeyboard);
            });
            // Name the area once we know it: the most common city in the ring
            src()
              .getClusterLeaves(id, 25, 0)
              .then((leaves) => {
                const tally = new Map<string, number>();
                for (const l of leaves) {
                  const city = byId.current.get((l.properties as { id?: string })?.id ?? '')?.city;
                  if (city) tally.set(city, (tally.get(city) ?? 0) + 1);
                }
                const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
                if (top) {
                  el.setAttribute(
                    'aria-label',
                    `${shown} restaurants ${tally.size > 1 ? 'around' : 'in'} ${top}. Activate to zoom in.`
                  );
                }
              })
              .catch(() => {});
          }
        }
        for (const [key, m] of pool) {
          if (key.startsWith('c:') && !seen.has(key)) {
            m.marker.remove();
            pool.delete(key);
          }
        }
      };
      // Runs when the map settles, not per frame: which dots are in view only
      // changes with the camera or the data.
      const updateDotMarkers = () => {
        if (!map.getSource('restaurants-fine')) return;
        const feats = map.querySourceFeatures('restaurants-fine', {
          filter: ['!', ['has', 'point_count']],
        } as never);
        const ids = new Set<string>();
        for (const f of feats) {
          const id = (f.properties as { id?: string }).id;
          if (id) ids.add(id);
        }
        const seen = new Set<string>();
        if (ids.size <= MAX_DOT_PROXIES) {
          for (const id of ids) {
            const r = byId.current.get(id);
            if (!r) continue;
            const key = `p:${id}`;
            seen.add(key);
            if (pool.has(key)) continue;
            const el = document.createElement('div');
            el.className = 'dot-proxy';
            addMarker(key, el, [r.longitude, r.latitude], dotLabel(r), () => {
              focusAfterMove = false;
              openerRef.current = el;
              setStack(null);
              setSelected(r);
            });
          }
        }
        for (const [key, m] of pool) {
          if (key.startsWith('p:') && !seen.has(key)) {
            m.marker.remove();
            pool.delete(key);
          }
        }
      };
      map.on('render', updateClusterMarkers);
      map.on('idle', () => {
        updateDotMarkers();
        syncRoving();
        // A ring was opened from the keyboard and no longer exists; hand
        // focus to the marker nearest the middle of the new view — unless
        // the user has already moved on (opened a card, tabbed elsewhere).
        const active = document.activeElement;
        const focusIsOurs =
          !active || active === document.body || map.getContainer().contains(active);
        if (focusAfterMove && !focusIsOurs) focusAfterMove = false;
        if (focusAfterMove) {
          focusAfterMove = false;
          const c = map.getContainer();
          const mid = { x: c.clientWidth / 2, y: c.clientHeight / 2 };
          let best: string | null = null;
          let bestD = Infinity;
          for (const key of orderedKeys()) {
            const p = map.project(pool.get(key)!.lngLat);
            const d = (p.x - mid.x) ** 2 + (p.y - mid.y) ** 2;
            if (d < bestD) {
              bestD = d;
              best = key;
            }
          }
          if (best) {
            rovingKey = best;
            syncRoving();
            pool.get(best)!.el.focus();
          } else {
            map.getCanvas().focus();
          }
        }
      });
      map.on('remove', () => {
        for (const m of pool.values()) m.marker.remove();
        pool.clear();
      });

      // Click a restaurant → quick view (pointer fallback when a dot has no
      // DOM stand-in because too many are in view)
      map.on('click', 'fine-dot', (e) => {
        const id = e.features?.[0]?.properties?.id as string | undefined;
        if (id) {
          openerRef.current = null;
          setStack(null);
          setSelected(byId.current.get(id) ?? null);
        }
      });

      map.on('mouseenter', 'fine-dot', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'fine-dot', () => { map.getCanvas().style.cursor = ''; });

      // Tapping empty map dismisses the quick view / picker
      map.on('click', (e) => {
        const hits = map.queryRenderedFeatures(e.point, {
          layers: ['fine-dot'],
        });
        if (hits.length === 0) {
          setSelected(null);
          setStack(null);
        }
      });
    };
    const ready = () => {
      setUp();
      void startAtLocation();
    };
    if (map.isStyleLoaded()) ready();
    else map.once('style.load', ready);

    // First-load belt and suspenders: once the style settles, make sure
    // every source holds the latest data (fixes the initial-load race that
    // left the fine source empty until a filter toggle).
    map.once('idle', () => syncRef.current(map));

    // Remember the camera so returning from a report resumes this view
    map.on('moveend', () => {
      const c = map.getCenter();
      savedView.center = [c.lng, c.lat];
      savedView.zoom = map.getZoom();
      refreshInViewRef.current();
    });

    return () => {
      cancelled = true;
      resized.disconnect();
      map.remove();
      mapRef.current = null;
      geolocateRef.current = null;
    };
    // scope never changes for a mounted page (routes key it); listed for clarity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark, scope]);

  return {
    containerRef, mapRef, geolocateRef, openerRef, selected, setSelected, stack, setStack,
    notice, showNotice, cityBoundsRef, refreshInViewRef, inView, shownCount, unlocatedCount,
  };
}
