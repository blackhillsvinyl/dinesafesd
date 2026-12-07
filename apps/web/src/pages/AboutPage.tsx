import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { fetchIndex } from '../lib/api';
import { SourceNotices } from '../components/LoadError';
import { sourceNotices } from '../lib/sourceHealth';
import { COMPLIANCE_THEMES, SCORE_BANDS } from '../scoring';
import { BASIS_EXPLANATION, SCORE_VS_CRITICAL, SWEEPS_ZERO_NOTE } from '../lib/inspection';
import { SD_DOH_SEARCH, SWEEPS_HOME, WY_WDA_SEARCH } from '../lib/sources';
import { COMPLIANCE_LABEL, COMPLIANCE_NOTE } from '../lib/compliance';
import { SAVE_HELP } from '../components/SaveButtons';
import { HOME_INTRO } from '../lib/meta';
import { WYOMING_ON_MAIN_SITE, scopeIndex } from '../lib/scope';

// The About page belongs to the main site: it describes Wyoming only once
// Wyoming is switched on there.
const WY = WYOMING_ON_MAIN_SITE;

function useDataFreshness() {
  return useQuery({
    queryKey: ['restaurant-index'],
    queryFn: fetchIndex,
    staleTime: 1000 * 60 * 60,
    select: (index) => ({ updated: new Date(index.updated_at), notices: sourceNotices(scopeIndex(index, 'sd')) }),
  });
}

