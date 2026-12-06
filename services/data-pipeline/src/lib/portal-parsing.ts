// Pure parsing for the safefoodinspection.com portal. The browser page hands
// back raw text; everything here runs in Node so it can be unit-tested.

import { parseViolationCount } from './parsing.js';

export type Compliance = 'in' | 'out';

/**
 * Split the portal's address line ("501 N  SPLIT ROCK  BLVD  Brandon, SD 57005")
 * into street, city and ZIP. Known multi-word cities are matched first; the
 * fallback is the last double space, then the last single space.
 */
export function splitPortalAddress(
  addressText: string,
  state: string,
  multiWordCities: string[]
): { address: string; city: string; zip: string | null } {
  const text = addressText.trim();
  let address = text;
  let city = '';
  const zipMatch = text.match(new RegExp(`,\\s*${state}\\s+(\\d{5})(?:-\\d{4})?\\b`));
  const zip = zipMatch ? zipMatch[1] : null;
  const stateMatch = text.match(new RegExp(`^(.+?),\\s*${state}\\s*\\d*`));
  if (stateMatch) {
    const before = stateMatch[1].trim();
    let matched = false;
    for (const mc of multiWordCities) {
      const idx = before.toLowerCase().lastIndexOf(mc.toLowerCase());
      if (idx > 0) {
        address = before.substring(0, idx).trim().replace(/\s{2,}/g, ' ');
        city = before.substring(idx).trim();
        matched = true;
        break;
      }
    }
    if (!matched) {
      const lastDoubleSpace = before.lastIndexOf('  ');
      if (lastDoubleSpace > 0) {
        address = before.substring(0, lastDoubleSpace).trim().replace(/\s{2,}/g, ' ');
        city = before.substring(lastDoubleSpace).trim();
      } else {
        const lastSpace = before.lastIndexOf(' ');
        if (lastSpace > 0) {
          address = before.substring(0, lastSpace).trim();
          city = before.substring(lastSpace).trim();
        } else {
          address = before;
        }
      }
    }
  }
  return { address, city, zip };
}

/** The fourth results column: a numeric score (SD) or In/Out (Wyoming). */
export function parseResultCell(
  text: string | null | undefined,
  column: 'score' | 'compliance'
): { score: number | null; compliance: Compliance | null } {
  const t = (text ?? '').trim();
  if (column === 'compliance') {
    const l = t.toLowerCase();
    return { score: null, compliance: l === 'in' ? 'in' : l === 'out' ? 'out' : null };
  }
  const n = t ? parseInt(t, 10) : NaN;
  return { score: Number.isNaN(n) ? null : n, compliance: null };
}

/**
 * Violation count from the violations link on a results row. A printed
 * number is the count. The portal prints the link with no text when an
 * inspection has no violations (there is no "Violation(s) 0"), so zero is
 * read only when the link exists, is empty, AND the row's own result says
 * the inspection was clean: a score of 100 (the score is 100 less the points
 * deducted) or an In-compliance mark. Anything else stays unknown.
 */
export function portalViolationCount(
  text: string,
  opts: { linkPresent: boolean; clean: boolean; emptyLinkMeansZero: boolean }
): number | null {
  const counted = parseViolationCount(text);
  if (counted !== null) return counted;
  const empty = text.trim() === '';
  return opts.emptyLinkMeansZero && opts.linkPresent && empty && opts.clean ? 0 : null;
}

/**
 * One row of the "Past Inspections" table, given its cell texts.
 * SD:      date | type | violations | report
 * Wyoming: date | type | compliance | violations | report
 *
 * On the compliance layout the violations link is printed empty for every
 * past row, with or without violations (checked 2026-12-05), so an empty
 * link there says nothing: the count is unknown unless a number is printed.
 */
export function parsePastRow(
  cells: string[],
  column: 'score' | 'compliance'
): { date: string; type: string; violationCount: number | null; compliance: Compliance | null } {
  const date = cells[0] ?? '';
  const type = cells[1] ?? '';
  if (column === 'compliance') {
    const { compliance } = parseResultCell(cells[2], 'compliance');
    return { date, type, violationCount: parseViolationCount(cells[3]), compliance };
  }
  return { date, type, violationCount: parseViolationCount(cells[2]), compliance: null };
}

/** Deterministic id: <sourceId>_<name-address-city slug>. */
export function portalExternalId(sourceId: string, name: string, address: string, city: string): string {
  const normalized = `${name}-${address}-${city}`
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-');
  return `${sourceId}_${normalized}`;
}

/** Calendar-year search windows, newest first; the current year ends today. */
export function yearWindows(firstYear: number, today: Date): Array<{ start: Date; end: Date }> {
  const out: Array<{ start: Date; end: Date }> = [];
  for (let y = today.getFullYear(); y >= firstYear; y--) {
    const end = y === today.getFullYear() ? new Date(y, today.getMonth(), today.getDate()) : new Date(y, 11, 31);
    out.push({ start: new Date(y, 0, 1), end });
  }
  return out;
}

/** Pull `--state=wy` / `--state wy` out of a job's arguments (default sd). */
export function takeState(argv: string[]): { state: 'sd' | 'wy'; rest: string[] } {
  let value = 'sd';
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--state=')) value = a.slice('--state='.length);
    else if (a === '--state') value = argv[++i] ?? '';
    else rest.push(a);
  }
  value = value.toLowerCase();
  if (value !== 'sd' && value !== 'wy') throw new Error(`Unknown state "${value}" (expected sd or wy)`);
  return { state: value, rest };
}

/**
 * The total the portal states above its results ("9 record(s) found.").
 * null when the text carries no total.
 */
export function parseRecordTotal(panelText: unknown): number | null {
  if (typeof panelText !== 'string') return null;
  const m = panelText.match(/(\d[\d,]*)\s+record\(s\)\s+found/i);
  return m ? parseInt(m[1].replace(/,/g, ''), 10) : null;
}

/**
 * Did we read as many establishments as the portal said it found? A results
 * page read before it finished loading yields fewer rows than the stated
 * total; that is an unread page, not a short list. No stated total = no check.
 */
export function resultsShortfall(stated: number | null, read: number): string | null {
  if (stated === null || stated === read) return null;
  return `the portal reported ${stated} record(s) but ${read} were read`;
}
