import { useEffect, useRef } from 'react';
import AgeChip from './AgeChip';
import ResultPill from './ResultPill';
import type { Restaurant } from '../types';

interface Props {
  restaurants: Restaurant[];
  onPick: (r: Restaurant) => void;
  onClose: () => void;
}

/**
 * Picker for multiple restaurants at the same address (food court, mall).
 * Tapping a row opens that restaurant's quick view.
 */
export default function StackPicker({ restaurants, onPick, onClose }: Props) {
  // Only claim a shared address/city when the group actually shares one —
  // groups can also be map-area rollups of nearby (or approximately-located)
  // restaurants with different addresses.
  const addresses = new Set(restaurants.map((r) => r.address.toUpperCase().trim()));
  const cities = new Set(restaurants.map((r) => r.city.toUpperCase().trim()));
  const subtitle =
    addresses.size === 1
      ? `${restaurants[0].address}, ${restaurants[0].city}, ${restaurants[0].state}`
      : cities.size === 1
        ? `Near each other in ${restaurants[0].city}, ${restaurants[0].state}`
        : 'Grouped on the map — tap one for details';
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [restaurants]);
  return (
    <div
      ref={ref}
      className="quickview stack-picker"
      role="dialog"
      aria-labelledby="sp-title"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <button type="button" className="qv-close" onClick={onClose} aria-label="Close restaurant list">
        <span aria-hidden="true">×</span>
      </button>
      <div className="sp-head">
        <div className="sp-title" id="sp-title">
          {restaurants.length} restaurants {addresses.size === 1 ? 'here' : 'in this group'}
        </div>
        <div className="sp-addr">{subtitle}</div>
      </div>
      <div className="sp-list">
        {restaurants.map((r) => (
          <button type="button" key={r.id} className="sp-row" onClick={() => onPick(r)}>
            <span className="sp-text">
              <span className="sp-name">{r.name}</span>
              <AgeChip date={r.latest_inspection_date} />
            </span>
            <ResultPill className="sp-score" score={r.latest_score} compliance={r.latest_compliance} />
          </button>
        ))}
      </div>
    </div>
  );
}
