# Wyoming data pipeline and two-state map: design

Date: 2026-12-05
Status: approved in conversation, awaiting written-spec review

## Goal

Add Wyoming restaurant inspection data to DineSafeSD with the same durability
the South Dakota pipeline has, widen the map to cover both states, and open the
map at the visitor's location.

## Decisions

| # | Decision |
|---|---|
| 1 | Scope is the Wyoming state portal plus the three local health departments that publish online (Cheyenne-Laramie County, Casper-Natrona County, Teton County). Sweetwater County publishes nothing and is a stated gap. |
| 2 | Wyoming agencies publish no numeric score. The site shows what they publish: an In/Out compliance result where one exists, violation counts and details. No computed score. |
| 3 | The local departments' platform has a `robots.txt` of `Disallow: /`. The owner chose to read it anyway. The source paces itself and fails visibly if a captcha appears. |
| 4 | The map requests location on first visit and moves to the visitor at town level (zoom 11). Fallback is a view of both states. |
| 5 | The name and domain stay DineSafeSD. Copy changes to "South Dakota and Wyoming". A rename is a separate project. |
| 6 | Approach A: the existing SD portal source is generalized and configured per state, so SD and Wyoming share one code path. |

## What the sources look like (verified 2026-12-05)

### Wyoming Department of Agriculture, Consumer Health Services

- `https://wda.safefoodinspection.com/Inspection/publicinspectionsearch.aspx`,
  the same ASP.NET WebForms platform as `sddoh.safefoodinspection.com`. Same
  form field IDs, results grid, violations popup, past-inspections expander and
  report-PDF postback.
- Differences from SD:
  - No classification dropdown (`#MainContent_ddlClassification` is absent).
  - The fourth grid column is `Compliance` ("In" / "Out"), not a score.
  - Non-food establishments (for example pools) appear in the same results.
  - The CSV export's `Classifications` and `OverallInspectionScore` columns are
    empty.
- The report PDF is titled by type ("Retail Food Inspection Report") and states
  `Est. Type` (for example "Food Service"). It is a 56-item IN/OUT checklist
  with no total.
- Addresses include ZIP and phone. History reaches back to 2015. Routine
  inspections only; follow-ups are not published.
- No `robots.txt`, no captcha. Slow (6-108 s per search). County-only searches
  with no dates and date-only searches with no county returned HTTP 500 or a
  false "no records". County plus date range worked.
- County dropdown: Albany, Big Horn, Campbell, Carbon, Converse, Crook,
  Fremont, Goshen, Hot Springs, Johnson, Laramie, Lincoln, Natrona, Niobrara,
  Park, Platte, Sheridan, Sublette, Sweetwater, Teton, Uinta, UNKNOWN,
  Washakie, Weston.
- Albany (includes the City of Laramie) and Sublette are fully present despite
  being listed as local programs. Laramie, Natrona, Teton and Sweetwater hold
  only a handful of state-inspected establishments.

### My Health Department (three local programs)

- Slugs: `cheyenne-laramie`, `casper-natrona`, `tetonwy` under
  `https://inspections.myhealthdepartment.com/`.
- List: `POST /` with JSON body
  `{"task":"searchInspections","data":{"path":<slug>,"programName":"","filters":{"date":"YYYY-MM-DD to YYYY-MM-DD","purpose":""},"start":0,"count":25,"searchStr":"","lat":0,"lng":0,"sort":{}}}`.
  Returns one row per inspection, newest first, 25 per page. `start` of 400 or
  more returns `{"err":true,"msg":"bad request"}`.
- Row fields: `inspectionID`, `permitID`, `establishmentName`, `addressLine1`,
  `addressLine2`, `city`, `state`, `zip`, `inspectionDate`, `purpose`,
  `permitType`, `programName`, `comments`, `score` (always 0 or null).
- Detail: `/{slug}/inspection/?inspectionID={id}` (HTML checklist with
  IN/OUT/N/O/N/A items, observations with rule cites, corrective actions).
  Establishment page: `/{slug}/permit/?permitID={id}`. Report PDF:
  `/{slug}/print/?task=getPrintable&path={slug}&pKey={inspectionID}`.
- The feed also carries Recreational Water, Childcare and Body Art; keep
  `programName == "Food"`.
- History is a rolling window of about 24 months.
- `robots.txt` is `Disallow: /`. A reCAPTCHA gate exists in the page code and
  was not enabled on these three slugs.

### Coordinates

- Wyoming Office of State Lands parcels:
  `https://gis2.statelands.wyo.gov/arcgis/rest/services/oslisde/Parcels2025/MapServer/0`.
  373,048 polygons, 309,656 with a situs address in `locationad` (street only,
  irregular spacing, no city or ZIP), county in `jurisdicti`, 2,000 records per
  query.
- No statewide address-point layer was found. Wyoming coverage in the USDOT
  National Address Database could not be confirmed; the design does not depend
  on it.
