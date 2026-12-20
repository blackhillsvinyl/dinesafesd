import { useEffect, useRef, useState } from 'react';
import MapPanels from '../components/MapPanels';
import { useMapController } from '../lib/useMapController';
import { format } from 'date-fns';
import { useScopedIndex } from '../lib/useScopedIndex';
import QuickView from '../components/QuickView';
import StackPicker from '../components/StackPicker';
import MapResults, { type SheetSize } from '../components/MapResults';
import CitySearch from '../components/CitySearch';
import type { CityEntry } from '../components/CitySearch';
import { isVerifiedLocation } from '../lib/geo';
import { scopeMeta } from '../lib/meta';
import { cityKey } from '../lib/search';
import { scopeCopy, scopeFeatures, scopePath } from '../lib/scope';
import type { Scope } from '../lib/scope';
import {
  NO_FILTERS,
  activeMapFilterCount,
} from '../lib/filters';
import type { MapFilters, PlacementFilter } from '../lib/filters';
import { usePageMeta } from '../lib/usePageMeta';
import type { Restaurant } from '../types';

// Survives SPA navigation (e.g. quick view → full report → back), so the map
// reopens exactly where the user left it instead of resetting to the whole
// area. Null until the map has been moved once. One per scope: the main map
// and the Wyoming map each keep their own view.
interface SavedView {
  center: [number, number] | null;
  zoom: number | null;
  selectedId: string | null;
  sheet?: SheetSize;
  listShown?: number;
  scrollTop?: number;
}
const savedViews: Record<Scope, SavedView> = {
  sd: { center: null, zoom: null, selectedId: null },
  wy: { center: null, zoom: null, selectedId: null },
};
// Like the camera, the chosen filters survive a trip to a report and back
const savedFilters: Record<Scope, MapFilters> = { sd: NO_FILTERS, wy: NO_FILTERS };
const savedPlacement: Record<Scope, PlacementFilter> = { sd: 'all', wy: 'all' };

type Panel = 'none' | 'filters' | 'legend' | 'list';

const INTRO_KEY = 'dinesafe:intro-hidden';
// The list shows this many at a time; "Show more" adds another page, so the
// whole view can be read without zooming.
const LIST_PAGE = 50;
function introHidden(): boolean {
  try {
    return localStorage.getItem(INTRO_KEY) === '1';
  } catch {
    return false;
  }
}

