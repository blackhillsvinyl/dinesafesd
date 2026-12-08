import { store } from '../lib/store.js';
import { townAnchor } from '../lib/town-anchors.js';
import { isMhdDetailPage, parseMhdDetail, parseMhdList, splitWindow, type MhdRow } from '../lib/mhd-parsing.js';

/**
 * Wyoming local health departments that publish on the "My Health
 * Department" inspection site. Each has its own path there; the list
 * endpoint and page layout are shared.
 */
export interface LocalDepartment {
  sourceId: string;
  slug: string;
  agency: string;
}

/**
 * On 2026-12-07 a history load at one request every 2 s was refused (403 from
 * the site's load balancer) for about an hour, then allowed again: a rate
 * limit. We stay well under it (PAUSE_MS) and treat any refusal as a hard
 * stop for the day (RefusedError). Never route around a refusal (other
 * networks, proxies, CI runners, changed client identity).
 */
export const LOCAL_DEPARTMENTS_ENABLED = true;

/** The site refused us. Stop all requests to it for this run. */
export class RefusedError extends Error {}

export const LOCAL_DEPARTMENTS: LocalDepartment[] = [
  { sourceId: 'wy_laramie_county', slug: 'cheyenne-laramie', agency: 'Cheyenne-Laramie County Health Department' },
  { sourceId: 'wy_natrona_county', slug: 'casper-natrona', agency: 'Casper-Natrona County Health Department' },
  { sourceId: 'wy_teton_county', slug: 'tetonwy', agency: 'Teton County Health Department' },
];

const BASE = 'https://inspections.myhealthdepartment.com';
const PAGE_SIZE = 25;
// The list stops answering ("bad request") at start >= 400
const MAX_START = 375;
// One request every ten seconds (the site rate-limited us at one per 2 s)
const PAUSE_MS = 10_000;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => iso(new Date(Date.parse(day + 'T00:00:00Z') + n * 86_400_000));

export interface LocalRunOptions {
  /** Read all published history instead of the last 7 days. */
  full: boolean;
  /** Test seam: replaces fetch + pause. */
  http?: { post(body: string): Promise<string>; get(url: string): Promise<string>; pause(): Promise<void> };
  today?: Date;
}

export class MyHealthDepartmentSource {
  private stats = { restaurants: 0, inspections: 0, violations: 0, skippedOtherPrograms: 0 };
  // Inspections whose detail page could not be read: the run carries on and
  // saves the rest, but is partial, not a success.
  private failedRecords: string[] = [];
  private http: NonNullable<LocalRunOptions['http']>;