- Campbell (Gillette) and Sheridan counties publish their own parcel/situs
  services.

## Build stages

Each stage is usable on its own and ships separately.

1. Shared portal source, Wyoming state data, data-model and display changes,
   two-state map and location start.
2. Wyoming location verification, so Wyoming places get pins.
3. Local departments source.

## 1. Sources and runs

### Shared portal source

`services/data-pipeline/src/sources/sd-doh.ts` becomes
`sources/safefood-portal.ts`, a source for the platform, driven by a per-state
config:

```ts
interface PortalConfig {
  sourceId: string;          // 'sd_doh' | 'wy_wda'
  state: string;             // 'SD' | 'WY'
  searchUrl: string;
  counties: string[];
  classification: string | null;   // 'Food' for SD; null where the portal has no filter
  resultColumn: 'score' | 'compliance';
  requireDateRangeWithCounty: boolean; // WY: county-only searches error
  searchTimeoutMs: number;
  classifyFromReport: boolean;     // WY: decide food vs non-food from the report PDF
}
```

- Configs live in `sources/portal-configs.ts`. `SDDOHSource` remains as a thin
  export bound to the SD config so existing jobs keep working.
- SD config reproduces current behavior exactly. Acceptance: a one-county SD
  run (`sync:test`) writes byte-identical restaurant files with old and new
  code against the same saved pages.
- Wyoming config: source ID `wy_wda`, 23 counties (every dropdown entry except
  Sweetwater and UNKNOWN), `classification: null`, `resultColumn: 'compliance'`,
  `requireDateRangeWithCounty: true`, `searchTimeoutMs: 240000`,
  `classifyFromReport: true`.
- Full-history mode for Wyoming walks each county in one-year date windows from
  2015 to today, because county-only searches fail.
- External IDs: `wy_wda_<name-address-city slug>`, the same construction as
  `sd_doh_`.

### Food-only filter for Wyoming

- Each establishment is classified once from a report PDF: food when the title
  contains "Food" or `Est. Type` names a food type; non-food otherwise.
- The result is stored in `apps/web/public/data/classification-cache.json`,
  keyed by external ID, and never re-read once set.
- Unclassified establishments are held back: not written to the index.
- A report that cannot be fetched or parsed makes the run partial and leaves
  the establishment unclassified for the next run. A portal that offers no
  report for any inspection of an establishment leaves it held back and listed
  in the run log.

### Local departments source

New `sources/my-health-department.ts`, configured per department:

| Source ID | Slug | Agency |
|---|---|---|
| `wy_laramie_county` | `cheyenne-laramie` | Cheyenne-Laramie County Health Department |
| `wy_natrona_county` | `casper-natrona` | Casper-Natrona County Health Department |
| `wy_teton_county` | `tetonwy` | Teton County Health Department |

- Daily mode reads the last 7 days. Full mode walks 7-day windows back until
  two consecutive windows are empty.
- A window that returns a full final page at `start=375` is split in half and
  re-read, so the 400-row limit never truncates data.
- For each inspection row with `programName == "Food"`: upsert the
  establishment (external ID `<sourceId>_<permitID>`), then fetch the detail
  page for checklist items marked OUT, observations and corrective actions.
- Plain HTTP (no browser). One request every 2 seconds.
- Any of these is a source failure: a captcha page, `{"err":true}`, a non-JSON
  list response, or a detail page missing the checklist. A single unreadable
  detail page makes the run partial.

### Runs

- `jobs/daily-sync.ts` takes `--state sd|wy` (default `sd`). `wy` runs
  `wy_wda` then the three local sources, each independently, each calling
  `store.recordRun(<sourceId>, …)`.
- `.github/workflows/data-pipeline.yml`:
  - Second schedule `0 14 * * *` (7 AM Mountain) for Wyoming; SD stays at
    `0 12 * * *`.
  - New `state` dispatch input; `counties`, `full`, `test` and `reindex` modes
    honor it.
  - Same `data-pipeline` concurrency group, since the store is single-writer.
  - The failure issue title names the state.
- The first Wyoming load is run by hand in full mode, county groups at a time
  via the `counties` input, with progress saved after each county.

## 2. Data and display

### Stored data

- `StoredInspection.compliance?: 'in' | 'out' | null`. Set only from the
  `wy_wda` Compliance column.
- `IndexRestaurant.latest_compliance: 'in' | 'out' | null`, derived in
  `store.ts` alongside `latest_score`.
- `state` is already stored; Wyoming records carry `'WY'`.
- `publishedSeverity` returns `'unclassified'` for all four Wyoming sources.
- One `index.json` for both states. After the first full Wyoming load, measure
  index size and map load time; splitting per state is a follow-up only if
  load time regresses noticeably.

### Display (web and mobile)

- Card, quick view and report page for a record with no score: an
  "In compliance" or "Out of compliance" badge when `latest_compliance` is set,
  then violation count and details. No number, no "/100".
