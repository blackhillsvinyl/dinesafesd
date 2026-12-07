import puppeteer, { Browser, Page } from 'puppeteer';
import { store, type Severity, type GeoPrecision } from '../lib/store.js';
import { parseInspectionPDF } from './pdf-parser.js';
import { geocodeValidated } from '../processors/geocoder.js';
import { normalizeStreet } from '../lib/address.js';
import { standardizeAddress } from '../lib/usps.js';
import {
  parsePastRow,
  parseRecordTotal,
  parseResultCell,
  portalExternalId,
  portalViolationCount,
  resultsShortfall,
  splitPortalAddress,
  yearWindows,
  type Compliance,
} from '../lib/portal-parsing.js';
import { SD_PORTAL, type PortalConfig } from './portal-configs.js';
import { townAnchor } from '../lib/town-anchors.js';
import { classifyReportText, reportText } from './report-classifier.js';

export interface SourceConfig {
  mode: 'full' | 'incremental' | 'backfill-scores' | 'zip-harvest';
  /** backfill-scores mode: external_id -> inspection dates (YYYY-MM-DD) lacking scores */
  backfillTargets?: Map<string, Set<string>>;
  dateRange?: { start: Date; end: Date };
  counties?: string[];
  /** Narrow each search to establishments whose name contains this text (targeted retries). */
  establishmentName?: string;
}

interface EstablishmentResult {
  name: string;
  address: string;
  city: string;
  zip: string | null;
  phone: string | null;
  inspectionDate: string;
  inspectionType: string;
  score: number | null;
  /** The portal's In/Out result, where it publishes one instead of a score. */
  compliance: Compliance | null;
  /** null when the portal row carries no readable count (unknown, not zero). */
  violationCount: number | null;
  reportButtonId: string | null;
  violationsLinkId: string | null;
  pastInspectionsLinkId: string | null;
}

/** Outcome of asking the portal for one inspection's report PDF. */
type PdfFetch =
  | { kind: 'pdf'; buffer: Buffer }
  /** The portal answered normally and offered no report for this inspection. */
  | { kind: 'not-offered' }
  /** The report could not be retrieved (request, download, or markup problem). */
  | { kind: 'failed'; reason: string };

// Selectors for the SafeFoodInspection.com ASP.NET WebForms layout (shared by every state's portal)
const SELECTORS = {
  countyDropdown: '#MainContent_wucStateCountiesFS_ddlCounty',
  // (sic) — the portal's own spelling
  nameInput: '#MainContent_txtEstablistmentName',
  classificationDropdown: '#MainContent_ddlClassification',
  startDateInput: '#MainContent_dteInspectionBeginDate_txtDate',
  endDateInput: '#MainContent_dteInspectionEndDate_txtDate',
  searchButton: '#MainContent_btnSearch',
  resultsTable: '#MainContent_gvInspections',
  resultsPanel: '#MainContent_pnlResults',
};

// Throttle settings to avoid IP bans — conservative to stay under the radar
const THROTTLE = {
  betweenCounties: { min: 20_000, max: 45_000 },     // 20-45s between county searches
  betweenEstablishments: { min: 3_000, max: 8_000 },  // 3-8s between establishments
  betweenPages: { min: 10_000, max: 20_000 },         // 10-20s between result pages
  afterViolationModal: { min: 2_000, max: 5_000 },    // 2-5s after closing violation modal
};