  constructor(private dept: LocalDepartment, private options: LocalRunOptions) {
    this.http = options.http ?? {
      post: async (body) => {
        const resp = await fetch(BASE + '/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
          body,
          signal: AbortSignal.timeout(60_000),
        });
        if (resp.status === 403 || resp.status === 429) throw new RefusedError(`the site refused the list request (HTTP ${resp.status})`);
        if (!resp.ok) throw new Error('list request returned HTTP ' + resp.status);
        return resp.text();
      },
      get: async (url) => {
        const resp = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(60_000) });
        if (resp.status === 403 || resp.status === 429) throw new RefusedError(`the site refused a page request (HTTP ${resp.status})`);
        if (!resp.ok) throw new Error('page returned HTTP ' + resp.status);
        return resp.text();
      },
      pause: () => new Promise((r) => setTimeout(r, PAUSE_MS)),
    };
  }

  getStats() {
    return { ...this.stats };
  }

  /**
   * Read the department. Throws when the list itself cannot be read (a
   * refused request or a captcha page is a failure, never "no inspections");
   * returns the inspections whose details could not be read.
   */
  async sync(): Promise<{ failedRecords: string[] }> {
    const today = iso(this.options.today ?? new Date());
    if (!this.options.full) {
      await this.readWindow(addDays(today, -7), today);
    } else {
      // Walk back a week at a time until the published history runs out
      // (the site keeps roughly two years): stop after eight empty weeks.
      let end = today;
      let emptyWeeks = 0;
      while (emptyWeeks < 8) {
        const start = addDays(end, -6);
        const rows = await this.readWindow(start, end);
        emptyWeeks = rows === 0 ? emptyWeeks + 1 : 0;
        end = addDays(start, -1);
        if (rows > 0) {
          const { restaurantsWritten } = store.save();
          console.log(`  ${this.dept.slug}: saved ${restaurantsWritten} file(s) back to ${start}`);
        }
      }
    }
    if (this.failedRecords.length) {
      console.error(`RECORDS NOT FULLY READ (${this.failedRecords.length}): ${this.failedRecords.slice(0, 20).join('; ')}`);
    }
    return { failedRecords: [...this.failedRecords] };
  }

  /** Read every inspection dated in [start, end]; returns how many rows the site listed. */
  private async readWindow(start: string, end: string): Promise<number> {
    const rows: MhdRow[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const body = await this.http.post(
        JSON.stringify({
          task: 'searchInspections',
          data: {
            path: this.dept.slug,
            programName: '',
            filters: { date: `${start} to ${end}`, purpose: '' },
            start: offset,
            count: PAGE_SIZE,
            searchStr: '',
            lat: 0,
            lng: 0,
            sort: {},
          },
        })
      );
      await this.http.pause();
      const parsed = parseMhdList(body);
      if ('problem' in parsed) throw new Error(`${this.dept.agency}: ${parsed.problem} (${start} to ${end}, start ${offset})`);
      rows.push(...parsed.rows);
      if (parsed.rows.length < PAGE_SIZE) break;
      if (offset >= MAX_START) {
        // More rows than the list will page through: read the window in two
        // halves instead, so nothing is cut off.
        const halves = splitWindow(start, end);
        if (!halves) throw new Error(`${this.dept.agency}: more than ${MAX_START + PAGE_SIZE} inspections on ${start}; cannot page`);
        return (await this.readWindow(...halves[1])) + (await this.readWindow(...halves[0]));
      }
    }
    for (const row of rows) await this.processRow(row);
    return rows.length;
  }

  private async processRow(row: MhdRow): Promise<void> {
    // The feed also carries pools, childcare and body art
    // The departments' own test entries ("Testing", "test") are not establishments
    if (/^\s*test(ing)?\s*$/i.test(row.establishmentName)) return;
    if (row.programName !== 'Food') {
      this.stats.skippedOtherPrograms++;
      return;
    }
    const id = `${this.dept.sourceId}_${row.permitID.toLowerCase()}`;
    const existing = store.getRestaurant(id);
    const verified = existing && (existing.geo_precision === 'rooftop' || existing.geo_precision === 'address');
    const rawAddress = `${row.address}, ${row.city}`;

    // A verified pin for the same published address is kept. Otherwise the
    // record sits at its town (no pin) until the geo jobs verify it.
    let lat = existing?.latitude ?? 43.0;
    let lng = existing?.longitude ?? -107.55;
    let precision = existing?.geo_precision ?? null;
    let city = row.city;
    if (!(verified && existing.source_address === rawAddress)) {
      const anchor = townAnchor('WY', row.city);
      if (anchor) {
        lat = anchor.lat;
        lng = anchor.lng;
        precision = 'city';
        city = anchor.name;
      } else if (!existing) {
        precision = null;
      }
    } else {
      city = existing.city;
    }

    store.upsertRestaurant({
      external_id: id,
      name: row.establishmentName,
      address: row.address,
      city,
      state: 'WY',
      zip_code: row.zip ?? existing?.zip_code ?? null,
      phone: existing?.phone ?? null,
      latitude: lat,
      longitude: lng,
      source: this.dept.sourceId,
      geo_precision: precision,
      source_address: rawAddress,
    });
    this.stats.restaurants++;

    const known = existing?.inspections.find((i) => i.date === row.date);
    const ref = store.upsertInspection(id, {
      date: row.date,
      score: null,
      grade: null,
      inspection_type: row.purpose || null,
      comments: row.comments,
    });
    this.stats.inspections++;

    // Details already read on an earlier run are not fetched again
    if (known && known.violation_count !== null) return;

    try {
      const html = await this.http.get(`${BASE}/${this.dept.slug}/inspection/?inspectionID=${row.inspectionID}`);
      await this.http.pause();
      if (!isMhdDetailPage(html)) throw new Error('the inspection page had no observations section');
      const { violations } = parseMhdDetail(html);
      store.upsertInspection(id, { date: row.date, score: null, violationCount: violations.length });
      for (const v of violations) {
        store.upsertViolation(ref, { code: v.code, description: v.description, severity: 'unclassified', corrected: v.corrected });
      }
      this.stats.violations += violations.length;
    } catch (error) {
      // A refusal ends the run: no further requests to the site today
      if (error instanceof RefusedError) throw error;
      // Unread details are not zero violations: the count stays unknown
      console.error(`  Could not read details for ${row.establishmentName} (${row.date}):`, String(error).slice(0, 160));
      this.failedRecords.push(`${row.establishmentName} ${row.date} (details)`);
    }
  }
}