- Local-department records show violation count and details with no badge.
- Trend cues use the existing violation-count fallback.
- Map pins: in compliance, out of compliance, and no published result each get
  a color distinct from the score scale. The legend gains a Wyoming row.
  Cluster rings include the three as extra segments.
- Filters: "Minimum score" and "Latest score" apply only to records that have
  a score; records without one stay visible, with a note that Wyoming agencies
  do not publish scores. New filter "Hide out of compliance".
- Search results show the state after the city.

### Copy and source labels

- "South Dakota" becomes "South Dakota and Wyoming" in the home intro, About,
  Terms, Privacy, Support, page metadata, the web manifest description and the
  map's `aria-label`.
- `sourceHealth.ts` gains the four Wyoming agency names.
- `sources.ts` gains official-record links: the Wyoming portal search page for
  `wy_wda` (no deep link), and `/{slug}/permit/?permitID=` deep links for the
  local departments.
- `docs/data-coverage.md` and the About page list Wyoming's sources and gaps:
  Sweetwater County, no follow-up inspections on the state portal, about 24
  months of history in the three local counties, tribal and federal lands.

## 3. Map

- `SD_BOUNDS` is replaced by `COVERAGE_BOUNDS` around both states:
  west -111.06, south 40.99, east -96.44, north 45.95, padded 2° as today.
- `minZoom` drops from 6 to 4.5.
- The fallback view is `fitBounds(COVERAGE_BOUNDS)` instead of a fixed center
  at zoom 6.4.
- Location start, on a fresh page load only:
  - If the Permissions API reports `denied`, do nothing.
  - Otherwise trigger the geolocate control once the map is ready. On a fix
    inside `COVERAGE_BOUNDS`, move to it at zoom 11.
  - On refusal, timeout or an out-of-area fix, stay on the fallback view and
    show no error. The "Near me" button keeps its existing error messages.
  - A URL that targets a restaurant or city, or a restored `savedView`, takes
    priority and suppresses the location start.
- The out-of-bounds message names both states.
- Clustering, city bubbles, filters and search-pick zoom are unchanged; city
  bubbles and search include Wyoming.
- Mobile: same bounds and fallback; on launch with permission granted, center
  on the user at the equivalent of zoom 11.

## 4. Wyoming location verification

- Verified-only pins, as in SD. No Census data.
- `verify:locations`, `resolve:tail`, `demote:outliers`, `demote:pileups`,
  `audit:verified` and `apply:address-points` take `--state` and load
  `src/data/address-points-<state>.json.gz` and `osm-pois-<state>.json.gz`.
  The SD BIT geocoder tier runs only for SD.
- Acceptance for SD: each job run for SD before and after the change moves
  zero pins.
- Wyoming coordinate sources, in order of authority:
  1. `import:wy-parcels`: State Lands parcel centroids with normalized situs
     address and county.
  2. County layers (Campbell, Sheridan) through `county-sources.json`, which
     gains a `state` field.
  3. OpenStreetMap POIs from a one-time Wyoming Overpass extract committed to
     the repo.
  4. Rate-limited Nominatim tail pass.
- Parcel guards:
  - A match must be in the restaurant's county and within 25 km of its town
    anchor.
  - An address matching several parcels is used only when the town guard
    leaves exactly one.
  - Parcels larger than 5 acres are excluded. The first import prints the
    parcel-size distribution of matched restaurants; the cutoff is adjusted
    once from that and recorded here.
- The first pass reports the verified percentage. Unresolved records go into
  `docs/geo-unresolved.md` under a Wyoming heading.

## 5. Failure handling

- Every source records success, partial or failure in `index.json`; the site's
  existing notices cover them.
- Partial, not success, when any county, establishment, violations popup,
  history expander, report PDF or detail page could not be read.
- An erroring or malformed page is a failure, never "no records".
- Progress is saved after every county and committed even when a run fails.
- Failed counties get the existing end-of-run retry.
- Nothing already stored is removed when it ages out of a source.
- The 3-day stale notice applies per source.
- A Wyoming failure never fails or delays the SD run.

## Testing

- SD parity: `sync:test` output and SD verification jobs identical before and
  after the refactor.
- Fixtures saved from live pages: Wyoming results grid, violations popup,
  report PDF (food and non-food), local-department list JSON, detail HTML,
  captcha page, `bad request` response.
- Unit tests: compliance parsing, food classification, error versus
  "no records", date-window splitting, run records for each new source,
  parcel guards.
- Web tests: compliance badge, no-score cards, filters leaving Wyoming
  visible, coverage bounds, location start with permission granted, denied
  and out of area.
- Live checks: Niobrara County end to end before any statewide run; one local
  department for one week of dates.

## Out of scope

- Renaming the site, domain or app ID.
- Sweetwater County.
- Any computed score.
- Lodging, pools and other non-food inspections.
