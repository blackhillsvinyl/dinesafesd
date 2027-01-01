import { Link } from 'react-router-dom';
import { SCORE_BANDS, NO_SCORE_THEME, COMPLIANCE_THEMES } from '../scoring';
import { COMPLIANCE_LABEL } from '../lib/compliance';
import { OVERDUE_OUTLINE } from '../lib/mapFeatures';
import { CATEGORY_VISUALS } from '../violationCategories';
import { favoriteCount } from '../lib/saved';
import { criticalFilterNote } from '../lib/inspection';
import { sourceNotices } from '../lib/sourceHealth';
import { NO_FILTERS, NO_SCORE_NOTE, type MapFilters } from '../lib/filters';
import type { scopeFeatures } from '../lib/scope';
import type { RestaurantIndex } from '../types';

interface Props {
  panel: 'filters' | 'legend';
  features: ReturnType<typeof scopeFeatures>;
  filters: MapFilters;
  setFilters: React.Dispatch<React.SetStateAction<MapFilters>>;
  filtering: boolean;
  refreshed: string | null;
  index?: RestaurantIndex;
  onClose: () => void;
}

export default function MapPanels({ panel, features, filters, setFilters, filtering, refreshed, index, onClose }: Props) {
  const toggleCat = (key: string) =>
    setFilters((f) => ({
      ...f,
      excluded: f.excluded.includes(key)
        ? f.excluded.filter((k) => k !== key)
        : [...f.excluded, key],
    }));

  return (
    <>
      {panel === 'filters' && (
        <div className="map-panel" id="map-panel-filters" role="group" aria-label="Map filters">
          <div role="group" aria-labelledby="mf-score">
            <div className="mf-label" id="mf-score">Minimum score</div>
            <div className="mf-chips">
              {(['all', '90', '95'] as const).map((k) => (
                <button
                  type="button"
                  key={k}
                  className={`filter-chip${filters.minScore === k ? ' active' : ''}`}
                  aria-pressed={filters.minScore === k}
                  onClick={() => setFilters((f) => ({ ...f, minScore: k }))}
                >
                  {k === 'all' ? 'Any' : `${k}+`}
                </button>
              ))}
            </div>
            {filters.minScore !== 'all' && features.showsWyoming && <p className="legend-note">{NO_SCORE_NOTE}</p>}
          </div>
          <div role="group" aria-labelledby="mf-saved">
            <div className="mf-label" id="mf-saved">Saved on this device</div>
            <div className="mf-chips">
              <button
                type="button"
                className={`filter-chip${filters.favoritesOnly ? ' active' : ''}`}
                aria-pressed={filters.favoritesOnly}
                onClick={() => setFilters((f) => ({ ...f, favoritesOnly: !f.favoritesOnly }))}
              >
                <span aria-hidden="true">♥</span>Favorites only
                {favoriteCount() > 0 ? ` (${favoriteCount()})` : ''}
              </button>
            </div>
          </div>
          <div role="group" aria-labelledby="mf-crit">
            <div className="mf-label" id="mf-crit">Latest inspection</div>
            <div className="mf-chips">
              <button
                type="button"
                className={`filter-chip${filters.noCritical ? ' active' : ''}`}
                aria-pressed={filters.noCritical}
                onClick={() => setFilters((f) => ({ ...f, noCritical: !f.noCritical }))}
              >
                <span aria-hidden="true">⚠</span>Hide places with critical violations
              </button>
              {features.showsWyoming && (
                <button
                  type="button"
                  className={`filter-chip${filters.hideOutOfCompliance ? ' active' : ''}`}
                  aria-pressed={filters.hideOutOfCompliance}
                  onClick={() =>
                    setFilters((f) => ({ ...f, hideOutOfCompliance: !f.hideOutOfCompliance }))
                  }
                >
                  Hide out of compliance
                </button>
              )}
            </div>
            <p className="legend-note">{criticalFilterNote(features.showsWyoming)}</p>
          </div>
          <div role="group" aria-labelledby="mf-cats">
            <div className="mf-label" id="mf-cats">Hide places with violations for…</div>
            <div className="mf-chips">
              {Object.entries(CATEGORY_VISUALS)
                .filter(([k]) => k !== 'other')
                .map(([key, cat]) => (
                  <button
                    type="button"
                    key={key}
                    className={`filter-chip${filters.excluded.includes(key) ? ' active' : ''}`}
                    aria-pressed={filters.excluded.includes(key)}
                    onClick={() => toggleCat(key)}
                  >
                    <span aria-hidden="true">{cat.icon}</span>
                    {cat.label}
                  </button>
                ))}
            </div>
          </div>
          <div className="panel-foot">
            {filtering && (
              <button type="button" className="filter-chip" onClick={() => setFilters(NO_FILTERS)}>
                Reset filters
              </button>
            )}
            <button type="button" className="filter-chip" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      )}

      {panel === 'legend' && (
        <div className="map-panel map-legend" id="map-panel-legend" role="group" aria-label="Map legend">
          <div className="mf-label">Latest inspection score, out of 100</div>
          <ul className="legend-list">
            {SCORE_BANDS.map((b) => (
              <li key={b.range}>
                <span className="legend-dot" style={{ background: b.theme.markerColor }} />
                {b.range}
              </li>
            ))}
            <li>
              <span className="legend-dot" style={{ background: NO_SCORE_THEME.markerColor }} />
              No score published
            </li>
          </ul>
          <div className="mf-label">Time since last inspection</div>
          <ul className="legend-list">
            <li>
              <span className="legend-dot overdue" style={{ borderColor: OVERDUE_OUTLINE }} />
              Dark outline: 12+ months
            </li>
          </ul>
          {features.showsWyoming && (
            <>
              <div className="mf-label">Wyoming: published result</div>
              <ul className="legend-list">
                <li>
                  <span className="legend-dot" style={{ background: COMPLIANCE_THEMES.in.markerColor }} />
                  {COMPLIANCE_LABEL.in}
                </li>
                <li>
                  <span className="legend-dot" style={{ background: COMPLIANCE_THEMES.out.markerColor }} />
                  {COMPLIANCE_LABEL.out}
                </li>
              </ul>
              <p className="legend-note">
                Wyoming agencies publish no score. The state shows whether a place was in or out of
                compliance at its latest inspection; places with no published result use the gray dot.
              </p>
            </>
          )}
          {features.listsUnlocated && (
            <p className="legend-note">
              Places whose exact location is not verified yet are not on the map. Find them in
              the List or with Search.
            </p>
          )}
          <p className="legend-note">
            <b>Dots</b> are single restaurants. <b>Rings</b> group nearby restaurants: the
            number is how many, and the ring colors show their mix of results. Select a ring
            to zoom in, or a dot for details.
          </p>
          <p className="legend-note">
            Colors only echo the score. A high score can still come with violations, so
            open a restaurant to read its report. <Link to="/about">More about the data</Link>
          </p>
          {refreshed && (
            <p className="legend-note">
              Data refreshed {refreshed}. Each restaurant shows its own inspection date.
            </p>
          )}
          {index &&
            sourceNotices(index).map((n) => (
              <p key={n} className="legend-note source-warn">
                {n}
              </p>
            ))}
          <div className="panel-foot">
            <button type="button" className="filter-chip" onClick={onClose}>
              Close legend
            </button>
          </div>
        </div>
      )}
    </>
  );
}
