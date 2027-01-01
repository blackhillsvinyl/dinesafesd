import { useLayoutEffect, useRef } from 'react';
import type { Restaurant } from '../types';
import { mapPlacement } from '../lib/geo';
import { matchesPlacement, PLACEMENT_FILTERS, type PlacementFilter } from '../lib/filters';
import AgeChip from './AgeChip';
import PlaceTag from './PlaceTag';
import ResultPill from './ResultPill';

export type SheetSize = 'peek' | 'half' | 'full';
const LIST_PAGE = 50;

interface Props {
  inView: Restaurant[];
  selectedId?: string;
  scrollMemory: { scrollTop?: number };
  filtering: boolean;
  listsUnlocated: boolean;
  placement: PlacementFilter;
  setPlacement: (p: PlacementFilter) => void;
  onPick: (r: Restaurant) => void;
  onClose: () => void;
  size: SheetSize;
  resize: (size: SheetSize) => void;
  listShown: number;
  setListShown: React.Dispatch<React.SetStateAction<number>>;
}

export default function MapResults({
  inView, selectedId, scrollMemory, filtering, listsUnlocated, placement, setPlacement,
  onPick, onClose, size, resize, listShown, setListShown,
}: Props) {
  const start = useRef<{ y: number; height: number } | null>(null);
  const sheet = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const ready = inView.length > 0;
  useLayoutEffect(() => {
    if (ready && scroll.current && !selectedId) scroll.current.scrollTop = scrollMemory.scrollTop ?? 0;
  }, [ready, selectedId, scrollMemory, size]);
  const release = () => {
    start.current = null;
    sheet.current?.style.removeProperty('height');
    sheet.current?.style.removeProperty('transition');
  };
  const dragged = useRef(false);
  const listed = listsUnlocated ? inView.filter((r) => matchesPlacement(r, placement)) : inView;
  const inViewOnMap = listsUnlocated ? inView.filter((r) => mapPlacement(r) === 'on-map').length : inView.length;
  const inViewUnlocated = inView.length - inViewOnMap;
  return (
    <section ref={sheet} className={`map-panel map-list sheet-${size}`} id="map-panel-list" aria-label="Restaurants in this map view">
      <button type="button" className="sheet-grip" aria-expanded={size !== 'peek'}
        aria-controls="view-results"
        onPointerDown={e => {
          if (!e.isPrimary) return;
          start.current = { y: e.clientY, height: sheet.current!.offsetHeight };
          dragged.current = false;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerCancel={release}
        onPointerMove={e => {
          if (!start.current || !e.isPrimary || !sheet.current) return;
          const offset = start.current.y - e.clientY;
          if (Math.abs(offset) < 5) return;
          sheet.current.style.transition = 'none';
          sheet.current.style.height = `clamp(var(--sheet-peek), ${start.current.height + offset}px, 100% - 128px)`;
        }}
        onPointerUp={e => {
          if (start.current === null || !e.isPrimary) return;
          const dy = e.clientY - start.current.y;
          release();
          if (Math.abs(dy) < 18) return;
          dragged.current = true;
          if (dy < 0) resize(size !== 'peek' || dy < -220 ? 'full' : 'half');
          else resize(size === 'full' && dy < 220 ? 'half' : 'peek');
        }}
        onClick={e => {
          if (e.detail === 0 || !dragged.current) resize(size === 'peek' ? 'half' : size === 'half' ? 'full' : 'peek');
          dragged.current = false;
        }}
      >
        <span>{listed.length.toLocaleString()} restaurant{listed.length === 1 ? '' : 's'} in view</span>
        <span>{size === 'peek' ? 'Browse ↑' : size === 'half' ? 'Expand ↑' : 'Map ↓'}</span>
      </button>
      <div className="results-scroll" id="view-results" tabIndex={-1} ref={scroll}
        onScroll={e => { if (e.currentTarget.clientHeight) scrollMemory.scrollTop = e.currentTarget.scrollTop; }}>
        <div className="mf-label">
          {listed.length.toLocaleString()} restaurant{listed.length === 1 ? '' : 's'} in this view
          {listsUnlocated && placement !== 'all'
            ? ` · ${PLACEMENT_FILTERS.find((f) => f.key === placement)?.label.toLowerCase()}`
            : ''}
        </div>
        {listsUnlocated && (
          <>
            <div className="mf-chips" role="group" aria-label="Show places">
              {PLACEMENT_FILTERS.map((f) => (
                <button
                  type="button"
                  key={f.key}
                  className={`filter-chip${placement === f.key ? ' active' : ''}`}
                  aria-pressed={placement === f.key}
                  onClick={() => {
                    setPlacement(f.key);
                    setListShown(LIST_PAGE);
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <p className="legend-note">
              {inViewOnMap.toLocaleString()} on the map, {inViewUnlocated.toLocaleString()} not on
              the map yet. Places not on the map yet are listed by their town; select one to open
              its town on the map.
            </p>
          </>
        )}
        {listed.length > 0 && (
          <p className="legend-note" role="status">
            Sorted by name. Showing {Math.min(listShown, listed.length).toLocaleString()} of{' '}
            {listed.length.toLocaleString()}.
          </p>
        )}
        {listed.length === 0 && (
          <p className="legend-note">
            No restaurants here{filtering || placement !== 'all' ? ' with the current filters' : ''}. Move the map
            or search for a city.
          </p>
        )}
        <ul className="view-list">
          {listed.slice(0, listShown).map((r) => {
            const where = mapPlacement(r);
            return (
              <li key={r.id}>
                <button
                  type="button"
                  className="sp-row"
                  aria-current={selectedId === r.id || undefined}
                  data-restaurant-id={r.id}
                  onClick={() => {
                    // A tap can precede the browser's scroll event.
                    if (scroll.current) scrollMemory.scrollTop = scroll.current.scrollTop;
                    onPick(r);
                  }}
                >
                  <span className="sp-text">
                    <span className="sp-name">{r.name}</span>
                    <span className="view-city">{r.address} · {r.city}, {r.state}</span>
                    {r.has_critical_violations && <span className="view-critical">Critical violation recorded</span>}
                    <AgeChip date={r.latest_inspection_date} />
                    {listsUnlocated && <PlaceTag placement={where} />}
                  </span>
                  <ResultPill className="sp-score" score={r.latest_score} compliance={r.latest_compliance} />
                </button>
              </li>
            );
          })}
        </ul>
        <div className="panel-foot">
          {listed.length > listShown && (
            <button
              type="button"
              className="filter-chip"
              onClick={() => setListShown((n) => n + LIST_PAGE)}
            >
              Show {Math.min(LIST_PAGE, listed.length - listShown)} more ({(listed.length - listShown).toLocaleString()} left)
            </button>
          )}
          <button type="button" className="filter-chip" onClick={() => onClose()}>
            Close list
          </button>
        </div>
      </div>
    </section>
  );
}