export default function AboutPage() {
  const { data: freshness } = useDataFreshness();
  const lastUpdated = freshness?.updated;

  return (
    <div className="page">
      <h1>About DineSafeSD</h1>
      <p>{HOME_INTRO}</p>

      <h2>Data source</h2>
      <p>
        {WY ? (
          <>
            Inspection data is public record. South Dakota records come from the South Dakota
            Department of Health (covering all 66 counties) and the City of Sioux Falls Health
            Department&apos;s SWEEPS program. Wyoming records come from the
            Wyoming Department of Agriculture, Consumer Health Services, which inspects wherever
            there is no local health department.
          </>
        ) : (
          <>
            Inspection data is public record, sourced from the South Dakota Department of Health
            (covering all 66 counties) and the City of Sioux Falls Health Department&apos;s SWEEPS
            program.
          </>
        )}{' '}
        We check the official sources daily.
        {lastUpdated && <> Our copy was last refreshed on {format(lastUpdated, 'MMMM d, yyyy')}.</>}{' '}
        That refresh date is not an inspection date: every restaurant shows the date of its own
        latest inspection.
      </p>
      <SourceNotices notices={freshness?.notices ?? []} />
      <p>
        You can always consult the unadulterated official records directly:{' '}
        <a href={SD_DOH_SEARCH} target="_blank" rel="noopener noreferrer">
          SD DOH public inspection search
        </a>{' '}
        {WY ? '(South Dakota statewide), the' : '(statewide) and the'}{' '}
        <a href={SWEEPS_HOME} target="_blank" rel="noopener noreferrer">
          Sioux Falls SWEEPS database
        </a>{' '}
        (City of Sioux Falls)
        {WY && (
          <>
            , and the{' '}
            <a href={WY_WDA_SEARCH} target="_blank" rel="noopener noreferrer">
              Wyoming Consumer Health Services inspection search
            </a>{' '}
            (Wyoming state-inspected counties)
          </>
        )}
        . Every full report page here links to the matching source.
      </p>

      <h2>Coverage and limitations</h2>
      <ul>
        {WY ? (
          <li>
            <b>Tribal and federal lands:</b> restaurants on reservations and in national parks are
            typically inspected by the Indian Health Service, tribal authorities or federal
            agencies, not the state programs, so they may not appear here.
          </li>
        ) : (
          <li>
            <b>Tribal lands:</b> restaurants on reservations are typically inspected by the Indian
            Health Service or tribal authorities, not the SD Department of Health, so they may not
            appear here.
          </li>
        )}
        <li>
          <b>Sioux Falls history:</b> the city&apos;s SWEEPS system publishes full violation
          details only for each restaurant&apos;s two most recent inspections; older inspections
          show scores without itemized violations.
        </li>
        <li>
          <b>{WY ? 'South Dakota history:' : 'Statewide history:'}</b> the state portal lists past
          inspection dates and violation counts; we fill in historical scores from the original
          inspection report PDFs where the state makes them available.
        </li>
        {WY && (
          <>
        <li>
          <b>Wyoming, Cheyenne, Casper and Jackson:</b> Laramie, Natrona and Teton counties run
          their own inspection programs and are not in the state&apos;s records. We plan to add
          them in a later update.
        </li>
        <li>
          <b>Wyoming, Sweetwater County:</b> Rock Springs and Green River are inspected locally
          and no results are published online, so they do not appear here.
        </li>
        <li>
          <b>Wyoming follow-up inspections:</b> the state publishes routine inspections only, so
          a follow-up visit that cleared a violation will not show.
        </li>
        <li>
          <b>Wyoming map pins:</b> we only pin a restaurant once its exact location is verified.
          Wyoming places are searchable now and will appear on the map as each location is
          confirmed.
        </li>
          </>
        )}
        <li>
          <b>Scope:</b> we include food-service inspections only — lodging, pool, and other
          license types are out of scope.
        </li>
      </ul>

      <h2>Score guide</h2>
      <p>
        Scores are shown exactly as reported by the health department, out of 100. We don&apos;t
        editorialize — map and score colors simply step from green (higher scores) through
        yellow and orange to red (lower scores):
      </p>
      <ul className="score-legend">
        {SCORE_BANDS.map(({ range, theme }) => (
          <li key={range}>
            <span className="legend-dot" style={{ background: theme.markerColor }} />
            <b>{range}</b>
          </li>
        ))}
      </ul>
      {WY && (
        <>
          <p>
            Wyoming agencies do not publish a score, and we do not compute one. {COMPLIANCE_NOTE}{' '}
            Those results have their own colors so they are never mistaken for a score:
          </p>
          <ul className="score-legend">
            <li>
              <span className="legend-dot" style={{ background: COMPLIANCE_THEMES.in.markerColor }} />
              <b>{COMPLIANCE_LABEL.in}</b>
            </li>
            <li>
              <span className="legend-dot" style={{ background: COMPLIANCE_THEMES.out.markerColor }} />
              <b>{COMPLIANCE_LABEL.out}</b>
            </li>
          </ul>
        </>
      )}

      <h2 id="severity">Critical violations and severity labels</h2>
      <p>{SCORE_VS_CRITICAL}</p>
      <p>
        We only show a severity that the official record states. Where it comes from depends
        on the record:
      </p>
      <ul>
        <li>
          <b>Sioux Falls reports:</b> {BASIS_EXPLANATION.sweeps}
        </li>
        <li>
          <b>{WY ? 'South Dakota scoresheets:' : 'State scoresheets:'}</b> {BASIS_EXPLANATION.scoresheet}
        </li>
        <li>
          <b>{WY ? 'South Dakota portal citations:' : 'State portal citations:'}</b> {BASIS_EXPLANATION.portal}
        </li>
        {WY && (
          <li>
            <b>Wyoming records:</b> {BASIS_EXPLANATION.wyoming}
          </li>
        )}
      </ul>
      <p>
        When an inspection has no itemized violations in the official data, we say so rather
        than describe it as clean. {SWEEPS_ZERO_NOTE}
      </p>

      <h2 id="saved">Save and Watch</h2>
      <p>{SAVE_HELP}</p>

      <h2>Apps</h2>
      <p>
        DineSafeSD is a free website — no account, no install. Native iPhone and Android apps
        are in the works; in the meantime the site works great on your phone (add it to your
        home screen).
      </p>

      <h2>Legal</h2>
      <p>
        <Link to="/privacy">Privacy Policy</Link> · <Link to="/terms">Terms of Use</Link> ·{' '}
        <Link to="/support">Support</Link>
      </p>

      <p className="small" style={{ marginTop: 24 }}>
        This app is for informational purposes only. Inspection results are a snapshot in time
        and violations may have been corrected on-site. Always use your own judgment when
        choosing where to eat.
      </p>
    </div>
  );
}