export default function MapPage({ scope = 'sd' }: { scope?: Scope }) {
  const meta = scopeMeta(scope, '/');
  usePageMeta(meta);
  const copy = scopeCopy(scope);
  const features = scopeFeatures(scope);
  const savedView = savedViews[scope];
  const [INTRO_LEAD, ...INTRO_REST] = copy.homeIntro.split('. ');
  const restoreFocus = useRef(false);
  const triggerRefs = useRef<Partial<Record<Panel, HTMLButtonElement | null>>>({});
  const [filters, setFilters] = useState<MapFilters>(savedFilters[scope]);
  useEffect(() => {
    savedFilters[scope] = filters;
  }, [filters, scope]);
  const [placement, setPlacement] = useState<PlacementFilter>(savedPlacement[scope]);
  useEffect(() => {
    savedPlacement[scope] = placement;
  }, [placement, scope]);
  const [sheetSize, setSheetSize] = useState<SheetSize>(savedView.sheet ?? 'peek');
  const [panel, setPanel] = useState<Panel>(sheetSize === 'peek' ? 'none' : 'list');
  useEffect(() => {
    savedView.sheet = panel === 'list' ? sheetSize : 'peek';
  }, [savedView, panel, sheetSize]);
  const [searching, setSearching] = useState(false);
  const [showIntro, setShowIntro] = useState(() => !introHidden());
  const [listShown, setListShown] = useState(savedView.listShown ?? LIST_PAGE);
  useEffect(() => { savedView.listShown = listShown; }, [savedView, listShown]);

  const { data: index, isError, isFetching, refetch } = useScopedIndex(scope);

  const {
    containerRef, mapRef, geolocateRef, openerRef, selected, setSelected, stack, setStack,
    notice, showNotice, cityBoundsRef, refreshInViewRef, inView, shownCount, unlocatedCount,
  } = useMapController(scope, index, filters, savedView);

  const flyToCity = (c: CityEntry) => {
    setSelected(null);
    setStack(null);
    mapRef.current?.fitBounds(c.bounds, { padding: 70, maxZoom: 14.5, duration: 1200 });
  };

  const flyToRestaurant = (r: Restaurant) => {
    openerRef.current = document.getElementById('map-search');
    setStack(null);
    setSelected(r);
    if (isVerifiedLocation(r)) {
      mapRef.current?.flyTo({ center: [r.longitude, r.latitude], zoom: 17.2, duration: 1200 });
    } else {
      // No trusted pin to fly to — settle for the city footprint if we have
      // one, and let the quick view carry the details.
      const entry = cityBoundsRef.current.get(cityKey(r));
      if (entry) {
        mapRef.current?.fitBounds(entry.bounds, { padding: 70, maxZoom: 14.5, duration: 1200 });
      } else if (r.geo_precision === 'city') {
        // No pinned neighbors either (a town where nothing is verified yet):
        // the record sits at its town, so open the map there, town-wide.
        mapRef.current?.flyTo({ center: [r.longitude, r.latitude], zoom: 12, duration: 1200 });
      }
    }
  };

  const activeFilterCount = activeMapFilterCount(filters);
  const filtering = activeFilterCount > 0;
  const togglePanel = (p: Panel) => {
    if (selected || stack) {
      setSelected(null);
      setStack(null);
    }
    if (p === 'list' && window.innerWidth >= 900) {
      setPanel('list');
      setSheetSize('half');
      requestAnimationFrame(() => document.getElementById('view-results')?.focus());
      return;
    }
    const next = panel === p ? 'none' : p;
    if (next === 'list') {
      setSheetSize('half');
      refreshInViewRef.current();
      setListShown(LIST_PAGE);
    }
    setPanel(next);
  };
  const closePanel = (restoreFocus: boolean) => {
    const was = panel;
    setPanel('none');
    if (restoreFocus) triggerRefs.current[was]?.focus();
  };

  // Close the card and, if focus was inside it, send focus back to whatever
  // opened it (a marker, the list button, or the search box).
  const closeCard = (viaKeyboard = false) => {
    const card = document.querySelector('.quickview');
    const hadFocus = viaKeyboard || (!!card && card.contains(document.activeElement));
    setSelected(null);
    setStack(null);
    if (hadFocus) restoreFocus.current = true;
  };
  // Runs after React has removed the card. (An animation frame is not
  // reliable here: frames don't fire in a background or throttled tab, which
  // left focus on the page body.)
  useEffect(() => {
    if (selected || stack || !restoreFocus.current) return;
    restoreFocus.current = false;
    const opener = openerRef.current;
    if (opener && opener.isConnected) opener.focus();
    else mapRef.current?.getCanvas().focus();
  }, [selected, stack]);

  const refreshed = index ? format(new Date(index.updated_at), 'MMM d, yyyy') : null;
  const panelButton = (p: Exclude<Panel, 'none'>, label: string) => (
    <button
      type="button"
      ref={(el) => {
        triggerRefs.current[p] = el;
      }}
      className={`map-btn${panel === p ? ' open' : ''}${p === 'filters' && filtering ? ' filtering' : ''}`}
      onClick={() => togglePanel(p)}
      aria-expanded={p === 'list' && window.innerWidth >= 900 ? undefined : panel === p}
      aria-controls={panel === p ? `map-panel-${p}` : undefined}
    >
      {label}
    </button>
  );

  return (
    <div className="map-page">
      <h1 className="sr-only">{copy.mapHeading}</h1>
      {showIntro && (
        <div className="map-intro">
          <p>
            <strong>{INTRO_LEAD}.</strong> {INTRO_REST.join('. ')}
          </p>
          <button
            type="button"
            className="intro-hide"
            onClick={() => {
              setShowIntro(false);
              try {
                localStorage.setItem(INTRO_KEY, '1');
              } catch {
                /* not stored — it will show again next visit */
              }
            }}
          >
            Hide<span className="sr-only"> introduction</span>
          </button>
        </div>
      )}
      <div
        className={`map-wrap${selected || stack ? ' has-selection' : ''}`}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          // Close whatever holds focus first; otherwise the card, then a panel
          const inPanel = !!(e.target as HTMLElement).closest?.('.map-panel');
          if (inPanel && panel !== 'none') closePanel(true);
          else if (inPanel) triggerRefs.current.list?.focus();
          else if (selected || stack) closeCard(true);
          else if (panel !== 'none') closePanel(true);
        }}
      >
        <div className={`map-toolbar${searching ? ' searching' : ''}`}>
          <CitySearch
            restaurants={index?.restaurants ?? []}
            onPick={flyToCity}
            onPickRestaurant={flyToRestaurant}
            searchPath={scopePath(scope, '/search')}
            showPlacement={features.listsUnlocated}
            onOpenChange={(open) => {
              setSearching(open);
              if (open) { setPanel('none'); setSelected(null); setStack(null); }
            }}
          />
          <div className="map-actions">
            {panelButton('filters', activeFilterCount ? `Filters (${activeFilterCount})` : 'Filters')}
            <button
              type="button"
              className="map-btn"
              onClick={() => {
                setPanel('none');
                setSelected(null);
                setStack(null);
                if (!geolocateRef.current?.trigger()) {
                  showNotice('Location isn’t available in this browser.');
                }
              }}
            >
              <svg className="map-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <circle cx="12" cy="12" r="3.2" fill="currentColor" />
                <circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              Near me
            </button>
            {panelButton('legend', 'Legend')}
            {panelButton('list', 'List')}
          </div>

          {(panel === 'filters' || panel === 'legend') && (
            <MapPanels
              panel={panel} features={features} filters={filters} setFilters={setFilters}
              filtering={filtering} refreshed={refreshed} index={index} onClose={() => closePanel(true)}
            />
          )}
        </div>

        <div
          ref={containerRef}
          className="map-container"
          onClickCapture={() => {
            // Any click on the map closes an open dropdown panel
            if (panel !== 'list' || window.innerWidth < 900) setPanel('none');
          }}
        />

        {!searching && (panel === 'none' || panel === 'list') && index && (
          <MapResults
            inView={inView} listsUnlocated={features.listsUnlocated}
            selectedId={selected?.id} scrollMemory={savedView}
            placement={placement} setPlacement={setPlacement} filtering={filtering}
            size={panel === 'list' ? sheetSize : 'peek'}
            listShown={listShown} setListShown={setListShown}
            resize={size => {
              setSheetSize(size);
              setPanel(size === 'peek' ? 'none' : 'list');
            }}
            onClose={() => closePanel(true)}
            onPick={r => {
              if (isVerifiedLocation(r)) {
                setStack(null);
                setSelected(r);
              } else flyToRestaurant(r);
              openerRef.current = triggerRefs.current.list ?? null;
            }}
          />
        )}

        <div className="map-notice" role="alert">
          {notice}
        </div>
        {isError && !index && (
          <div className="map-load-error" role="alert">
            <p>
              <strong>We couldn’t load the restaurants.</strong> This looks like a temporary
              connection or server problem.
            </p>
            <button type="button" className="filter-chip" onClick={() => refetch()} disabled={isFetching}>
              {isFetching ? 'Trying again…' : 'Try again'}
            </button>
          </div>
        )}
        {selected ? (
          <QuickView restaurant={selected} onClose={() => closeCard()} />
        ) : stack ? (
          <StackPicker
            restaurants={stack}
            onPick={(r) => {
              setStack(null);
              setSelected(r);
            }}
            onClose={() => closeCard()}
          />
        ) : null}
        <p className={`map-status${selected || stack ? ' covered' : ''}`} role="status">
          {shownCount === null ? (
            isError ? (
              'Restaurants could not be loaded.'
            ) : (
              'Loading restaurants…'
            )
          ) : (
            <>
              {shownCount.toLocaleString()} restaurant{shownCount === 1 ? '' : 's'} on the map
              {filtering ? ' (filtered)' : ''}
              {features.listsUnlocated && <> · {unlocatedCount.toLocaleString()} not on the map yet</>}
              {refreshed && <span className="map-status-date"> · Data refreshed {refreshed}</span>}
            </>
          )}
        </p>
      </div>
    </div>
  );
}
