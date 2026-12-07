# Data coverage and known gaps

What DineSafeSD covers, where the data comes from, and the gaps we know about.
Last reviewed: 2026-12.

## Sources

| Source | Coverage | Cadence | What it provides |
|---|---|---|---|
| SD DOH public inspection portal (`sddoh.safefoodinspection.com`) | All 66 counties, Food classification | Synced daily; full re-crawl monthly | Establishment name/address/phone, latest inspection (date, score, violations with citation text), past inspection dates + violation counts, report PDFs |
| Sioux Falls SWEEPS (`sweepsdata.siouxfalls.gov`) | City of Sioux Falls | Synced daily | Name/address/phone, scores, full violation details for each establishment's **two most recent** inspections |
| Wyoming Department of Agriculture, Consumer Health Services portal (`wda.safefoodinspection.com`) | 22 Wyoming counties: every county except Sweetwater. Laramie, Natrona and Teton counties hold only their few state-inspected establishments | Synced daily; full history read once | Establishment name/address/ZIP/phone, each inspection's date, type and In/Out compliance result, violations with rule citation and inspector comments, past inspection dates with compliance and violation counts. No numeric score is published |

## Known gaps

### Wyoming: no scores
Wyoming agencies publish no numeric score. The state portal publishes an
In/Out compliance result per inspection; we show that, the violation count
and the violation details, and compute no score of our own.

### Wyoming: local health departments
Laramie County (Cheyenne), Natrona County (Casper), Teton County (Jackson)
and Sweetwater County (Rock Springs, Green River) run their own inspection
programs. Their establishments are not on the state portal. The first three
publish on a separate platform and are planned as a later source. Sweetwater
County publishes nothing online. Sublette County and the City of Laramie are
listed as local programs but their inspections are on the state portal.

### Wyoming: routine inspections only
The state portal publishes routine inspections. Follow-up inspections are
not published, so a problem found on a routine visit can appear without the
re-check that cleared it.

### Wyoming: violation counts on older inspections
The state portal prints a violation count only for the inspection shown on
each results row. Each establishment is read from its most recent inspection,
which carries its count and violation details. Its earlier inspections carry
their date, type and In/Out result, and their violation count is unknown
(shown as unknown, never as zero). Counts and details accumulate from the
daily updates from here on.

### Wyoming: Out of compliance with no violations listed
For a few inspections the state portal shows Out of compliance but its
violations list is empty. We show what the portal publishes: Out of
compliance, with the violation count unknown.

### Wyoming: two results on one day
The portal sometimes lists two inspections of one establishment on the same
day, one in compliance and one out. We keep one record per day: it shows
Out of compliance if either was, and a zero count from the in-compliance one
is not shown for that day.

### Wyoming: food-only filter
The state portal has no food filter and lists pools and other inspected
places alongside restaurants. Each establishment is checked once against its
report PDF and kept only when the report is a food inspection. An
establishment whose report cannot be read, or that has no report, is held
back until one can be.

### Wyoming: map pins
Wyoming establishments are list- and search-only until their locations are
verified (the Wyoming location-verification stage).

### Zero violations on a clean inspection
The state portals (South Dakota and Wyoming) print a violation count only
when there is at least one; a clean inspection shows an empty link. We record
zero violations only when the link is empty and the inspection's own result
says it was clean: a score of 100 in South Dakota (the score is 100 less the
points deducted), or In compliance in Wyoming. An empty link next to any
other result is recorded as unknown.

### Tribal lands
Food service on reservations is generally licensed and inspected by the
Indian Health Service or tribal health authorities, not SD DOH. Those
inspections are not published in either source above, so reservation
communities (e.g. Pine Ridge, Rosebud, Cheyenne River) are under-represented.
No public IHS inspection feed is known; revisit if one appears.

### Historical score depth
The state only posts the **last 2 years** of scores — each new score replaces
the oldest, so our store is the durable record and captured data is not
recoverable from the source later. The portal's "Past Inspections" expander
lists dates and violation counts but **not scores** — scores exist only
inside each inspection's report PDF. The `backfill:scores` job downloads and parses those PDFs to fill
history (see `services/data-pipeline/src/jobs/backfill-scores.ts`). PDFs are not
available for every old inspection; where missing, the inspection appears
with a violation count but no score, and trend lines fall back to violation
counts.

### Sioux Falls two-inspection window
SWEEPS publishes itemized violations only for the last two inspections per
establishment. We retain everything we've captured since syncing began, so
our history grows over time, but pre-2025 Sioux Falls detail is limited to
what the city still displays.

### Scope
Food-service licenses only. Lodging, pools, tattoo, and other DOH-inspected
license types are intentionally out of scope.

### Geocoding precision
Every restaurant carries a `geo_precision` flag (`rooftop`, `address`,
`street`, `city`, or null). **Only `rooftop` and `address` records get a pin
on the map** — a wrong location is worse than no location, so anything less
precise is list/search-only until verified (the quick view says so).

Verified coordinates come from, in order of authority:
1. Government rooftop address points (`src/data/address-points-sd.json.gz`):
   Sioux Falls GIS, USDOT NAD, Rapid City/Pennington County GIS, and ~35
   county E911/parcel layers (`import:pennington`, `import:counties`,
   `import:nad`).
2. The SD BIT CompositeGeocodeService rooftop locator, strictly re-verified
   (house number, street tokens, ZIP, city, city-anchor distance).
3. OSM listings — POIs matched by tagged address or unique name near the
   city anchor; validated Nominatim as the tail pass (`verify:locations`,
   `resolve:tail`).

`demote:outliers` flags nominally-verified pins >25 km from their city's
verified median (legacy wrong-town geocodes) back to null. The current
exclusion worklist lives in `docs/geo-unresolved.md` (regenerated by the
verify/tail jobs); the goal is to work it to zero.

## Cross-check ideas (researched — see license-roster-research.md)

- No public statewide license roster exists; the path is a SDCL 1-27 records
  request to SD DOH (contact and ask documented in
  `license-roster-research.md`).
- Sioux Falls alcohol/VLT licensing ArcGIS layer is a trivial optional
  enrichment (geocoded business names/addresses/license types).
