// Pure parsing for the "My Health Department" inspection site used by
// Wyoming's local health departments (Cheyenne-Laramie County,
// Casper-Natrona County, Teton County). No network, no store.

export interface MhdRow {
  inspectionID: string;
  permitID: string;
  establishmentName: string;
  address: string;
  city: string;
  zip: string | null;
  /** YYYY-MM-DD */
  date: string;
  purpose: string;
  permitType: string;
  programName: string;
  comments: string;
}

/**
 * The list endpoint's answer. Anything that is not a JSON array of
 * inspections (an error object, a block or captcha page) is a failure to
 * read, never an empty list.
 */
export function parseMhdList(body: string): { rows: MhdRow[] } | { problem: string } {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return { problem: /captcha|recaptcha/i.test(body) ? 'the site answered with a captcha page' : 'the list response was not JSON' };
  }
  if (!Array.isArray(data)) {
    const msg = (data as { msg?: unknown } | null)?.msg;
    return { problem: 'the list request was refused' + (typeof msg === 'string' ? `: ${msg}` : '') };
  }
  const rows: MhdRow[] = [];
  for (const item of data as Array<Record<string, unknown>>) {
    const str = (k: string) => (typeof item[k] === 'string' ? (item[k] as string).trim() : '');
    const date = str('inspectionDate').slice(0, 10);
    if (!str('inspectionID') || !str('permitID') || !str('establishmentName') || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return { problem: 'a list row is missing its id, name or date' };
    }
    const zip = str('zip').match(/^\d{5}/)?.[0] ?? null;
    rows.push({
      inspectionID: str('inspectionID'),
      permitID: str('permitID'),
      establishmentName: str('establishmentName'),
      address: [str('addressLine1'), str('addressLine2')].filter(Boolean).join(' ').replace(/\s+/g, ' '),
      city: str('city'),
      zip,
      date,
      purpose: str('purpose'),
      permitType: str('permitType'),
      programName: str('programName'),
      comments: str('comments'),
    });
  }
  return { rows };
}

export interface MhdViolation {
  /** The checklist item number, e.g. "08". */
  code: string;
  description: string;
  corrected: boolean;
}

function text(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

/** Is this an inspection detail page (not an error, block or empty page)? */
export function isMhdDetailPage(html: string): boolean {
  return /class="observations-header"/.test(html);
}

/**
 * Violations on an inspection detail page.
 *
 * Two layouts exist. Cheyenne and Casper list every checklist item with an
 * IN / OUT / N/O / N/A mark, plus an "Observations & Corrective Actions"
 * paragraph of "NN: rule text" entries keyed by item number. Teton lists
 * only that paragraph. A violation is an item marked OUT, or (where there is
 * no marked checklist) each numbered observation. Entry 999 is the
 * inspector's general comment, not a violation.
 */
export function parseMhdDetail(html: string): { violations: MhdViolation[]; generalComment: string } {
  // Numbered observations
  const obsHtml = html.match(/Observations &amp; Corrective Actions<\/h3>\s*<p class="observations-text">([\s\S]*?)<\/p>/)?.[1] ?? '';
  const observations = new Map<string, string>();
  let generalComment = '';
  for (const chunk of text(obsHtml).split(/\n\s*\n/)) {
    const m = chunk.trim().match(/^(\d{1,3})\s*:\s*([\s\S]+)$/);
    if (!m) continue;
    const body = m[2].replace(/\s+/g, ' ').trim();
    if (m[1] === '999') generalComment = body.replace(/^999\s*/, '');
    else observations.set(m[1].padStart(2, '0'), (observations.has(m[1].padStart(2, '0')) ? observations.get(m[1].padStart(2, '0')) + ' ' : '') + body);
  }

  // Marked checklist items
  const itemRe = /<div class="inspection-line-item-detail w-row">\s*<div class="w-col w-col-1"><span class="[a-z-]+ w-button"[^>]*>([^<]*)<\/span><\/div>\s*<div class="w-col w-col-9">\s*<div class="text-block-11">([^<]*)<\/div>/g;
  const marked: Array<{ mark: string; code: string; title: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(html)) !== null) {
    const mark = m[1].trim().toUpperCase();
    const item = text(m[2]).replace(/\s+/g, ' ').trim().match(/^(\d{1,3})\s+(.+)$/);
    // Item 999 is the general-comments line, not a checklist item
    if (mark && item && item[1] !== '999') marked.push({ mark, code: item[1].padStart(2, '0'), title: item[2].trim() });
  }

  const corrected = (s: string) => /corrected (on ?site|during)|\bCOS\b|during (the )?inspection/i.test(s);
  const violations: MhdViolation[] = [];
  if (marked.length > 0) {
    for (const item of marked) {
      if (item.mark !== 'OUT') continue;
      const obs = observations.get(item.code) ?? '';
      violations.push({ code: item.code, description: obs ? `${item.title} — ${obs}` : item.title, corrected: corrected(obs) });
    }
  } else {
    for (const [code, obs] of observations) violations.push({ code, description: obs, corrected: corrected(obs) });
  }
  return { violations, generalComment };
}

/** Split [start, end] (inclusive, YYYY-MM-DD) into two halves; null for a single day. */
export function splitWindow(start: string, end: string): [[string, string], [string, string]] | null {
  if (start >= end) return null;
  const a = Date.parse(start + 'T00:00:00Z');
  const b = Date.parse(end + 'T00:00:00Z');
  const mid = new Date(a + Math.floor((b - a) / 86_400_000 / 2) * 86_400_000);
  const next = new Date(mid.getTime() + 86_400_000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return [
    [start, iso(mid)],
    [iso(next), end],
  ];
}
