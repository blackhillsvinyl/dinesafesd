import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import { useScopedIndex } from '../lib/useScopedIndex';
import { scopeCopy, scopeFeatures } from '../lib/scope';
import type { Scope } from '../lib/scope';
import { buildCityOptions, inCity } from '../lib/search';
import { SCORE_BANDS, getScoreTheme } from '../scoring';
import { useSavedVersion } from '../lib/saved';
import { NO_SCORE_NOTE, matchesScoreBand } from '../lib/filters';
import ResultCard from '../components/ResultCard';
import LoadError, { SourceNotices } from '../components/LoadError';
import { sourceNotices } from '../lib/sourceHealth';
import type { Restaurant } from '../types';

const FEED_SIZE = 150;

// Score filter options: the same bands as the map legend, plus "no score"
const TIERS = [
  ...SCORE_BANDS.map((b, i) => ({ key: `t${i + 1}`, label: b.range, theme: b.theme })),
  { key: 'none', label: 'No score published', theme: getScoreTheme(null) },
];

/** Stream of the most recent inspection reports, newest day first, optionally for one city. */
export default function LatestPage({ scope = 'sd' }: { scope?: Scope }) {
  const features = scopeFeatures(scope);
  const { region } = scopeCopy(scope);
  const { data: index, isFetching, isError, refetch } = useScopedIndex(scope);
  const [params, setParams] = useSearchParams();
  const city = (params.get('city') ?? '').toLowerCase();
  const tier = TIERS.find((t) => t.key === params.get('score')) ?? null;
  const setParam = (key: 'city' | 'score', value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true }
    );

  useSavedVersion();

  // Long feed on a phone needs a way back up
  const [showTop, setShowTop] = useState(false);
  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 600);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const cities = useMemo(() => buildCityOptions(index?.restaurants ?? [], 1), [index]);
  const cityName = cities.find((c) => c.key === city)?.label ?? null;

  const { days, total } = useMemo(() => {
    if (!index) return { days: [], total: 0 };
    const dated = index.restaurants.filter(
      (r) =>
        r.latest_inspection_date &&
        (!city || inCity(r, city)) &&
        matchesScoreBand(r.latest_score, tier)
    );
    dated.sort((a, b) =>
      (b.latest_inspection_date ?? '').localeCompare(a.latest_inspection_date ?? '')
    );
    const grouped: Array<{ date: string; items: Restaurant[] }> = [];
    for (const r of dated.slice(0, FEED_SIZE)) {
      const d = r.latest_inspection_date!;
      const g = grouped[grouped.length - 1];
      if (g && g.date === d) g.items.push(r);
      else grouped.push({ date: d, items: [r] });
    }
    return { days: grouped, total: dated.length };
  }, [index, city, tier]);

  const shown = Math.min(total, FEED_SIZE);
  const where =
    (tier ? (tier.key === 'none' ? ' with no score published' : ` scoring ${tier.label}`) : '') +
    (cityName ? ` in ${cityName}` : ` across ${region}`);

  return (
    <div className="page">
      <h1>Latest reports</h1>
      <p className="page-lede">
        The most recent health-inspection results, grouped by the date of the inspection, newest
        first.
        {index && (
          <> DineSafeSD last refreshed its data on {format(new Date(index.updated_at), 'MMMM d, yyyy')}.</>
        )}
      </p>

      {index && <SourceNotices notices={sourceNotices(index)} />}
      {isError && !index && (
        <LoadError what="the latest inspection reports" onRetry={() => refetch()} busy={isFetching} />
      )}

      <div className="field-row">
        <label className="field">
          <span className="field-label">City</span>
          <select
            className="filter-select"
            value={cityName ? city : ''}
            onChange={(e) => setParam('city', e.target.value)}
          >
            <option value="">All cities</option>
            {cities.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label} ({c.count})
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Latest score</span>
          <select className="filter-select" value={tier?.key ?? ''} onChange={(e) => setParam('score', e.target.value)}>
            <option value="">Any score</option>
            {TIERS.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        {(cityName || tier) && (
          <button
            type="button"
            className="filter-chip"
            onClick={() => setParams(new URLSearchParams(), { replace: true })}
          >
            Clear filters
          </button>
        )}
      </div>
      {tier && tier.key !== 'none' && features.showsWyoming && <p className="legend-note">{NO_SCORE_NOTE}</p>}

      <p className="result-count" role="status">
        {isFetching && !index
          ? 'Loading…'
          : index
            ? total > shown
              ? `Showing the ${shown} most recent of ${total.toLocaleString()} restaurants${where}.`
              : `${shown} restaurant${shown === 1 ? '' : 's'}${where}.`
            : ''}
      </p>

      {index && city && !cityName && (
        <div className="empty-state">
          <p>We don’t have a city called “{params.get('city')}”.</p>
          <button
            type="button"
            className="filter-chip"
            onClick={() => setParams(new URLSearchParams(), { replace: true })}
          >
            Show all cities
          </button>
        </div>
      )}

      {index && total === 0 && (cityName || tier) && !(city && !cityName) && (
        <div className="empty-state">
          <p className="empty-title">No restaurants{where}.</p>
          <div className="empty-actions">
            {tier && cityName && (
              <button type="button" className="filter-chip" onClick={() => setParam('score', '')}>
                Any score in {cityName}
              </button>
            )}
            <button
              type="button"
              className="filter-chip"
              onClick={() => setParams(new URLSearchParams(), { replace: true })}
            >
              Clear filters
            </button>
          </div>
        </div>
      )}

      {days.map((day) => (
        <section key={day.date}>
          <h2 className="feed-day">Inspected {format(parseISO(day.date), 'EEEE, MMMM d, yyyy')}</h2>
          <div className="result-list">
            {day.items.map((r) => (
              <ResultCard key={r.id} restaurant={r} chips placement={features.listsUnlocated} />
            ))}
          </div>
        </section>
      ))}
      {showTop && (
        <button
          type="button"
          className="back-to-top"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        >
          <span aria-hidden="true">↑ </span>Back to top
        </button>
      )}
    </div>
  );
}