function randomDelay(range: { min: number; max: number }): Promise<void> {
  const ms = range.min + Math.random() * (range.max - range.min);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class SafeFoodPortalSource {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private config: SourceConfig;
  private portal: PortalConfig;
  private stats = { restaurants: 0, inspections: 0, violations: 0, reportsNotOffered: 0, heldBack: 0 };
  // Records the run could not fully read (a whole establishment, or its
  // violations or history). The run carries on, but is not a success.
  private failedRecords: string[] = [];
  // While a county is read in year windows: establishments already read in a
  // newer window. Each is read once, from its most recent inspection (which
  // carries the count, the violations and the whole history list).
  private seenInWindows: Set<string> | null = null;

  private recordFailure(name: string, what: string, error: unknown): void {
    console.error(`  Could not read ${what} for ${name}:`, error);
    this.failedRecords.push(`${name} (${what})`);
  }

  constructor(config: SourceConfig, portal: PortalConfig = SD_PORTAL) {
    this.config = config;
    this.portal = portal;
  }

  getStats(): { restaurants: number; inspections: number; violations: number; reportsNotOffered: number; heldBack: number } {
    return { ...this.stats };
  }

  async initialize(): Promise<void> {
    console.log('Initializing browser...');
    this.browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    this.page = await this.browser.newPage();
    this.page.setDefaultTimeout(60000);

    // Look like a normal browser to avoid WAF/rate-limit blocks
    await this.page.setUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    );
    await this.page.setViewport({ width: 1280, height: 900 });

    await this.page.goto(this.portal.searchUrl, { waitUntil: 'networkidle0' });
    console.log('Browser initialized and page loaded');
  }

  /**
   * Sync every configured county. Progress is saved per county, and neither
   * a failed county nor a failed establishment stops the run — but both are
   * reported, so callers can record the run as partial instead of successful.
   */
  async syncAll(): Promise<{ failedCounties: string[]; failedRecords: string[] }> {
    const counties = this.config.counties ?? this.portal.counties;
    const failedCounties: string[] = [];
    let consecutiveTimeouts = 0;

    for (let i = 0; i < counties.length; i++) {
      const county = counties[i];
      let attempts = 0;
      let ok = false;
      while (!ok && attempts < 2) {
        attempts++;
        try {
          console.log(`\n[${i + 1}/${counties.length}] Syncing county: ${county}${attempts > 1 ? ' (retry)' : ''}`);
          await this.syncCounty(county);
          ok = true;
          consecutiveTimeouts = 0;
        } catch (error) {
          const msg = String(error);
          console.error(`Error syncing county ${county}:`, msg);

          // Recover from detached frame by opening a fresh page
          if (msg.includes('detached') || msg.includes('Detached') || msg.includes('Target closed')) {
            console.log('  Recovering: opening fresh page...');
            await this.recoverPage();
          }

          // Connection timeouts mean the portal is blocking/down — a previous
          // run burned through 40 counties this way. Cool down before retrying
          // once; escalate the pause when timeouts persist across counties.
          if (/TIMED_OUT|ECONN|net::ERR/.test(msg)) {
            consecutiveTimeouts++;
            const pauseMin = Math.min(5 * consecutiveTimeouts, 20);
            console.log(`  Portal unresponsive (${consecutiveTimeouts} in a row) — cooling down ${pauseMin} min...`);
            await new Promise((r) => setTimeout(r, pauseMin * 60_000));
          }
        }
      }
      if (!ok) failedCounties.push(county);

      // Persist after every county so a timeout/crash mid-run keeps all
      // completed counties (a full statewide pass runs for hours).
      const { restaurantsWritten } = store.save();
      console.log(`  Saved ${restaurantsWritten} restaurant files through ${county}`);

      // Throttle between counties
      if (i < counties.length - 1) {
        await randomDelay(THROTTLE.betweenCounties);
      }
    }

    if (failedCounties.length) {
      console.error(`\nCOUNTIES FAILED AFTER RETRY (${failedCounties.length}): ${failedCounties.join(' ')}`);
      console.error('Re-run with: npm run sync:counties -- ' + failedCounties.map((c) => `"${c}"`).join(' '));
    }

    console.log('\n=== SYNC SUMMARY ===');
    console.log(`Restaurants: ${this.stats.restaurants}`);
    console.log(`Inspections: ${this.stats.inspections}`);
    console.log(`Violations: ${this.stats.violations}`);
    if (this.stats.heldBack) console.log(`Held back (not yet confirmed as food): ${this.stats.heldBack}`);
    if (this.failedRecords.length) {
      console.error(`\nRECORDS NOT FULLY READ (${this.failedRecords.length}): ${this.failedRecords.slice(0, 20).join('; ')}`);
    }
    return { failedCounties, failedRecords: [...this.failedRecords] };
  }

  /**
   * Read one county. Most portals take a county-only search; where the
   * portal rejects that, full history is read in one-year windows. The date
   * filter lists every establishment inspected in the window, showing its
   * latest inspection in that window (with count and violations) and its
   * other inspections as history rows. An establishment appears in each
   * year it was inspected; it is read once, from the newest window it
   * appears in.
   */
  private async syncCounty(county: string): Promise<void> {
    if (!this.portal.requireDateRangeWithCounty || this.config.mode === 'incremental') {
      await this.syncByCounty(county);
      return;
    }
    const windows = yearWindows(this.portal.firstYear, new Date());
    this.seenInWindows = new Set();
    try {
      for (let i = 0; i < windows.length; i++) {
        console.log(`  Window ${this.formatDate(windows[i].start)} - ${this.formatDate(windows[i].end)}`);
        await this.syncByCounty(county, windows[i]);
        if (i < windows.length - 1) await randomDelay(THROTTLE.betweenPages);
      }
    } finally {
      this.seenInWindows = null;
    }
  }

  async syncByCounty(county: string, rangeOverride?: { start: Date; end: Date }): Promise<void> {
    if (!this.page) throw new Error('Source not initialized');

    // Always navigate fresh — ASP.NET postbacks can detach the frame
    await this.page.goto(this.portal.searchUrl, { waitUntil: 'networkidle0' });

    // The county dropdown uses numeric values; select by matching visible text
    const countyValue = await this.page.evaluate((selector: string, countyName: string) => {
      const sel = document.querySelector(selector) as HTMLSelectElement;
      if (!sel) return null;
      for (const opt of Array.from(sel.options)) {
        if (opt.text.trim() === countyName) return opt.value;
      }
      return null;
    }, SELECTORS.countyDropdown, county);

    if (!countyValue) {
      // A county we were asked to read and could not find is a failure, not a skip
      throw new Error(`County "${county}" not found in the portal's county list`);
    }

    await this.page.select(SELECTORS.countyDropdown, countyValue);

    if (this.config.establishmentName) {
      await this.page.type(SELECTORS.nameInput, this.config.establishmentName);
    }

    // Narrow to food where the portal has a classification filter
    if (this.portal.classification) {
      await this.page.select(SELECTORS.classificationDropdown, this.portal.classification);
    }

    // Date range: an explicit window, or the incremental sync's range
    const range = rangeOverride ?? (this.config.mode === 'incremental' ? this.config.dateRange : undefined);
    if (range) {
      // Clear existing values first
      await this.page.evaluate((startSel: string, endSel: string) => {
        const startEl = document.querySelector(startSel) as HTMLInputElement;
        const endEl = document.querySelector(endSel) as HTMLInputElement;
        if (startEl) startEl.value = '';
        if (endEl) endEl.value = '';
      }, SELECTORS.startDateInput, SELECTORS.endDateInput);
      await this.page.type(SELECTORS.startDateInput, this.formatDate(range.start));
      await this.page.type(SELECTORS.endDateInput, this.formatDate(range.end));
    }

    // Submit search — handle both full navigation and AJAX UpdatePanel postback.
    // Race: click may trigger navigation (some counties) or just an AJAX update.
    const navigationPromise = this.page.waitForNavigation({
      waitUntil: 'networkidle0',
      timeout: this.portal.searchTimeoutMs,
    }).catch(() => null);

    await this.page.click(SELECTORS.searchButton);

    // Wait for either navigation to complete or results to appear via AJAX
    await Promise.race([
      navigationPromise,
      this.page.waitForFunction(
        (tableSel: string, panelSel: string) => {
          const table = document.querySelector(tableSel);
          const panel = document.querySelector(panelSel);
          // Check for data rows (more than just the header)
          if (table) {
            const rows = table.querySelectorAll(':scope > tbody > tr, :scope > tr');
            const dataRows = Array.from(rows).filter(r => r.querySelectorAll('td').length >= 4);
            if (dataRows.length > 0) return true;
          }
          if (panel) {
            const text = panel.textContent || '';
            if (text.includes('No records') || text.includes('0 record')) return true;
          }
          return false;
        },
        { timeout: this.portal.searchTimeoutMs },
        SELECTORS.resultsTable,
        SELECTORS.resultsPanel
      ),
    ]);

    // The race above can settle while the response is still streaming in: the
    // first rows are in the document before the rest. Reading then yields a
    // short list that looks complete, so wait for the whole document.
    await this.page.waitForFunction(() => document.readyState === 'complete', {
      timeout: this.portal.searchTimeoutMs,
    });

    // Check for results table
    const hasResults = await this.page.$(SELECTORS.resultsTable);
    if (!hasResults) {
      console.log(`No results for county: ${county}`);
      return;
    }

    // Check if "No records found" text is present
    const noRecords = await this.page.evaluate((panelSel: string) => {
      const panel = document.querySelector(panelSel);
      if (!panel) return true;
      const text = panel.textContent || '';
      // Use word boundary check — "0 record" could match "80 record(s)"
      return text.includes('No records') || /\b0 record/i.test(text);
    }, SELECTORS.resultsPanel);

    if (noRecords) {
      console.log(`No results for county: ${county}`);
      return;
    }

    // The portal states how many establishments it found; what we read across
    // all pages is checked against it below.
    const statedTotal = parseRecordTotal(
      await this.page.evaluate((panelSel: string) => {
        const panel = document.querySelector(panelSel) as HTMLElement | null;
        return panel ? panel.innerText || panel.textContent || '' : '';
      }, SELECTORS.resultsPanel)
    );
    let rowsRead = 0;

    // Process all pages of results
    let pageNum = 1;
    let hasNextPage = true;

    while (hasNextPage) {
      console.log(`  Processing page ${pageNum}...`);
      const establishments = await this.extractEstablishments();
      console.log(`  Found ${establishments.length} establishments on page ${pageNum}`);
      rowsRead += establishments.length;

      for (let j = 0; j < establishments.length; j++) {
        if (this.seenInWindows) {
          // Listed again in an older window: already read from a newer one
          const id = this.generateExternalId(establishments[j]);
          if (this.seenInWindows.has(id)) continue;
          this.seenInWindows.add(id);
        }
        try {
          if (this.config.mode === 'zip-harvest') {
            this.harvestZipOnly(establishments[j]);
            continue; // list-only work — nothing to throttle
          } else if (this.config.mode === 'backfill-scores') {
            const did = await this.backfillEstablishmentScores(establishments[j]);
            if (!did) continue; // skip throttle for non-targets
          } else {
            await this.processEstablishment(establishments[j], county);
          }
        } catch (error) {
          this.recordFailure(establishments[j].name, 'establishment', error);
        }

        // Throttle between establishments
        if (j < establishments.length - 1) {
          await randomDelay(THROTTLE.betweenEstablishments);
        }
      }

      // Throttle before loading next page
      await randomDelay(THROTTLE.betweenPages);

      // Check for next page link in pagination
      hasNextPage = await this.goToNextPage(pageNum);
      pageNum++;
    }

    // An incomplete read fails the county (it is retried, then reported),
    // rather than passing as a short but successful one.
    const shortfall = resultsShortfall(statedTotal, rowsRead);
    if (shortfall) throw new Error(`County "${county}": ${shortfall}`);
  }

  private async goToNextPage(currentPage: number): Promise<boolean> {
    if (!this.page) return false;

    const nextPageNum = currentPage + 1;

    // ASP.NET GridView pagination shows numbered links plus "..." ellipsis links.
    // Visible pages might be: "1 2 3 4 5 6 7 8 9 10 ..."
    // After clicking "...", it shows: "... 11 12 13 14 15 16 17 18 19 20 ..."
    //
    // Strategy: first try to find the exact next page number link.
    // If not found, look for a "..." (ellipsis) link that leads forward.
    const postbackArg = await this.page.evaluate((tableSel: string, nextPage: number, curPage: number) => {
      const table = document.querySelector(tableSel);
      if (!table) return null;

      // The pagination row is the last row in the table
      const rows = table.querySelectorAll(':scope > tbody > tr, :scope > tr');
      const lastRow = rows[rows.length - 1];
      if (!lastRow) return null;

      const links = Array.from(lastRow.querySelectorAll('a'));

      // First: try exact page number match
      for (const link of links) {
        if (link.textContent?.trim() === String(nextPage)) {
          const href = link.getAttribute('href') || '';
          const match = href.match(/__doPostBack\('([^']+)','([^']+)'\)/);
          if (match) {
            return { target: match[1], argument: match[2] };
          }
        }
      }

      // Second: look for "..." ellipsis link that navigates forward
      // There can be two "..." links — one going backward, one forward.
      // We identify "forward" by checking if its Page$N argument has N > currentPage.
      let forwardEllipsis: { target: string; argument: string } | null = null;
      for (const link of links) {
        const text = link.textContent?.trim();
        if (text === '...' || text === '…') {
          const href = link.getAttribute('href') || '';
          const match = href.match(/__doPostBack\('([^']+)','([^']+)'\)/);
          if (match) {
            const pageMatch = match[2].match(/Page\$(\d+)/);
            const targetPage = pageMatch ? parseInt(pageMatch[1], 10) : 0;
            if (targetPage > curPage) {
              forwardEllipsis = { target: match[1], argument: match[2] };
            }
          }
        }
      }

      return forwardEllipsis;
    }, SELECTORS.resultsTable, nextPageNum, currentPage);

    if (!postbackArg) return false;

    try {
      // Capture the first data cell text so we can detect when the grid refreshes
      const firstCellText = await this.page.evaluate((tableSel: string) => {
        const table = document.querySelector(tableSel);
        if (!table) return '';
        const rows = table.querySelectorAll(':scope > tbody > tr, :scope > tr');
        // Row 0 is header, row 1 is first data row
        if (rows.length < 2) return '';
        const cells = rows[1]?.querySelectorAll(':scope > td');
        return cells?.[0]?.textContent?.trim().substring(0, 50) || '';
      }, SELECTORS.resultsTable);

      // Execute the __doPostBack (triggers async UpdatePanel refresh, not full navigation)
      await this.page.evaluate((target: string, arg: string) => {
        // @ts-ignore - __doPostBack is defined by ASP.NET
        __doPostBack(target, arg);
      }, postbackArg.target, postbackArg.argument);

      // Wait for the grid content to change (the first cell text should differ on a new page)
      await this.page.waitForFunction(
        (tableSel: string, oldText: string) => {
          const table = document.querySelector(tableSel);
          if (!table) return false;
          const rows = table.querySelectorAll(':scope > tbody > tr, :scope > tr');
          if (rows.length < 2) return false;
          const cells = rows[1]?.querySelectorAll(':scope > td');
          const newText = cells?.[0]?.textContent?.trim().substring(0, 50) || '';
          return newText !== oldText && newText !== '';
        },
        { timeout: 60000 },
        SELECTORS.resultsTable,
        firstCellText
      );

      // Brief additional wait for any animations/blocking overlays to clear
      await new Promise(resolve => setTimeout(resolve, 500));

      return true;
    } catch {
      return false;
    }
  }

  private async extractEstablishments(): Promise<EstablishmentResult[]> {
    if (!this.page) return [];

    // The page hands back the raw link text; the count is parsed out here so
    // a missing or unreadable count stays unknown instead of becoming zero.
    type RawRow = {
      name: string;
      addressText: string;
      phone: string | null;
      inspectionDate: string;
      inspectionType: string;
      resultText: string;
      violationsText: string;
      reportButtonId: string | null;
      violationsLinkId: string | null;
      pastInspectionsLinkId: string | null;
    };
    const raw = await this.page.evaluate((tableSel: string) => {
      const table = document.querySelector(tableSel);
      if (!table) return [];

      const rows = table.querySelectorAll(':scope > tbody > tr, :scope > tr');
      const results: RawRow[] = [];

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const cells = row.querySelectorAll(':scope > td');

        // Skip header row, pagination row, and sub-table rows (past inspections)
        if (cells.length < 4) continue;

        // The main inspection rows have: Name/Address | Date | Type | Score | Attribution | Violations | Report | PastInspections
        const nameAddressCell = cells[0];
        const dateCell = cells[1];
        const typeCell = cells[2];
        const scoreCell = cells[3];

        // Cell structure: "NAME<br><div>ADDRESS  City, SD ZIP</div><div>PHONE</div>"
        // Extract name from text node before the <br>
        const cellHTML = nameAddressCell?.innerHTML || '';
        if (!cellHTML || cellHTML.includes('Name / Address')) continue; // header row

        // Name is the first text node in the cell (before the <br> tag)
        // We get it from the cell's childNodes to avoid HTML entity issues
        let name = '';
        for (const node of Array.from(nameAddressCell?.childNodes || [])) {
          if (node.nodeType === Node.TEXT_NODE) {
            const txt = node.textContent?.trim();
            if (txt) { name = txt; break; }
          }
        }
        if (!name) continue;

        // Skip rows where "name" is actually a date (sub-table past inspection rows)
        if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(name)) continue;

        // Address is in the first <div>
        const divs = nameAddressCell?.querySelectorAll('div') || [];
        const addressDiv = divs[0]?.textContent?.trim() || '';
        // Second div carries the phone number when the source has one
        const phoneText = divs[1]?.textContent?.trim() || '';
        const phone = phoneText.match(/\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}/)?.[0] ?? null;

        const inspectionDate = dateCell?.textContent?.trim() || '';
        const inspectionType = typeCell?.textContent?.trim() || '';
        // Fourth column: a score on some portals, In/Out compliance on others.
        // Parsed in Node (parseResultCell), not here.
        const resultText = scoreCell?.textContent?.trim() || '';

        // Count violations from the violations link text (e.g., "Violation(s) 5")
        const violationsLink = row.querySelector('a[id*="lnkViolations"]');
        const violationsText = violationsLink?.textContent?.trim() || '';

        // Get IDs for report button and links
        const reportButton = row.querySelector('input[id*="btnInspectionReport"]');
        const pastInspLink = row.querySelector('a[id*="lnkPastInspections"]');

        results.push({
          name,
          addressText: addressDiv,
          phone,
          inspectionDate,
          inspectionType,
          resultText,
          violationsText,
          reportButtonId: reportButton?.id || null,
          violationsLinkId: violationsLink?.id || null,
          pastInspectionsLinkId: pastInspLink?.id || null,
        });
      }

      return results;
    }, SELECTORS.resultsTable);
    return raw.map(({ violationsText, addressText, resultText, ...row }) => {
      const { address, city, zip } = splitPortalAddress(addressText, this.portal.state, this.portal.multiWordCities);
      const { score, compliance } = parseResultCell(resultText, this.portal.resultColumn);
      return {
        ...row,
        address,
        city,
        zip,
        score,
        compliance,
        violationCount: portalViolationCount(violationsText, {
          linkPresent: row.violationsLinkId !== null,
          clean: this.portal.resultColumn === 'score' ? score === 100 : compliance === 'in',
          emptyLinkMeansZero: this.portal.emptyViolationsLinkMeansZero,
        }),
      };
    });
  }

  /**
   * Is this establishment food service? Decided once from a report PDF and
   * remembered. Anything not yet decided is held back: an unreadable report
   * is a recorded failure (the run is partial), a report the portal does not
   * offer is only counted.
   */
  private async isFood(externalId: string, establishment: EstablishmentResult): Promise<boolean> {
    const known = store.getClassification(externalId);
    if (known) return known.kind === 'food';

    const holdBack = (why: string, failure: boolean) => {
      this.stats.heldBack++;
      if (failure) this.recordFailure(establishment.name, 'classification', why);
      else console.log(`  Held back ${establishment.name}: ${why}`);
      return false;
    };

    if (!establishment.reportButtonId) return holdBack('no report is offered to classify it from', false);
    let fetched: PdfFetch;
    try {
      fetched = await this.fetchPdfViaPostback(establishment.reportButtonId);
    } catch (e) {
      return holdBack(String(e).slice(0, 120), true);
    }
    if (fetched.kind === 'not-offered') return holdBack('the portal offers no report PDF', false);
    if (fetched.kind === 'failed') return holdBack(fetched.reason, true);

    let classification;
    try {
      classification = classifyReportText(await reportText(fetched.buffer));
    } catch (e) {
      return holdBack('report PDF could not be parsed: ' + String(e).slice(0, 100), true);
    }
    if (!classification) return holdBack('report PDF had no readable text', true);

    store.setClassification(externalId, classification);
    await randomDelay(THROTTLE.afterViolationModal);
    if (classification.kind !== 'food') {
      console.log(`  Skipping non-food establishment ${establishment.name} (${classification.title})`);
    }
    return classification.kind === 'food';
  }

  private async processEstablishment(
    establishment: EstablishmentResult,
    county: string
  ): Promise<void> {
    const result =
      this.portal.resultColumn === 'score' ? `score: ${establishment.score}` : `compliance: ${establishment.compliance}`;
    console.log(`  Processing: ${establishment.name} (${establishment.inspectionDate}, ${result})`);

    // Generate external ID for deduplication
    const externalId = this.generateExternalId(establishment);

    // Portals with no classification filter mix in non-food establishments;
    // only those confirmed as food from a report are stored.
    if (this.portal.classifyFromReport && !(await this.isFood(externalId, establishment))) return;

    // Locate the restaurant via the USPS-validated pipeline. Never downgrade:
    // an existing rooftop/address-precision coordinate for the same source
    // address is kept without re-geocoding.
    const rawAddress = `${establishment.address}, ${establishment.city}`;
    const existing = store.getRestaurant(externalId);
    let coordinates: { lat: number; lng: number };
    let precision: GeoPrecision | null = existing?.geo_precision ?? null;
    let displayStreet = establishment.address;
    let displayCity = establishment.city;
    let zip: string | null = establishment.zip ?? existing?.zip_code ?? null;

    const keepExisting =
      existing &&
      existing.source_address === rawAddress &&
      (existing.geo_precision === 'rooftop' || existing.geo_precision === 'address');

    if (keepExisting) {
      coordinates = { lat: existing.latitude, lng: existing.longitude };
      displayStreet = existing.address;
      displayCity = existing.city;
    } else if (this.portal.locate === 'town-anchor') {
      // This state's exact locations are verified later by the geo jobs.
      // Until then a record sits at its town (precision 'city': no pin, but
      // the map opens on the right town). Street words the portal left in
      // the city field go back onto the street.
      const anchor = townAnchor(this.portal.state, establishment.city);
      if (anchor) {
        displayCity = anchor.name;
        if (anchor.addressPrefix) displayStreet = `${establishment.address} ${anchor.addressPrefix}`;
        coordinates = { lat: anchor.lat, lng: anchor.lng };
        precision = 'city';
      } else {
        coordinates = existing ? { lat: existing.latitude, lng: existing.longitude } : this.getCountyCenter(county);
      }
    } else {
      const norm = normalizeStreet(establishment.address);
      let geoStreet = norm.street;
      let geoCity = establishment.city;
      try {
        const usps = await standardizeAddress(norm.street, establishment.city, zip);
        if (usps) {
          geoStreet = usps.street;
          geoCity = usps.city.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
          zip = usps.zip5;
        }
      } catch (error) {
        console.warn(`  USPS unavailable for ${rawAddress}:`, String(error).slice(0, 100));
      }
      displayStreet = norm.unit ? `${geoStreet} ${norm.unit}` : geoStreet;
      displayCity = geoCity;

      const geo = await geocodeValidated(geoStreet, geoCity, zip);
      if (geo) {
        coordinates = { lat: geo.lat, lng: geo.lng };
        precision = geo.precision;
      } else if (existing) {
        // Unresolvable now — keep whatever we had rather than move it
        coordinates = { lat: existing.latitude, lng: existing.longitude };
      } else {
        coordinates = this.getCountyCenter(county);
        precision = 'city';
      }
    }

    // Upsert restaurant
    const restaurantId = store.upsertRestaurant({
      external_id: externalId,
      name: establishment.name,
      address: displayStreet,
      city: displayCity,
      state: this.portal.state,
      zip_code: zip,
      phone: establishment.phone ?? existing?.phone ?? null,
      latitude: coordinates.lat,
      longitude: coordinates.lng,
      source: this.portal.sourceId,
      geo_precision: precision,
      source_address: rawAddress,
    });

    this.stats.restaurants++;

    // Insert inspection record from the grid data
    if (establishment.inspectionDate) {
      const parsedDate = this.parseDate(establishment.inspectionDate);
      if (parsedDate) {
        const inspection = store.upsertInspection(restaurantId, {
          date: parsedDate,
          score: establishment.score,
          // A letter grade only exists where the portal publishes a score
          grade: this.portal.resultColumn === 'score' ? this.calculateGrade(establishment.score) : null,
          inspection_type: establishment.inspectionType,
          comments: '',
          violationCount: establishment.violationCount,
          compliance: establishment.compliance,
        });
        this.stats.inspections++;

        // If there are violations, try to extract them by clicking the violations link
        // Unknown count: still try the link — the modal is the only evidence
        if (establishment.violationCount !== 0 && establishment.violationsLinkId) {
          try {
            const violations = await this.extractViolations(establishment.violationsLinkId);
            for (const v of violations) {
              store.upsertViolation(inspection, {
                code: v.code,
                description: v.description,
                severity: v.severity as Severity,
                corrected: v.corrected,
              });
            }
            this.stats.violations += violations.length;
            // The portal counted violations but none could be read from its list
            if (violations.length === 0 && (establishment.violationCount ?? 0) > 0) {
              this.recordFailure(establishment.name, 'violations', 'count is ' + establishment.violationCount + ' but no rows were read');
            }
          } catch (error) {
            this.recordFailure(establishment.name, 'violations', error);
          }
        }
      }
    }

    // Capture historical inspections (date, type, violation count) from the
    // "Past Inspections" expander. It carries counts, not scores or details.
    if (establishment.pastInspectionsLinkId) {
      try {
        const past = await this.extractPastInspections(establishment.pastInspectionsLinkId);
        for (const pi of past) {
          const pd = this.parseDate(pi.date);
          if (!pd) continue;
          store.upsertInspection(restaurantId, {
            date: pd,
            score: null,
            inspection_type: pi.type,
            violationCount: pi.violationCount,
            compliance: pi.compliance,
          });
          this.stats.inspections++;
        }
      } catch (error) {
        this.recordFailure(establishment.name, 'past inspections', error);
      }
    }
  }

  /**
   * Click an establishment's "Past Inspections" link and parse the injected
   * nested table: each row is a prior inspection with a date, type, and
   * violation count (no score — that lives only in the PDF report).
   */
  private async extractPastInspections(
    linkId: string
  ): Promise<
    Array<{ date: string; type: string; violationCount: number | null; compliance: Compliance | null; reportButtonId: string | null }>
  > {
    if (!this.page) return [];
    const idx = linkId.match(/_(\d+)$/)?.[1];
    if (!idx) return [];
    const tableId = `MainContent_gvInspections_gvPastInspections_${idx}`;
    try {
      await this.page.evaluate((id: string) => {
        const el = document.getElementById(id);
        if (el) (el as HTMLElement).click();
      }, linkId);
      await this.page.waitForSelector(`#${tableId}`, { timeout: 10000 });
      await new Promise((resolve) => setTimeout(resolve, 500));
      const rows = await this.page.evaluate((tid: string) => {
        const tbl = document.getElementById(tid);
        if (!tbl) return [];
        const out: Array<{ cells: string[]; reportButtonId: string | null }> = [];
        for (const r of Array.from(tbl.querySelectorAll('tr.GridItem, tr.GridAltItem'))) {
          const tds = r.querySelectorAll(':scope > td');
          if (tds.length < 3) continue;
          const cells = Array.from(tds).map((td) => td.textContent?.trim() || '');
          const btn = r.querySelector('input[id*="btnInspectionReport"]');
          if (cells[0]) out.push({ cells, reportButtonId: btn?.id || null });
        }
        return out;
      }, tableId);
      // Parsed here, not in the page: missing text must stay unknown
      return rows.map(({ cells, reportButtonId }) => ({
        ...parsePastRow(cells, this.portal.resultColumn),
        reportButtonId,
      }));
    } catch (error) {
      // Let the caller record it: an unread history is not an empty history
      throw error;
    }
  }

  private async extractViolations(violationsLinkId: string): Promise<
    Array<{ code: string; description: string; severity: string; corrected: boolean }>
  > {
    if (!this.page) return [];

    // Clicking the violations link opens a jQuery colorbox modal via AJAX.
    // The modal contains an ASP.NET repeater (rptViolations) with:
    //   - span[id*="lblRegulatorCodeType_N"]  → violation code (e.g. "44:02:07:55")
    //   - div[id*="pnlCodeExplanation_N"]     → hidden panel with code explanation
    //   - div[id*="pnlComments_N"]            → inspector comments
    try {
      await this.page.click(`#${violationsLinkId}`);

      // Wait for the colorbox modal to become visible with content
      // The window has loaded once it shows the inspection header. Some
      // inspections marked Out list no violations at all (the portal's own
      // gap): an empty list there is what is published, not a failed read,
      // and the count stays unknown.
      await this.page.waitForSelector(
        '#cboxLoadedContent span[id*="lblRegulatorCodeType"], #cboxLoadedContent [id*="wucPublicInspectionViolations_lblHeader"]',
        { timeout: 10000 }
      );
      // Brief extra wait for content to finish rendering
      await new Promise(resolve => setTimeout(resolve, 500));

      // Extract violation data from the colorbox modal
      const violations = await this.page.evaluate(() => {
        const cbox = document.querySelector('#cboxLoadedContent');
        if (!cbox) return [];

        const results: Array<{ code: string; description: string; severity: string; corrected: boolean }> = [];

        // Find all violation code spans in the repeater
        const codeSpans = Array.from(cbox.querySelectorAll('span[id*="lblRegulatorCodeType"]'));
        let uncoded = 0;
        for (const span of codeSpans) {
          // Some violations cite no rule, only the inspector's observation.
          // They are still violations: give them a readable stand-in code
          // (codes are unique per inspection).
          let code = span.textContent?.trim() || '';
          if (!code) {
            uncoded++;
            code = uncoded === 1 ? 'No rule cited' : `No rule cited (${uncoded})`;
          }

          // Extract the repeater index from the span ID (e.g. "..._lblRegulatorCodeType_3")
          const idxMatch = span.id.match(/_(\d+)$/);
          const idx = idxMatch ? idxMatch[1] : '';

          // Get the code explanation from the hidden panel
          // Structure: div#pnlCodeExplanation > div > span "Code Explanation" + div(actual text)
          const explanationPanel = idx
            ? cbox.querySelector(`[id*="pnlCodeExplanation_${idx}"]`)
            : null;
          let explanation = '';
          if (explanationPanel) {
            // Structure: div#pnl > div(padding:20px) > span("Code Explanation") + div(padding:10px)(text)
            // Target the innermost div (depth 2) which contains only the explanation text
            const innerDiv = explanationPanel.querySelector('div > div');
            if (innerDiv && !innerDiv.querySelector('span')) {
              // This is the leaf div with just text
              explanation = innerDiv.textContent?.trim() || '';
            }
            if (!explanation) {
              // Fallback: strip label from full text and collapse whitespace
              explanation = (explanationPanel.textContent || '')
                .replace(/Code\s*Explanation/g, '')
                .replace(/\s+/g, ' ')
                .trim();
            }
          }

          // Get inspector comments
          // Structure: div#pnlComments > span "Inspector Comments" + <br> + text
          const commentsPanel = idx
            ? cbox.querySelector(`[id*="pnlComments_${idx}"]`)
            : null;
          let comments = '';
          if (commentsPanel) {
            // Get text content, strip the "Inspector Comments" label, and clean whitespace
            comments = (commentsPanel.textContent || '')
              .replace(/Inspector\s*Comments/g, '')
              .replace(/\s+/g, ' ')
              .trim();
          }

          // Build description: explanation + comments
          const description = [explanation, comments].filter(Boolean).join(' — ');

          // Check for "Corrected Onsite" / "COS" in the comments text
          const corrected = /corrected\s*on\s*site|corrected\s*onsite|\bCOS\b/i.test(comments);

          results.push({ code, description, severity: '', corrected });
        }

        return results;
      });

      // Close the colorbox modal
      await this.page.evaluate(() => {
        const closeBtn = document.querySelector('#cboxClose') as HTMLElement;
        if (closeBtn) closeBtn.click();
      });
      // Wait for colorbox to close
      await this.page.waitForFunction(
        () => {
          const cb = document.querySelector('#colorbox') as HTMLElement;
          return !cb || cb.style.display === 'none' || cb.offsetParent === null;
        },
        { timeout: 5000 }
      ).catch(() => {}); // non-critical if it times out

      // Throttle after closing the modal
      await randomDelay(THROTTLE.afterViolationModal);

      // The portal cites a rule section but publishes no severity, so these
      // are recorded as unclassified rather than guessed (see publishedSeverity).
      return violations.map(v => ({ ...v, severity: 'unclassified' }));
    } catch (error) {
      // Try to close colorbox in case it opened but parsing failed
      try {
        await this.page.evaluate(() => {
          const closeBtn = document.querySelector('#cboxClose') as HTMLElement;
          if (closeBtn) closeBtn.click();
        });
      } catch {}
      // Let the caller record it: unread violations are not zero violations
      throw error;
    }
  }

  // ---- PDF score backfill -------------------------------------------------

  /**
   * Fetch an inspection-report PDF by replaying the button's WebForms
   * postback as an in-page fetch. Image buttons submit only their name.x/.y
   * coordinates (no __EVENTTARGET). The server responds with the page HTML
   * containing a startup script that opens /Common/ExternalFileViewer.aspx
   * with a one-time ID+Key — fetching that URL returns the PDF. The grid
   * page itself is left untouched: no navigation, no popups, no downloads.
   */
  private async fetchPdfViaPostback(buttonId: string): Promise<PdfFetch> {
    if (!this.page) return { kind: 'failed', reason: 'no browser page' };
    // The page reports what happened rather than collapsing every outcome to
    // "nothing": only a normal response with no report link means the portal
    // is not offering a report; everything else is a failure to read one.
    const result = await this.page.evaluate(async (id: string) => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      const form = document.forms[0] as HTMLFormElement | undefined;
      if (!el || !form || !el.name) return { kind: 'failed' as const, reason: 'report button not found on the page' };
      const params = new URLSearchParams();
      for (const [k, v] of new FormData(form).entries()) params.set(k, String(v));
      params.set(el.name + '.x', '5');
      params.set(el.name + '.y', '5');
      const resp = await fetch(form.action || window.location.href, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        credentials: 'same-origin',
      });
      if (!resp.ok) return { kind: 'failed' as const, reason: 'report request returned HTTP ' + resp.status };
      const html = await resp.text();
      const m = html.match(/['"]([^'"]*ExternalFileViewer\.aspx[^'"]*)['"]/i);
      if (!m) return { kind: 'not-offered' as const };
      const viewerUrl = new URL(m[1].replace(/&amp;/g, '&'), window.location.href).href;
      const pdfResp = await fetch(viewerUrl, { credentials: 'same-origin' });
      if (!pdfResp.ok) return { kind: 'failed' as const, reason: 'report download returned HTTP ' + pdfResp.status };
      const ct = pdfResp.headers.get('content-type') ?? '';
      if (!/pdf|octet-stream/i.test(ct)) {
        return { kind: 'failed' as const, reason: 'report download was ' + (ct || 'untyped') + ', not a PDF' };
      }
      const buf = new Uint8Array(await pdfResp.arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) {
        s += String.fromCharCode.apply(null, Array.from(buf.subarray(i, i + 0x8000)));
      }
      return { kind: 'pdf' as const, b64: btoa(s) };
    }, buttonId);
    if (result.kind !== 'pdf') return result;
    return { kind: 'pdf', buffer: Buffer.from(result.b64, 'base64') };
  }

  /**
   * backfill-scores mode: for a target establishment, download the PDF report
   * for each inspection date that lacks a score and upsert score+violations.
   * Returns false when the establishment isn't a target (caller skips throttle).
   */
  private async backfillEstablishmentScores(establishment: EstablishmentResult): Promise<boolean> {
    const externalId = this.generateExternalId(establishment);
    const needed = this.config.backfillTargets?.get(externalId);
    if (!needed || needed.size === 0) return false;
        console.log(`  Backfilling ${establishment.name}: ${needed.size} inspection(s) need scores`);

    // Every target date ends one of three ways: a score is filled, the
    // portal offers no report (not our failure, just counted), or the report
    // could not be read (recorded, so the run is partial, not a success).
    const what = (date: string) => `report PDF for ${date}`;
    const handlePdf = async (buttonId: string, date: string) => {
      let fetched: PdfFetch;
      try {
        fetched = await this.fetchPdfViaPostback(buttonId);
      } catch (e) {
        this.recordFailure(establishment.name, what(date), e);
        return;
      }
      if (fetched.kind === 'not-offered') {
        this.stats.reportsNotOffered++;
        console.log(`    ${date}: the portal offers no report PDF`);
        return;
      }
      if (fetched.kind === 'failed') {
        this.recordFailure(establishment.name, what(date), fetched.reason);
        return;
      }
      try {
        const parsed = await parseInspectionPDF(fetched.buffer);
        if (parsed.score !== null) {
          const ref = store.upsertInspection(externalId, {
            date,
            score: parsed.score,
            grade: this.calculateGrade(parsed.score),
          });
          for (const v of parsed.violations ?? []) {
            store.upsertViolation(ref, {
              code: v.code,
              description: v.description,
              // PDF scoresheet items mark critical with "*" — the parser
              // already resolved severity from that, not the citation code
              severity: v.severity as Severity,
              corrected: v.corrected ?? false,
            });
          }
          this.stats.inspections++;
          console.log(`    ${date}: score ${parsed.score}, ${parsed.violations?.length ?? 0} violations`);
        } else {
          this.recordFailure(establishment.name, what(date), 'PDF was read but no score was found in it');
        }
      } catch (e) {
        this.recordFailure(establishment.name, what(date), 'PDF could not be parsed: ' + String(e).slice(0, 100));
      }
      await randomDelay(THROTTLE.afterViolationModal);
    };

    // Latest inspection (main grid row)
    const latestDate = this.parseDate(establishment.inspectionDate);
    if (latestDate && needed.has(latestDate) && establishment.reportButtonId) {
      await handlePdf(establishment.reportButtonId, latestDate);
    }

    // Past inspections (expander rows carry their own report buttons)
    if (establishment.pastInspectionsLinkId) {
      const past = await this.extractPastInspections(establishment.pastInspectionsLinkId);
      for (const pi of past) {
        const d = this.parseDate(pi.date);
        if (d && needed.has(d) && pi.reportButtonId) {
          await handlePdf(pi.reportButtonId, d);
        }
      }
    }
    return true;
  }

  /** zip-harvest mode: attach the portal's ZIP to the existing record. */
  private harvestZipOnly(establishment: EstablishmentResult): void {
    if (!establishment.zip) return;
    const externalId = this.generateExternalId(establishment);
    const existing = store.getRestaurant(externalId);
    if (!existing || existing.zip_code === establishment.zip) return;
    store.upsertRestaurant({
      external_id: externalId,
      name: existing.name,
      address: existing.address,
      city: existing.city,
      state: this.portal.state,
      zip_code: establishment.zip,
      phone: existing.phone,
      latitude: existing.latitude,
      longitude: existing.longitude,
      source: existing.source,
      geo_precision: existing.geo_precision ?? null,
      source_address: existing.source_address ?? null,
    });
    this.stats.restaurants++;
  }

  private generateExternalId(establishment: Pick<EstablishmentResult, 'name' | 'address' | 'city'>): string {
    return portalExternalId(this.portal.sourceId, establishment.name, establishment.address, establishment.city);
  }

  private formatDate(date: Date): string {
    return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
  }

  private parseDate(dateStr: string): string | null {
    // Parse MM/DD/YYYY format to YYYY-MM-DD
    const match = dateStr.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (!match) return null;
    const [, month, day, year] = match;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }

  private calculateGrade(score: number | null): string {
    if (score === null) return 'N/A';
    if (score >= 90) return 'A';
    if (score >= 80) return 'B';
    if (score >= 70) return 'C';
    if (score >= 60) return 'D';
    return 'F';
  }

  private getCountyCenter(county: string): { lat: number; lng: number } {
    return this.portal.countyCenters[county] ?? this.portal.center;
  }

  /**
   * Recover from a detached frame by closing the old page and opening a fresh one.
   */
  private async recoverPage(): Promise<void> {
    if (!this.browser) throw new Error('Browser not available for recovery');

    try {
      if (this.page) await this.page.close().catch(() => {});
    } catch {}

    this.page = await this.browser.newPage();
    this.page.setDefaultTimeout(60000);
    await this.page.setUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    );
    await this.page.setViewport({ width: 1280, height: 900 });
    console.log('  Recovery complete — new page ready');
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      console.log('Browser closed');
    }
  }
}
