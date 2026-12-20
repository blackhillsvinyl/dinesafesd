# DineSafeSD — South Dakota Restaurant Health Inspections

A free cross-platform app (iOS, Android, web) displaying restaurant health
inspection data on an interactive map for all of South Dakota. Read-only public
data — no accounts, no tracking, **no backend**.

## Features

- Interactive map with score markers, a desktop results sidebar and a draggable phone list
- Search restaurants by name, city, or address, with filters
- Detailed inspection history and violations
- Save favorites and watchlist (stored on-device)
- Data refreshed daily from official sources

## Architecture

Fully static. The pipeline maintains a JSON tree committed to the repo at
`apps/web/public/data/` (an index of all restaurants plus one detail file per
restaurant). Cloudflare Pages serves it alongside the web app; the mobile app
fetches the same files. There is no database and no API server.

```
GitHub Action (daily) ─► pipeline ─► apps/web/public/data/*.json ─► git push
                                                                      │
                              Cloudflare Pages deploys on push ◄──────┘
                                       │
                    web app (same origin) + mobile app (fetch)
```

- **Mobile App**: React Native + Expo (`apps/mobile`)
- **Web App**: Vite + React + maplibre-gl (`apps/web`) — also hosts the privacy
  policy, terms, and support pages required by the app stores
- **Data Pipeline**: Node.js + Puppeteer (`services/data-pipeline`); persistence layer is
  `src/lib/store.ts`, which writes the JSON tree and computes derived fields
  (latest/average score, violation categories)

Both clients import the same rules from `@dinesafe/inspection`. A score alone
does not establish a violation count. The shared inspection helpers preserve
missing counts, official totals and the severity information available from
each source. The location helpers distinguish a verified address from a
place eligible for display on the map.

## Project Structure

```
dinesafesd/
├── apps/mobile/          # React Native Expo app
├── apps/web/             # Web app + legal pages + published data files
├── packages/inspection/  # Shared types, inspection findings, score colors and map eligibility
├── services/data-pipeline/ # Data ingestion (SD DOH + Sioux Falls SWEEPS)
└── .github/workflows/    # Daily/monthly sync schedule (commits data)
```

## Getting Started

```bash
git clone https://github.com/blackhillsvinyl/dinesafesd.git
cd dinesafesd
npm install

# Web app (serves the committed data files)
npm run dev --workspace=web        # http://localhost:5173

# Mobile app
cd apps/mobile && npm start        # full map needs a dev build: npx expo run:ios

# Data pipeline (test mode: one county, live SD DOH)
cd services/data-pipeline && npm run sync:test
```

Web checks:

```bash
cd apps/web
npm test          # unit tests
npm run build     # type-check, bundle, then prerender restaurant pages, sitemap.xml, robots.txt, 404.html
npm run test:e2e  # browser suite; see docs/dinesafe-update-plan.md for the server command
```

No environment variables are required. The mobile app optionally accepts
`EXPO_PUBLIC_DATA_URL` to point at a local data server during development.

## Data Pipeline

| Job | Schedule | What it does |
|-----|----------|--------------|
| `sync:daily` | Daily 6 AM Central | SD DOH incremental (last 7 days, all 66 counties) + Sioux Falls SWEEPS |
| `sync` + SWEEPS `--all-details` | Monthly on the 1st | Full statewide backfill |

Each run records per-source status in `index.json` (powers "Data updated X ago"
in the apps) and commits changed files; the push triggers the Cloudflare Pages
deploy. Failed scheduled runs automatically open a GitHub issue.

## Data Sources

- **South Dakota DOH**: https://sddoh.safefoodinspection.com (all 66 counties)
- **City of Sioux Falls SWEEPS**: https://sweepsdata.siouxfalls.gov

## License

MIT
