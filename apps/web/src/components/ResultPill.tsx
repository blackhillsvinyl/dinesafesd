import { COMPLIANCE_LABEL, publishedResult, resultTheme } from '../lib/compliance';
import type { Compliance } from '../types';

interface Props {
  score: number | null;
  compliance?: Compliance | null;
  /** The pill style to use: score-pill, sp-score or score-pill-sm. */
  className: string;
}

/**
 * The published result of an inspection, in one pill: the score out of 100,
 * the agency's In/Out compliance result, or a dash when neither is published.
 */
export default function ResultPill({ score, compliance, className }: Props) {
  const res = publishedResult({ score, compliance });
  const theme = resultTheme(res);
  return (
    <span
      className={`${className}${res.kind === 'compliance' ? ' is-compliance' : ''}`}
      style={{ background: theme.markerColor, color: theme.onMarker }}
    >
      {res.kind === 'score' ? (
        <>
          {res.score}
          <span className="sr-only"> out of 100</span>
        </>
      ) : res.kind === 'compliance' ? (
        COMPLIANCE_LABEL[res.compliance]
      ) : (
        <>
          <span aria-hidden="true">—</span>
          <span className="sr-only">No score published</span>
        </>
      )}
    </span>
  );
}
