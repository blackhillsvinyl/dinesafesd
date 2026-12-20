// Browser checks against a production build served the way Cloudflare Pages
// serves it. Start the server first:
//   npm run build && npx wrangler@4 pages dev dist --port 8788 --compatibility-date 2026-05-01
// then: npm run test:e2e   (BASE_URL overrides the default http://127.0.0.1:8788)
//
// Covers responsive layout at 320 / 390 / 768 / 1280 in light and dark,
// Wyoming concealed on the main site and shown only at /wy (noindex, not in
// the sitemap),
// keyboard-only map → report, search → report, critical vs unknown severity,
// empty results, save/watch persistence, HTTP statuses, and automated
// accessibility rules (axe-core). Screenshots land in e2e/screenshots/.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

const require = createRequire(import.meta.url);
const AXE = require.resolve('axe-core/axe.min.js');
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8788';
const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(here, 'screenshots');
mkdirSync(shots, { recursive: true });

const PIZZA = 'sd_doh_rapid-city-pizza-ranch-1556-luna-ave-rapid-city';
const UNKNOWN_LATEST = 'sd_doh_comfort-suites-food-1333-n-elk-vale-rapid-city';
const SWEEPS_NONE = 'sf_sweeps_715';
// Sioux Falls record whose latest inspection has an official critical mark and a score of 97
const SWEEPS_CRITICAL = 'sf_sweeps_144';
const COUNT_ONLY = process.env.COUNT_ONLY_ID ?? '';
// Wyoming state-portal records: one sitting at its town's coordinates (not
// yet located), one with a verified pin
const WY_UNLOCATED = 'wy_wda_-r-place-bar-grill-1-hays-blvd-pine-haven';
const WY_TOWN = 'Gillette';

const VIEWPORTS = [
  { name: '320', width: 320, height: 640, mobile: true },
  { name: '390', width: 390, height: 844, mobile: true },
  { name: 'tablet', width: 768, height: 1024, mobile: true },
  { name: 'desktop', width: 1280, height: 800, mobile: false },
];
const THEMES = ['light', 'dark'];

const results = [];
const axeFindings = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail: String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

async function newPage(browser, vp, theme) {
  const page = await browser.newPage();
  await page.setBypassCSP(true); // only so axe-core can be injected
  await page.setViewport({
    width: vp.width,
    height: vp.height,
    isMobile: vp.mobile,
    hasTouch: vp.mobile,
    deviceScaleFactor: 1,
  });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
  page.on('pageerror', (e) => check(`no page errors (${vp.name}/${theme})`, false, e.message));
  return page;
}

const shot = (page, name) =>
  page.screenshot({ path: path.join(shots, `${name}.jpg`), type: 'jpeg', quality: 70 });

async function waitForMap(page) {
  await page.waitForFunction(
    () => /restaurants? on the map/.test(document.querySelector('.map-status')?.textContent ?? ''),
    { timeout: 30000 }
  );
  await page.waitForFunction(() => window.__map && window.__map.loaded(), { timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll('.map-marker-btn').length > 0, {
    timeout: 30000,
  });
}

async function axe(page, label, exclude = []) {
  await page.addScriptTag({ path: AXE });
  const res = await page.evaluate(async (exclude) => {
    const ctx = exclude.length ? { exclude: exclude.map((s) => [s]) } : document;
    const r = await window.axe.run(ctx, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    });
    return r.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.slice(0, 4).map((n) => ({ target: n.target.join(' '), summary: n.failureSummary?.slice(0, 220) })),
      count: v.nodes.length,
    }));
  }, exclude);
  // WCAG 2.5.8 exempts targets whose position is essential, and names map
  // pins as the example: two restaurants that are close together on the
  // ground are close together on the map. Recorded, not counted as failures.
  const exempt = (v) => v.id === 'target-size' && v.nodes.every((n) => n.target.includes('.map-marker-btn'));
  for (const v of res) axeFindings.push({ label, exempt: exempt(v), ...v });
  const real = res.filter((v) => !exempt(v));
  const noted = res.length - real.length;
  check(
    `axe: no WCAG A/AA violations — ${label}`,
    real.length === 0,
    real.map((v) => `${v.id}×${v.count}`).join(', ') + (noted ? `${real.length ? '; ' : ''}map-marker spacing noted as exempt` : '')
  );
}

const noOverflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function layoutChecks(browser, vp, theme) {
  const tag = `${vp.name}/${theme}`;
  const page = await newPage(browser, vp, theme);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await waitForMap(page);
  // let tiles settle for the screenshot
  await page.waitForFunction(() => window.__map.areTilesLoaded(), { timeout: 30000 }).catch(() => {});

  check(`home: no horizontal overflow (${tag})`, await noOverflow(page));
  const header = await page.evaluate(() => {
    const inView = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= window.innerWidth + 0.5;
    };
    const word = document.querySelector('.brand-word');
    const items = [...document.querySelectorAll('.header .nav > *')];
    return {
      wordmark: inView(word),
      wordText: word.textContent,
      nav: items.every(inView),
      brandName: document.querySelector('.brand').getAttribute('aria-label'),
    };
  });
  check(`header: wordmark visible and unclipped (${tag})`, header.wordmark, header.wordText);
  check(`header: every nav item inside the viewport (${tag})`, header.nav);
  check(`header: home link has an accessible name (${tag})`, header.brandName === 'DineSafeSD home', header.brandName);

  const search = await page.evaluate(() => {
    const input = document.querySelector('#map-search');
    const label = document.querySelector('label[for="map-search"]');
    const cs = getComputedStyle(input);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const lr = label.getBoundingClientRect();
    return {
      label: label.textContent.trim(),
      labelVisible: lr.width > 0 && lr.height > 0,
      placeholder: input.placeholder,
      placeholderWidth: Math.ceil(ctx.measureText(input.placeholder).width),
      inputWidth: input.clientWidth,
    };
  });
  check(`map search: persistent visible label (${tag})`, search.labelVisible && search.label === 'Search', search.label);
  check(
    `map search: placeholder fits without clipping (${tag})`,
    search.placeholderWidth <= search.inputWidth,
    `"${search.placeholder}" ${search.placeholderWidth}px in ${search.inputWidth}px`
  );
  check(
    `home: introduction visible, South Dakota only (${tag})`,
    await page.evaluate(() => {
      const t = document.querySelector('.map-intro')?.textContent ?? '';
      return /South Dakota restaurant health inspections\./.test(t) && !/Wyoming/.test(t);
    })
  );
  check(`home: no Wyoming preview banner on the main site (${tag})`, !(await page.$('.scope-banner')));
  check(
    `home: labeled location action (${tag})`,
    await page.evaluate(() => [...document.querySelectorAll('.map-btn')].some((b) => b.textContent.trim() === 'Near me'))
  );
  check(
    `home: data refresh date shown apart from inspection dates (${tag})`,
    await page.evaluate(() => {
      const open = [...document.querySelectorAll('.map-btn')].find((b) => b.textContent.trim() === 'Legend');
      if (open.getAttribute('aria-expanded') !== 'true') open.click();
      return true;
    }).then(() =>
      page.waitForFunction(() => /Data refreshed .*Each restaurant shows its own inspection date/.test(document.querySelector('#map-panel-legend')?.textContent ?? ''), { timeout: 5000 }).then(() => true, () => false)
    )
  );
  const legend = await page.evaluate(() => ({
    rows: document.querySelectorAll('#map-panel-legend .legend-list li').length,
    text: document.querySelector('#map-panel-legend')?.textContent ?? '',
  }));
  // Six score rows; Wyoming's published results stay off the main site
  check(`legend: score bands and ring explanation, no Wyoming rows (${tag})`,
    legend.rows === 6 && /Rings/.test(legend.text) && !/compliance/i.test(legend.text) && !/Wyoming/.test(legend.text), `${legend.rows} rows`);
  await shot(page, `home-legend-${vp.name}-${theme}`);
  await axe(page, `home with legend (${tag})`);

  // Filters open, then typing in search: the two must never share space
  await page.evaluate(() => [...document.querySelectorAll('.map-btn')].find((b) => /^Filters/.test(b.textContent.trim())).click());
  await page.waitForSelector('#map-panel-filters');
  const pressed = await page.evaluate(() => {
    const chips = [...document.querySelectorAll('#map-panel-filters .filter-chip[aria-pressed]')];
    return { n: chips.length, any: chips.find((c) => c.textContent.trim() === 'Any')?.getAttribute('aria-pressed') };
  });
  check(`filters: chips expose selected state (${tag})`, pressed.n >= 14 && pressed.any === 'true', `${pressed.n} chips, Any=${pressed.any}`);
  const filterPanel = await page.$eval('#map-panel-filters', (e) => e.textContent);
  check(`filters: no Wyoming-only filter or note on the main site (${tag})`, !/out of compliance/i.test(filterPanel) && !/Wyoming/.test(filterPanel));
  await shot(page, `home-filters-${vp.name}-${theme}`);
  await axe(page, `home with filters (${tag})`);
  const before = await page.$eval('.map-status', (e) => e.textContent);
  await page.evaluate(() => [...document.querySelectorAll('#map-panel-filters .filter-chip')].find((c) => c.textContent.trim() === '95+').click());
  await page.waitForFunction((b) => document.querySelector('.map-status').textContent !== b, {}, before);
  const after = await page.$eval('.map-status', (e) => `${e.getAttribute('role')}: ${e.textContent}`);
  check(`filters: result count announced via live status (${tag})`, /^status: .*\(filtered\)/.test(after), after);
  await page.evaluate(() => [...document.querySelectorAll('#map-panel-filters .filter-chip')].find((c) => c.textContent.trim() === 'Reset filters').click());

  await page.click('#map-search');
  await page.type('#map-search', 'rapid');
  await page.waitForSelector('#cs-listbox:not([hidden]) [role="option"]');
  const overlap = await page.evaluate(() => {
    const list = document.querySelector('#cs-listbox').getBoundingClientRect();
    const hit = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      return !(r.right <= list.left || r.left >= list.right || r.bottom <= list.top || r.top >= list.bottom);
    };
    return {
      panelOpen: !!document.querySelector('.map-panel'),
      actions: hit(document.querySelector('.map-actions')),
      options: document.querySelectorAll('#cs-listbox [role="option"]').length,
      expanded: document.querySelector('#map-search').getAttribute('aria-expanded'),
    };
  });
  check(
    `search suggestions never overlap filters (${tag})`,
    !overlap.panelOpen && !overlap.actions && overlap.options > 0 && overlap.expanded === 'true',
    JSON.stringify(overlap)
  );
  await shot(page, `home-suggestions-${vp.name}-${theme}`);
  await page.keyboard.press('Escape');

  // Map search no-match recovery
  await page.type('#map-search', 'zzzzqqq');
  await page.waitForSelector('.cs-empty');
  check(`map search: no-match message with a way forward (${tag})`, await page.$eval('.cs-empty', (e) => /open full search/.test(e.textContent)));
  await page.keyboard.press('Escape');

  // Report page
  for (const [id, kind] of [[SWEEPS_CRITICAL, 'critical'], [PIZZA, 'portal']]) {
    await page.goto(`${BASE}/r/${id}`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.save-btn');
    check(`report (${kind}): no horizontal overflow (${tag})`, await noOverflow(page));
    await shot(page, `report-${kind}-${vp.name}-${theme}`);
    if (vp.name === '390' || vp.name === 'desktop') {
      await page.screenshot({ path: path.join(shots, `report-${kind}-full-${vp.name}-${theme}.jpg`), type: 'jpeg', quality: 70, fullPage: true });
    }
    await axe(page, `report, ${kind} (${tag})`);
  }

  // Search with results, Latest
  await page.goto(`${BASE}/search?q=pizza+ranch`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.result-card');
  check(`search: no horizontal overflow (${tag})`, await noOverflow(page));
  await page.evaluate(() => document.querySelector('[aria-controls="more-filters"]').click());
  await page.waitForSelector('#more-filters');
  await shot(page, `search-${vp.name}-${theme}`);
  await axe(page, `search results (${tag})`);
  await page.goto(`${BASE}/latest`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.result-card');
  check(`latest: no horizontal overflow (${tag})`, await noOverflow(page));
  await shot(page, `latest-${vp.name}-${theme}`);
  await axe(page, `latest (${tag})`);
  await page.close();
}

async function httpChecks() {
  const get = async (p) => {
    const r = await fetch(BASE + p, { redirect: 'manual' });
    return { status: r.status, type: r.headers.get('content-type') ?? '', body: await r.text() };
  };
  const robots = await get('/robots.txt');
  check('http: /robots.txt is text/plain 200 with Sitemap line', robots.status === 200 && /text\/plain/.test(robots.type) && /Sitemap: https:\/\/dinesafesd\.com\/sitemap\.xml/.test(robots.body), `${robots.status} ${robots.type}`);
  const sm = await get('/sitemap.xml');
  check('http: /sitemap.xml is XML 200', sm.status === 200 && /xml/.test(sm.type) && sm.body.startsWith('<?xml'), `${sm.status} ${sm.type}, ${(sm.body.match(/<url>/g) ?? []).length} URLs`);
  check('http: sitemap lists the example restaurant', sm.body.includes(`https://dinesafesd.com/r/${PIZZA}</loc>`));
  const r = await get(`/r/${PIZZA}`);
  check('http: restaurant page 200', r.status === 200, r.status);
  check('initial HTML: unique title', /<title>RAPID CITY PIZZA RANCH — Rapid City, SD health inspections \| DineSafeSD<\/title>/.test(r.body));
  check('initial HTML: canonical', r.body.includes(`<link rel="canonical" href="https://dinesafesd.com/r/${PIZZA}" />`));
  check('initial HTML: Open Graph title/description/url', /og:title/.test(r.body) && /og:description/.test(r.body) && /og:url/.test(r.body));
  check('initial HTML: report content without JavaScript', /<h1>RAPID CITY PIZZA RANCH<\/h1>/.test(r.body) && /The state portal does not publish a severity for them/.test(r.body) && /July 20, 2026/.test(r.body));
  const rc = await get(`/r/${SWEEPS_CRITICAL}`);
  check('initial HTML: official critical warning without JavaScript', /Critical violations recorded on this inspection/.test(rc.body));
  check('initial HTML: structured data has no rating/review', /application\/ld\+json/.test(r.body) && !/"(aggregateRating|review|ratingValue)"/i.test(r.body));
  const home = await get('/');
  check('initial HTML: homepage has intro text and canonical', /South Dakota restaurant health inspections/.test(home.body.split('<body>')[1] ?? '') && /rel="canonical" href="https:\/\/dinesafesd\.com\/"/.test(home.body));
  check('initial HTML: homepage title is South Dakota only', /<title>DineSafeSD — South Dakota Restaurant Health Inspections<\/title>/.test(home.body));
  for (const p of ['/search', '/latest', '/about', '/privacy', '/terms', '/support']) {
    const x = await get(p);
    check(`http: ${p} direct load 200 with its own title`, x.status === 200 && !/<title>DineSafeSD — South Dakota Restaurant Health Inspections<\/title>/.test(x.body), x.status);
  }
  for (const p of ['/', '/search', '/latest', '/about', '/privacy', '/terms', '/support']) {
    const x = await get(p);
    check(`initial HTML: ${p} has no Wyoming copy and no link to /wy`, !/Wyoming/.test(x.body) && !/href="\/wy/.test(x.body) && !/noindex/.test(x.body));
  }
  const manifest = await get('/site.webmanifest');
  check('http: manifest describes South Dakota only', !/Wyoming/.test(manifest.body), manifest.body.match(/"description": "[^"]*"/)?.[0]);

  // Wyoming preview: served, never indexed, never in the sitemap
  for (const p of ['/wy', '/wy/search', '/wy/latest']) {
    const x = await get(p);
    check(`http: ${p} direct load 200 with its own title`, x.status === 200 && /<title>[^<]*Wyoming[^<]*<\/title>/.test(x.body), x.status);
    check(`initial HTML: ${p} is noindex with no canonical`, /<meta name="robots" content="noindex" \/>/.test(x.body) && !/rel="canonical"/.test(x.body));
    check(`initial HTML: ${p} carries the preview banner and links within /wy`, /Preview of Wyoming coverage\./.test(x.body) && /href="\/wy\/search"/.test(x.body) && /href="\/wy\/latest"/.test(x.body));
  }
  const wyDetail = await get(`/r/${WY_UNLOCATED}`);
  check('http: Wyoming restaurant page 200', wyDetail.status === 200, wyDetail.status);
  check('initial HTML: Wyoming restaurant page is noindex with no canonical', /<meta name="robots" content="noindex" \/>/.test(wyDetail.body) && !/rel="canonical"/.test(wyDetail.body));
  check('initial HTML: Wyoming restaurant page nav stays inside /wy', /<a href="\/wy">Map<\/a>/.test(wyDetail.body) && /<a href="\/wy\/search">Search<\/a>/.test(wyDetail.body));
  check('initial HTML: South Dakota restaurant page is indexable', !/noindex/.test(r.body));
  check('sitemap: no /wy pages', !/dinesafesd\.com\/wy/.test(sm.body));
  check('sitemap: no Wyoming restaurant ids', !/wy_/.test(sm.body), `${(sm.body.match(/wy_/g) ?? []).length} wy_ entries`);
  check('sitemap: South Dakota pages unchanged', sm.body.includes('<loc>https://dinesafesd.com/</loc>') && sm.body.includes('<loc>https://dinesafesd.com/search</loc>') && sm.body.includes(`/r/${SWEEPS_NONE}</loc>`));
  const missing = await get('/r/this-restaurant-does-not-exist');
  check('http: unknown restaurant returns 404', missing.status === 404, missing.status);
  check('http: 404 page is noindex', /name="robots" content="noindex"/.test(missing.body));
  const junk = await get('/no/such/page');
  check('http: unknown path returns 404', junk.status === 404, junk.status);
  const nodata = await get('/data/r/nope.json');
  check('http: missing data file returns 404', nodata.status === 404, nodata.status);
}

/** Await with a label, so a timeout says which step stalled. */
async function step(label, promise) {
  try {
    return await promise;
  } catch (e) {
    throw new Error(`${label}: ${e.message}`);
  }
}

async function describeFocus(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { what: 'body' };
    const cs = getComputedStyle(el);
    const ring =
      (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) ||
      // the map search draws its ring on the field wrapper
      (el.id === 'map-search' && getComputedStyle(el.closest('.cs-field')).outlineStyle !== 'none');
    return {
      what:
        (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.tagName)
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 60),
      cls: el.className?.toString().slice(0, 40) ?? '',
      marker: el.classList.contains('map-marker-btn'),
      ring,
    };
  });
}

async function keyboardFlow(browser) {
  const vp = VIEWPORTS[3];
  const page = await newPage(browser, vp, 'light');
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await waitForMap(page);
  await page.waitForFunction(() => document.querySelector('.map-marker-btn[tabindex="0"]'), { timeout: 20000 });

  const markers = await page.evaluate(() => {
    const all = [...document.querySelectorAll('.map-marker-btn')];
    return {
      total: all.length,
      tabbable: all.filter((m) => m.tabIndex === 0).length,
      generic: all.filter((m) => /^map marker$/i.test(m.getAttribute('aria-label') ?? '')).length,
      unnamed: all.filter((m) => !m.getAttribute('aria-label')).length,
      roles: all.every((m) => m.getAttribute('role') === 'button'),
      sample: all.slice(0, 3).map((m) => m.getAttribute('aria-label')),
    };
  });
  check('markers: each has a specific accessible name and button role', markers.generic === 0 && markers.unnamed === 0 && markers.roles && markers.total > 0, `${markers.total} markers, e.g. ${markers.sample.join(' | ')}`);
  check('markers: exactly one tab stop for the whole set', markers.tabbable === 1, `${markers.tabbable} of ${markers.total} tabbable`);

  // Tab from the top of the page until a marker takes focus
  const order = [];
  let reached = false;
  let ringless = [];
  for (let i = 0; i < 30 && !reached; i++) {
    await page.keyboard.press('Tab');
    const f = await describeFocus(page);
    order.push(f.what);
    if (!f.ring) ringless.push(f.what);
    reached = f.marker;
  }
  check('keyboard: Tab reaches a map marker', reached, order.join(' → '));
  check('keyboard: every stop on the way shows a focus indicator', ringless.length === 0, ringless.join(', '));
  check(
    'keyboard: search, filters, location, legend and list come before the map',
    ['Search', 'Filters', 'Near me', 'Legend', 'List'].every((w) => order.some((o) => o.startsWith(w) || o.includes(w))),
    ''
  );
  await shot(page, 'keyboard-marker-focus-desktop-light');

  const first = await describeFocus(page);
  await page.keyboard.press('ArrowRight');
  const second = await describeFocus(page);
  check('keyboard: arrow keys move between markers', second.marker && second.what !== first.what, `${first.what} → ${second.what}`);

  // Drill in with Enter until a restaurant card opens
  let opened = false;
  const zooms = [];
  for (let i = 0; i < 14 && !opened; i++) {
    const zoomBefore = await page.evaluate(() => window.__map.getZoom());
    await page.keyboard.press('Enter');
    await page
      .waitForFunction(
        (z) => document.querySelector('.quickview') || (Math.abs(window.__map.getZoom() - z) > 0.05 && !window.__map.isMoving()),
        { timeout: 15000 },
        zoomBefore
      )
      .catch(() => {});
    opened = !!(await page.$('.quickview'));
    if (!opened) {
      // wait for the map to settle and hand focus to a marker in the new view
      await page.waitForFunction(() => window.__map.loaded() && !window.__map.isMoving(), { timeout: 15000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 400));
      await page.waitForFunction(() => document.activeElement?.classList.contains('map-marker-btn'), { timeout: 15000 }).catch(() => {});
      zooms.push((await page.evaluate(() => window.__map.getZoom())).toFixed(1));
      const f = await describeFocus(page);
      if (!f.marker) break;
    }
  }
  check('keyboard: Enter on markers drills down to a restaurant card', opened, `zoom steps ${zooms.join(', ')}`);
  if (opened && (await page.$('.stack-picker'))) {
    // a same-address group: pick the first row
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.quickview:not(.stack-picker)');
  }
  await step('focus into card', page.waitForFunction(() => document.querySelector('.quickview')?.contains(document.activeElement)));
  check('quick view: focus moves into the card', true);
  await shot(page, 'keyboard-quickview-desktop-light');
  const name = await page.$eval('#qv-name', (e) => e.textContent.trim());

  // Escape closes and focus returns to the map
  await page.keyboard.press('Escape');
  await step('card closes on Escape', page.waitForFunction(() => !document.querySelector('.quickview')));
  await step('focus leaves the page body after the card closes', page.waitForFunction(() => document.activeElement && document.activeElement !== document.body, { timeout: 5000 })).catch(() => {});
  const back = await describeFocus(page);
  check('quick view: Escape closes and returns focus to the map', back.marker || /Map of South Dakota restaurants/.test(back.what), back.what);

  // Reopen and follow the report link by keyboard
  if (back.marker) await page.keyboard.press('Enter');
  else {
    await page.evaluate(() => document.querySelector('.dot-proxy')?.focus());
    await page.keyboard.press('Enter');
  }
  await step('card reopens', page.waitForSelector('.quickview .qv-cta'));
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(() => document.activeElement?.classList.contains('qv-cta'))) break;
  }
  await page.keyboard.press('Enter');
  await step('report opens from card link', page.waitForFunction(() => location.pathname.startsWith('/r/')));
  await step('report renders', page.waitForSelector('article.report h1'));
  const h1 = await page.$eval('article.report h1', (e) => e.textContent.trim());
  check('keyboard: map → report without a pointer', !!h1, `${name} → ${h1}`);
  check('navigation: focus moves into the new page', await page.evaluate(() => document.activeElement?.id === 'main' || document.querySelector('#main').contains(document.activeElement)));

  // Text alternative to the map
  await page.goBack();
  await step('map after Back', waitForMap(page));
  await page.evaluate(() => document.querySelector('.qv-close')?.click());
  await page.evaluate(() => [...document.querySelectorAll('.map-btn')].find((b) => b.textContent.trim() === 'List').click());
  await page.waitForSelector('#map-panel-list .view-list li');
  const list = await page.evaluate(() => ({
    heading: document.querySelector('#map-panel-list .mf-label').textContent.trim(),
    rows: document.querySelectorAll('#map-panel-list .view-list li').length,
  }));
  check('text alternative: list of restaurants in the current view', list.rows > 0, `${list.heading}; ${list.rows} rows shown`);
  // The list pages instead of cutting off: zoom out so there are more than one page
  await page.evaluate(() => window.__map.jumpTo({ center: [-100, 44.4], zoom: 6.4 }));
  await page.waitForFunction(() => /^[\d,]{4,} restaurants in this view/.test(document.querySelector('#map-panel-list .mf-label')?.textContent.trim() ?? ''));
  const before = await page.$$eval('#map-panel-list .view-list li', (l) => l.length);
  const moreLabel = await page.evaluate(() => {
    const b = [...document.querySelectorAll('#map-panel-list .panel-foot button')].find((x) => /^Show \d+ more/.test(x.textContent.trim()));
    b?.click();
    return b?.textContent.trim() ?? '';
  });
  await page.waitForFunction((n) => document.querySelectorAll('#map-panel-list .view-list li').length > n, {}, before);
  const after = await page.$$eval('#map-panel-list .view-list li', (l) => l.length);
  const shownNote = await page.evaluate(() => [...document.querySelectorAll('#map-panel-list .legend-note')].map((n) => n.textContent.replace(/\s+/g, ' ').trim()).join(' '));
  check('list: “Show more” extends the list instead of truncating it', before === 50 && after === 100 && /Showing 100 of [\d,]+/.test(shownNote), `${moreLabel}; ${before} → ${after}; ${shownNote}`);
  await shot(page, 'list-more-desktop-light');
  await shot(page, 'list-panel-desktop-light');
  await page.focus('#map-panel-list .view-list button');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.quickview');
  await page.waitForFunction(() => document.querySelector('.quickview')?.contains(document.activeElement));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.quickview'));
  await page.waitForFunction(() => document.activeElement && document.activeElement !== document.body, { timeout: 5000 }).catch(() => {});
  const listBack = await describeFocus(page);
  check('text alternative: closing the card restores focus to the List button', listBack.what === 'List', listBack.what);

  // Panel dismissal
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.id === 'view-results');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement?.textContent === 'List');
  check('desktop sidebar: Escape returns focus to List', (await describeFocus(page)).what === 'List');

  // Reported from the live site: "social" must surface THE SOCIAL HOUSE, and a
  // long match list must say there is more instead of silently cutting off
  await page.focus('#map-search');
  await page.keyboard.type('social');
  await page.waitForSelector('#cs-listbox [role="option"]');
  const social = await page.$$eval('#cs-listbox [role="option"]', (o) => o.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  check('map search: "social" shows THE SOCIAL HOUSE in Rapid City', social.some((t) => /THE SOCIAL HOUSE.*Rapid City/.test(t)), social.join(' | '));
  await page.keyboard.press('Escape');
  await page.keyboard.type('pizza');
  await page.waitForSelector('#cs-listbox .cs-more');
  const more = await page.$eval('#cs-listbox .cs-more', (e) => e.textContent.replace(/\s+/g, ' ').trim());
  check('map search: a long list says how many match and links to all of them', /^See all \d+ matching restaurants/.test(more), more);
  await page.click('#cs-listbox .cs-more');
  await page.waitForFunction(() => location.pathname === '/search' && new URLSearchParams(location.search).get('q') === 'pizza');
  await page.waitForSelector('.result-card');
  check('map search: "see all" opens full search with the same words', /restaurants? found|Showing/.test(await page.$eval('.result-count', (e) => e.textContent)));
  await page.goBack();
  await waitForMap(page);

  // Combobox keyboard use
  await page.focus('#map-search');
  await page.keyboard.type('pizza ranch rapid');
  await page.waitForSelector('#cs-listbox [role="option"]');
  await page.keyboard.press('ArrowDown');
  const combo = await page.evaluate(() => {
    const i = document.querySelector('#map-search');
    const a = document.getElementById(i.getAttribute('aria-activedescendant') ?? '');
    return { role: i.getAttribute('role'), active: a?.textContent.trim(), selected: a?.getAttribute('aria-selected') };
  });
  check('map search: combobox with arrow-key selection', combo.role === 'combobox' && combo.selected === 'true', JSON.stringify(combo));
  await page.keyboard.press('Enter');
  await page.waitForSelector('.quickview');
  check('map search → card', /PIZZA RANCH/i.test(await page.$eval('#qv-name', (e) => e.textContent)));
  const qv = await page.$eval('.quickview', (e) => e.textContent);
  check('map card: portal citations are not presented as critical', !/critical/i.test(qv) && /Violations found:/.test(qv), qv.slice(0, 140));
  await page.keyboard.press('Escape');
  await page.focus('#map-search');
  await page.keyboard.type('get n go 6201');
  await page.waitForSelector('#cs-listbox [role="option"]');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /GET N GO #11/.test(document.querySelector('#qv-name')?.textContent ?? ''));
  const qvc = await page.$eval('.quickview', (e) => e.textContent);
  check('map card: official critical status shown with a high score', /Critical violations found on latest inspection/.test(qvc) && /97/.test(qvc), qvc.slice(0, 140));
  await shot(page, 'quickview-official-critical-desktop-light');
  const filterNote = await page.evaluate(() => {
    [...document.querySelectorAll('.map-btn')].find((b) => /^Filters/.test(b.textContent.trim())).click();
    return new Promise((r) => setTimeout(() => r(document.querySelector('#map-panel-filters')?.textContent ?? ''), 200));
  });
  check('filters: critical filter says which records carry official marks', /Only Sioux Falls reports and South Dakota scoresheets mark violations critical/.test(filterNote));
  await page.close();
}

async function contentFlows(browser) {
  const page = await newPage(browser, VIEWPORTS[1], 'light');

  // search → report
  await page.goto(BASE + '/search', { waitUntil: 'networkidle0' });
  const label = await page.evaluate(() => document.querySelector('.search-input').closest('label')?.querySelector('.field-label')?.textContent);
  check('search page: persistent visible label on the input', label === 'Name, address, or ZIP', label);
  await page.type('.search-input', 'pizza ranch rapid');
  await page.waitForSelector('.result-card');
  const count = await page.$eval('.result-count', (e) => `${e.getAttribute('role')}: ${e.textContent}`);
  check('search: result count announced', /^status: \d+ restaurants? found\./.test(count), count);
  const trend = await page.evaluate(() => {
    const c = [...document.querySelectorAll('.result-card')].find((x) => /1556 Luna/.test(x.textContent))?.querySelector('.trend-cue');
    return c ? { text: c.querySelector('.trend-delta').textContent.trim(), sr: c.querySelector('.sr-only').textContent, color: getComputedStyle(c.querySelector('polyline')).stroke } : null;
  });
  check('trend: a small drop from a high score is stated as a number, in neutral ink', trend && /^▼\s*2 pts$/.test(trend.text) && /Score down 2 points from the previous inspection, 100 to 98\./.test(trend.sr) && !/rgb\(220, 38, 38\)/.test(trend.color), JSON.stringify(trend));
  const card = await page.evaluate(() => {
    const c = [...document.querySelectorAll('.result-card')].find((x) => /1556 Luna/.test(x.textContent));
    c?.click();
    return c?.textContent ?? '';
  });
  check('search card: findings and inspection date in text, no unverified critical flag', /2 violations recorded/.test(card) && !/critical/i.test(card) && /Inspected Jul 20, 2026/.test(card), card.slice(0, 120));
  await page.waitForFunction(() => location.pathname.startsWith('/r/'));
  await page.waitForSelector('article.report');
  const rep = await page.evaluate(() => ({
    title: document.title,
    canonical: document.querySelector('link[rel="canonical"]')?.href,
    text: document.querySelector('article.report').innerText,
    summary: document.querySelector('.latest-summary').innerText,
    sev: [...document.querySelectorAll('.inspection-card')][0]
      ? [...[...document.querySelectorAll('.inspection-card')][0].querySelectorAll('.violation')].map((v) => v.querySelector('.violation-meta').innerText.replace(/\s+/g, ' '))
      : [],
    dateSize: parseFloat(getComputedStyle(document.querySelector('.latest-date')).fontSize),
  }));
  check('search → report', /RAPID CITY PIZZA RANCH/.test(rep.text));
  check('report: SPA navigation updates title and canonical', /^RAPID CITY PIZZA RANCH — Rapid City, SD/.test(rep.title) && rep.canonical?.endsWith(`/r/${PIZZA}`), rep.title);
  check('report (portal citations): matches the card — no critical warning', /2 violations recorded on this inspection\. The state portal does not publish a severity for them\./.test(rep.summary) && !/critical/i.test(rep.summary.replace(/How severity is labeled/, '')), rep.summary.replace(/\n/g, ' | ').slice(0, 220));
  check('report (portal citations): each violation says severity is not published', rep.sev.length === 2 && rep.sev.every((x) => /^Severity not published state portal citation Code 44:02:07:/.test(x)), rep.sev.join(' || '));
  check('report: explains why portal citations carry no severity', /does not publish a severity, and the rule itself does not rank its sections/.test(rep.text));
  check('report: inspection date prominent', /LATEST INSPECTION\s+July 20, 2026/i.test(rep.text) && rep.dateSize >= 20, `${rep.dateSize}px`);
  check('report: refresh date distinguished from inspection date', /Dates shown are when the inspector visited\. DineSafeSD last refreshed its copy of the official data on/.test(rep.text));
  check('report: official scoresheet criticals labeled as such', /Critical\s+per state scoresheet\s+Code 30/.test(rep.text.replace(/\n/g, ' ')));
  const src = await page.evaluate(() => ({
    href: [...document.querySelectorAll('article.report a')].find((a) => /public inspection search/.test(a.textContent))?.href,
    copy: !!document.querySelector('.copy-btn'),
    steps: document.querySelector('.source-steps')?.innerText ?? '',
  }));
  check('report (state): portal link goes to the public search, with copy-name and steps', /publicinspectionsearch\.aspx$/.test(src.href ?? '') && src.copy && /Establishment Name/.test(src.steps), src.href);
  const ctx = browser.defaultBrowserContext();
  await ctx.overridePermissions(BASE, ['clipboard-read', 'clipboard-write']);
  await page.bringToFront();
  await page.click('.copy-btn');
  await step('copy status appears', page.waitForFunction(() => document.querySelector('.copy-status').textContent.trim().length > 0));
  const copyStatus = await page.$eval('.copy-status', (e) => `${e.getAttribute('role')}: ${e.textContent.trim()}`);
  check('report: copy-name gives visible, announced feedback', copyStatus === 'status: Copied.', copyStatus);
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => `unreadable (${e.message})`);
  check('report: copy-name puts the exact name on the clipboard', clip === 'RAPID CITY PIZZA RANCH', clip);

  // Official critical mark: card and report agree, with a high score
  await page.goto(`${BASE}/search?q=get+n+go+6201`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.result-card');
  const critCard = await page.$eval('.result-card', (e) => e.textContent);
  check('search card: official critical status in text', /Critical violation on latest inspection/.test(critCard) && /GET N GO #11/.test(critCard), critCard.slice(0, 120));
  await page.click('.result-card');
  await page.waitForSelector('article.report');
  const crit = await page.evaluate(() => ({
    summary: document.querySelector('.latest-summary').innerText,
    sev: [...document.querySelector('.inspection-card').querySelectorAll('.violation-meta')].map((m) => m.innerText.replace(/\s+/g, ' ')),
    score: document.querySelector('.detail-score-label').textContent,
  }));
  check('report: written critical warning matches the card', /Critical violations recorded on this inspection\./.test(crit.summary), crit.score);
  check('report: explains high score with critical findings', /A high score can still include a critical violation/.test(crit.summary) && /97 out of 100/.test(crit.score));
  check('report: says the critical label is the official mark', /“Critical” is the mark on the official report\./.test(crit.summary));
  check('report: severity in text beside each violation', crit.sev.length > 0 && crit.sev.some((x) => /^Critical per city report Code \d+/.test(x)) && crit.sev.every((x) => /^(Critical|Non-critical) per city report/.test(x)), crit.sev.join(' || '));
  await page.goBack();
  await page.waitForSelector('.result-card');
  await page.goBack();
  await page.waitForSelector('article.report');

  // Back restores the search
  await page.goBack();
  await page.waitForSelector('.result-card');
  check('search: Back from a report restores the query', (await page.$eval('.search-input', (e) => e.value)) === 'pizza ranch rapid');

  // save / watch
  await page.goto(`${BASE}/r/${PIZZA}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.save-btn');
  const help = await page.$eval('.save-help', (e) => e.textContent);
  check('save/watch: visible explanation, device-only, no notifications implied', /stored only in this browser on this device/.test(help) && /no emails or notifications are sent/.test(help));
  const labels = await page.$$eval('.save-btn', (b) => b.map((x) => `${x.textContent.trim()}:${x.getAttribute('aria-pressed')}`));
  check('save/watch: visible text labels with pressed state', labels.join(',') === 'Save:false,Watch:false', labels.join(','));
  await page.click('.save-btn:not(.watch)');
  const s1 = await page.$eval('.save-status', (e) => `${e.getAttribute('role')}: ${e.textContent}`);
  check('save: visible, announced feedback', /^status: Saved to Favorites on this device/.test(s1), s1);
  await page.click('.save-btn.watch');
  const s2 = await page.$eval('.save-status', (e) => e.textContent);
  check('watch: explains the “New report” badge and that nothing is sent', /“New report” badge will appear/.test(s2) && /No emails or notifications/.test(s2), s2);
  await shot(page, 'report-saved-390-light');
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.save-btn');
  const persisted = await page.$$eval('.save-btn', (b) => b.map((x) => x.getAttribute('aria-pressed')).join(','));
  check('save/watch: persists across reload', persisted === 'true,true', persisted);
  await page.goto(BASE + '/search', { waitUntil: 'networkidle0' });
  await page.click('[aria-controls="more-filters"]');
  await page.evaluate(() => [...document.querySelectorAll('#more-filters .filter-chip')].find((c) => /Favorites \(1\)/.test(c.textContent)).click());
  await page.waitForSelector('.result-card');
  check('save: favorite appears under Search → Favorites', /RAPID CITY PIZZA RANCH/.test(await page.$eval('.result-list', (e) => e.textContent)));
  const active = await page.$eval('.active-filters', (e) => e.innerText);
  await page.click('[aria-controls="more-filters"]');
  check('search: active filter stays visible when More filters is closed', /Favorites/.test(active) && !(await page.$('#more-filters')) && !!(await page.$('.active-filters .removable')));
  // a newer inspection than the one seen → badge
  await page.evaluate((id) => {
    const w = JSON.parse(localStorage.getItem('dinesafe:watches'));
    w[id] = '2026-01-01';
    localStorage.setItem('dinesafe:watches', JSON.stringify(w));
  }, PIZZA);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.type('.search-input', 'pizza ranch rapid');
  await page.waitForSelector('.result-card');
  check('watch: “New report” badge appears when a newer inspection exists', /New report/.test(await page.$eval('.result-list', (e) => e.textContent)));
  await shot(page, 'search-new-report-390-light');

  // empty results + recovery
  await page.goto(`${BASE}/search?q=zzzzqqq&city=rapid+city`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.empty-state');
  const empty = await page.$eval('.empty-state', (e) => e.innerText);
  check('empty results: explains what was searched and offers actions', /No restaurants match “zzzzqqq” with City: Rapid City/.test(empty) && /Search all cities/.test(empty) && /Clear search text/.test(empty) && /Browse the map/.test(empty), empty.replace(/\n/g, ' | '));
  await shot(page, 'search-empty-390-light');
  await page.evaluate(() => [...document.querySelectorAll('.empty-actions .filter-chip')].find((c) => c.textContent.trim() === 'Clear search text').click());
  await page.waitForSelector('.result-card');
  check('empty results: recovery action returns results', /found|Showing/.test(await page.$eval('.result-count', (e) => e.textContent)));

  // critical vs unknown vs none
  await page.goto(`${BASE}/r/${UNKNOWN_LATEST}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('article.report');
  const unk = await page.$eval('.latest-summary', (e) => e.innerText);
  check('unknown: missing violation data is not described as clean', /Violation details are not available for this inspection\./.test(unk) && !/No violations/.test(unk) && !/critical/i.test(unk), unk.replace(/\n/g, ' | ').slice(0, 200));
  await shot(page, 'report-unknown-390-light');
  if (COUNT_ONLY) {
    await page.goto(`${BASE}/r/${COUNT_ONLY}`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('article.report');
    const co = await page.$eval('article.report', (e) => e.innerText);
    check('unknown: count-only inspections say severity is unknown', /Itemized details are not published, so severity is unknown\./.test(co));
  }
  await page.goto(`${BASE}/r/${SWEEPS_NONE}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('article.report');
  const sw = await page.evaluate(() => ({
    summary: document.querySelector('.latest-summary').innerText,
    page: document.querySelector('article.report').innerText,
    link: [...document.querySelectorAll('article.report a')].find((a) => /official record/.test(a.textContent))?.href,
  }));
  check('none recorded (Sioux Falls): stated, and says it is read from the score', /No violations are listed on the city’s report for this inspection, which scored 100\./.test(sw.summary) && /we read that as none, because the score is 100 minus the points deducted/.test(sw.page), sw.summary.replace(/\n/g, ' | ').slice(0, 160));
  check('source: Sioux Falls record deep link', sw.link === 'https://sweepsdata.siouxfalls.gov/Restaurant_Detail.aspx?SiteID=715&FacType=16F&inv=1', sw.link);

  // Latest: wording and city filter
  await page.goto(BASE + '/latest', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.result-card');
  const latest = await page.$eval('.page', (e) => e.innerText);
  check('latest: no “Clean” wording', !/\bClean\b/.test(latest.replace(/Cleanliness/g, '')));
  check('latest: factual wording present', /No violations recorded|violations? recorded|Violation details not available|Critical violation on latest inspection/.test(latest));
  check('latest: states refresh date separately from inspection dates', /grouped by the date of the inspection/.test(latest) && /last refreshed its data on/.test(latest) && /INSPECTED /i.test(latest));
  const sel = await page.evaluate(() => {
    const s = document.querySelector('.field-row select');
    return { label: s.closest('label')?.querySelector('.field-label')?.textContent, options: s.options.length };
  });
  check('latest: labeled city filter', sel.label === 'City' && sel.options > 50, `${sel.options} options`);
  await page.select('.field-row select', 'rapid city');
  await page.waitForFunction(() => new URLSearchParams(location.search).get('city') === 'rapid city');
  const cityOnly = await page.evaluate(() => ({
    all: [...document.querySelectorAll('.result-addr')].every((a) => /Rapid City, SD$/i.test(a.textContent.trim())),
    n: document.querySelectorAll('.result-card').length,
    status: document.querySelector('.result-count').textContent,
  }));
  check('latest: city filter limits the feed and is announced', cityOnly.all && cityOnly.n > 0 && /in Rapid City/.test(cityOnly.status), `${cityOnly.n} cards; ${cityOnly.status}`);
  await shot(page, 'latest-city-390-light');
  // score-tier filter on top of the city
  const tierSel = await page.evaluate(() => {
    const s = [...document.querySelectorAll('.field-row select')][1];
    return { label: s.closest('label').querySelector('.field-label').textContent, options: [...s.options].map((o) => o.textContent) };
  });
  check('latest: labeled score filter with the legend’s bands', tierSel.label === 'Latest score' && tierSel.options.join('|') === 'Any score|96–100|90–95|83–89|76–82|Below 76|No score published', tierSel.options.join('|'));
  await page.select('.field-row label:nth-of-type(2) select', 't3');
  await page.waitForFunction(() => new URLSearchParams(location.search).get('score') === 't3' && /scoring 83–89 in Rapid City/.test(document.querySelector('.result-count').textContent));
  const tiered = await page.evaluate(() => ({
    scores: [...document.querySelectorAll('.score-pill')].map((p) => parseInt(p.textContent, 10)),
    cities: [...document.querySelectorAll('.result-addr')].every((a) => /Rapid City, SD$/i.test(a.textContent.trim())),
    status: document.querySelector('.result-count').textContent,
  }));
  check('latest: score filter keeps only that band, within the chosen city', tiered.scores.length > 0 && tiered.scores.every((n) => n >= 83 && n <= 89) && tiered.cities, `${tiered.scores.length} cards, scores ${Math.min(...tiered.scores)}–${Math.max(...tiered.scores)}; ${tiered.status}`);
  await shot(page, 'latest-city-score-390-light');
  await page.select('.field-row label:nth-of-type(2) select', '');
  await page.waitForFunction(() => !new URLSearchParams(location.search).get('score'));

  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.result-card');
  check('latest: city filter survives refresh', (await page.$eval('.field-row select', (s) => s.value)) === 'rapid city');

  // missing restaurant in the app
  await page.goto(`${BASE}/r/this-restaurant-does-not-exist`, { waitUntil: 'domcontentloaded' });
  await step('not-found UI', page.waitForFunction(() => document.querySelector('.page h1')?.textContent === 'Restaurant not found'));
  const nf = await page.evaluate(() => ({ h1: document.querySelector('.page h1').textContent, title: document.title, robots: document.querySelector('meta[name="robots"]')?.content }));
  check('missing restaurant: clear message, not-found title, noindex', nf.h1 === 'Restaurant not found' && /not found/i.test(nf.title) && nf.robots === 'noindex', JSON.stringify(nf));

  // R6: source count and itemized rows disagree → both are stated
  await page.goto(`${BASE}/r/sd_doh_2nd-street-diner-610-s-washington-madison`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('article.report');
  const split = await page.evaluate(() =>
    [...document.querySelectorAll('.inspection-card')].map((c) => c.querySelector('.inspection-findings').textContent).find((t) => /counts 5 violations/.test(t)) ?? ''
  );
  check('report: states the official count and the itemized rows when they differ', /The official record counts 5 violations for this inspection and itemizes 4/.test(split), split);

  // R8: every Search filter and the sort survive Back and refresh
  await page.goto(`${BASE}/search?q=pizza+ranch&city=rapid+city`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.result-card');
  await page.click('[aria-controls="more-filters"]');
  await page.evaluate(() => [...document.querySelectorAll('#more-filters .filter-chip')].find((c) => c.textContent.trim() === '95+').click());
  await page.select('.filter-row select', 'name');
  await page.waitForFunction(() => /score=95/.test(location.search) && /sort=name/.test(location.search));
  const beforeNav = await page.$eval('.result-count', (e) => e.textContent);
  await page.click('.result-card');
  await page.waitForSelector('article.report');
  await page.goBack();
  await page.waitForSelector('.result-card');
  const restored = await page.evaluate(() => ({
    chips: document.querySelector('.active-filters')?.innerText.replace(/\n/g, ' ') ?? '',
    sort: document.querySelector('.filter-row select').value,
    count: document.querySelector('.result-count').textContent,
  }));
  check('search: score filter and sort survive Back from a report', /Score 95\+/.test(restored.chips) && restored.sort === 'name' && restored.count === beforeNav, JSON.stringify(restored));
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.result-card');
  check('search: filters survive refresh', /Score 95\+/.test(await page.$eval('.active-filters', (e) => e.innerText)));

  // R7: an outage is reported as an outage, with a working retry
  let failing = true;
  let htmlOutage = false;
  await page.setRequestInterception(true);
  const onRequest = (req) => {
    if (req.isInterceptResolutionHandled()) return;
    if (htmlOutage && /\/data\/r\/.*\.json$/.test(new URL(req.url()).pathname)) req.respond({ status: 200, contentType: 'text/html', body: '<html>Service temporarily unavailable</html>' });
    else if (failing && /\/data\/.*\.json$/.test(new URL(req.url()).pathname)) req.respond({ status: 503, contentType: 'text/plain', body: 'unavailable' });
    else req.continue();
  };
  page.on('request', onRequest);
  for (const [route, what] of [['/search?q=pizza', 'search'], ['/latest', 'latest']]) {
    failing = true;
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded' });
    await step(`${what} outage message`, page.waitForSelector('.load-error', { timeout: 20000 }));
    const msg = await page.$eval('.load-error', (e) => `${e.getAttribute('role')}: ${e.innerText.replace(/\n/g, ' ')}`);
    check(`outage: ${what} says it could not load and offers a retry`, /^alert: We couldn’t load/.test(msg) && /Try again/.test(msg), msg.slice(0, 110));
    failing = false;
    await page.click('.load-error button');
    await step(`${what} recovers`, page.waitForSelector('.result-card', { timeout: 20000 }));
    check(`outage: ${what} recovers after retry`, !(await page.$('.load-error')));
  }
  failing = true;
  await page.goto(`${BASE}/r/${PIZZA}`, { waitUntil: 'domcontentloaded' });
  await step('report outage message', page.waitForSelector('.load-error', { timeout: 20000 }));
  const outage = await page.evaluate(() => ({
    text: document.querySelector('.page').innerText,
    robots: document.querySelector('meta[name="robots"]')?.content ?? null,
    title: document.title,
  }));
  check('outage: an existing report is not called “not found” and is not noindex', !/not found/i.test(outage.text) && outage.robots === null && !/not found/i.test(outage.title), JSON.stringify({ robots: outage.robots, title: outage.title }));
  failing = false;
  await page.click('.load-error button');
  await step('report recovers', page.waitForSelector('article.report', { timeout: 20000 }));
  check('outage: report recovers after retry', /RAPID CITY PIZZA RANCH/.test(await page.$eval('article.report h1', (e) => e.textContent)));
  // An HTML page served with 200 (host or proxy error page) is an outage too
  htmlOutage = true;
  failing = false;
  await page.goto(`${BASE}/r/${PIZZA}`, { waitUntil: 'domcontentloaded' });
  await step('report HTML-outage message', page.waitForSelector('.load-error', { timeout: 20000 }));
  const htmlOut = await page.evaluate(() => ({ text: document.querySelector('.page').innerText, robots: document.querySelector('meta[name="robots"]')?.content ?? null }));
  check('outage: an HTML 200 response is an outage, not “not found” or noindex', !/not found/i.test(htmlOut.text) && htmlOut.robots === null, JSON.stringify({ robots: htmlOut.robots }));
  htmlOutage = false;
  await page.click('.load-error button');
  await step('report recovers from HTML outage', page.waitForSelector('article.report', { timeout: 20000 }));

  failing = true;
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await step('map outage message', page.waitForSelector('.map-load-error', { timeout: 20000 }));
  const mapMsg = await page.evaluate(() => ({ err: document.querySelector('.map-load-error').innerText, status: document.querySelector('.map-status').textContent }));
  check('outage: map stops saying “Loading” and offers a retry', /couldn’t load the restaurants/.test(mapMsg.err) && !/Loading/.test(mapMsg.status), mapMsg.status);
  failing = false;
  await page.click('.map-load-error button');
  await step('map recovers', waitForMap(page));
  check('outage: map recovers after retry', !(await page.$('.map-load-error')));
  page.off('request', onRequest);
  await page.setRequestInterception(false);

  // R8 (map): filters survive a trip to a report and back
  await page.evaluate(() => [...document.querySelectorAll('.map-btn')].find((b) => /^Filters/.test(b.textContent.trim())).click());
  await page.waitForSelector('#map-panel-filters');
  await page.evaluate(() => [...document.querySelectorAll('#map-panel-filters .filter-chip')].find((c) => c.textContent.trim() === '95+').click());
  await page.waitForFunction(() => /\(filtered\)/.test(document.querySelector('.map-status').textContent));
  const filteredCount = await page.$eval('.map-status', (e) => e.textContent);
  await page.evaluate(() => document.querySelector('.header .nav a[href="/about"]').click());
  await page.waitForFunction(() => location.pathname === '/about');
  await page.goBack();
  await waitForMap(page);
  check('map: filters survive leaving the map and coming back', (await page.$eval('.map-status', (e) => e.textContent)) === filteredCount, filteredCount);
  await page.evaluate(() => {
    [...document.querySelectorAll('.map-btn')].find((b) => /^Filters/.test(b.textContent.trim())).click();
  });
  await page.waitForSelector('#map-panel-filters');
  await page.evaluate(() => [...document.querySelectorAll('#map-panel-filters .filter-chip')].find((c) => c.textContent.trim() === 'Reset filters').click());
  await page.keyboard.press('Escape');

  // Base-map tiles failing must not hide the restaurants
  await page.setRequestInterception(true);
  const blockTiles = (req) => {
    if (req.isInterceptResolutionHandled()) return;
    if (/tiles\.openfreemap\.org\/planet\//.test(req.url())) req.abort();
    else req.continue();
  };
  page.on('request', blockTiles);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  const noTiles = await page.waitForFunction(() => document.querySelectorAll('.map-marker-btn').length > 0, { timeout: 30000 }).then(() => true, () => false);
  check('map: restaurants still appear when base-map tiles fail to load', noTiles, `${await page.$$eval('.map-marker-btn', (m) => m.length)} markers with every tile request aborted`);
  page.off('request', blockTiles);
  await page.setRequestInterception(false);

  // touch targets on a phone
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await waitForMap(page);
  await page.type('#map-search', 'pizza ranch rapid');
  await page.waitForSelector('#cs-listbox [role="option"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.quickview');
  const targets = await page.evaluate(() => {
    const els = [...document.querySelectorAll('.header a, .header button, .map-btn, .cs-field, .quickview button, .quickview a, .intro-hide')];
    return els
      .map((e) => ({ t: (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 28), r: e.getBoundingClientRect() }))
      .filter((x) => x.r.width > 0)
      .map((x) => ({ t: x.t, w: Math.round(x.r.width), h: Math.round(x.r.height) }));
  });
  const small = targets.filter((t) => t.w < 24 || t.h < 24);
  check('touch targets: all at least 24×24 (WCAG 2.2 AA) on a 390px phone', small.length === 0, small.map((t) => `${t.t} ${t.w}×${t.h}`).join(', '));
  const under44 = targets.filter((t) => t.h < 44 && t.w < 44);
  console.log('  info: targets under 44px in both dimensions:', under44.map((t) => `${t.t} ${t.w}×${t.h}`).join(', ') || 'none');
  await shot(page, 'quickview-390-light');
  await page.close();
}

async function locationStart(browser) {
  const open = async (coords) => {
    const ctx = await browser.createBrowserContext();
    if (coords) await ctx.overridePermissions(BASE, ['geolocation']);
    const page = await ctx.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    if (coords) await page.setGeolocation(coords);
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
    await waitForMap(page);
    return { ctx, page };
  };
  const view = (page) =>
    page.evaluate(() => {
      const m = window.__map;
      const b = m.getBounds();
      return {
        zoom: m.getZoom(),
        lng: m.getCenter().lng,
        lat: m.getCenter().lat,
        // the main site's area: South Dakota while Wyoming is concealed
        both: b.contains([-104.06, 42.48]) && b.contains([-96.44, 45.95]),
        wy: b.contains([-111.06, 40.99]) && b.contains([-104.05, 45.01]),
        notice: document.querySelector('.map-notice')?.textContent ?? '',
      };
    });

  // Allowed, inside the area (Rapid City): moves there at town level
  let { ctx, page } = await open({ latitude: 44.0805, longitude: -103.231 });
  await page
    .waitForFunction(() => window.__map.getZoom() > 10 && !window.__map.isMoving(), { timeout: 20000 })
    .catch(() => {});
  let v = await view(page);
  check(
    'location start: opens at the visitor’s town',
    Math.abs(v.zoom - 11) < 0.6 && Math.abs(v.lng + 103.231) < 0.2 && Math.abs(v.lat - 44.0805) < 0.2,
    JSON.stringify(v)
  );
  check('location start: says nothing on success', v.notice === '', v.notice);
  await ctx.close();

  // Allowed, outside the area (Denver): stays on South Dakota, silently
  ({ ctx, page } = await open({ latitude: 39.74, longitude: -104.99 }));
  await new Promise((r) => setTimeout(r, 3000));
  v = await view(page);
  check('location start: outside the area stays on South Dakota', v.both && v.zoom < 7, JSON.stringify(v));
  check('location start: outside the area shows no message', v.notice === '', v.notice);
  await ctx.close();

  // Allowed, in Wyoming (Cheyenne): the main site no longer covers it
  ({ ctx, page } = await open({ latitude: 41.14, longitude: -104.82 }));
  await new Promise((r) => setTimeout(r, 3000));
  v = await view(page);
  check('location start: a Wyoming location leaves the main map on South Dakota', v.both && v.zoom < 7 && v.lng > -104.5, JSON.stringify(v));
  await ctx.close();

  // Not allowed: stays on South Dakota, silently
  ({ ctx, page } = await open(null));
  await new Promise((r) => setTimeout(r, 3000));
  v = await view(page);
  check('location start: without permission stays on South Dakota', v.both && v.zoom < 7, JSON.stringify(v));
  const bounds = await page.evaluate(() => {
    const m = window.__map;
    const mb = m.getMaxBounds();
    return { minZoom: m.getMinZoom(), maxBounds: mb ? [mb.getWest(), mb.getSouth(), mb.getEast(), mb.getNorth()] : null };
  });
  check('main map: South Dakota max bounds and minimum zoom', JSON.stringify(bounds.maxBounds) === JSON.stringify([-106.06, 37.7, -94.44, 50.7]) && bounds.minZoom === 4.5, JSON.stringify(bounds));
  check('location start: without permission shows no message', v.notice === '', v.notice);

  // A phone-sized screen can show the whole state at once
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.reload({ waitUntil: 'networkidle0' });
  await waitForMap(page);
  v = await view(page);
  check('fallback view: South Dakota fits on a 390px phone', v.both, JSON.stringify(v));
  await ctx.close();

  // Wyoming preview: its own box, bounds and location start
  const openWy = async (coords) => {
    const c = await browser.createBrowserContext();
    if (coords) await c.overridePermissions(BASE, ['geolocation']);
    const p = await c.newPage();
    await p.setViewport({ width: 1280, height: 800 });
    if (coords) await p.setGeolocation(coords);
    await p.goto(`${BASE}/wy`, { waitUntil: 'networkidle0' });
    await waitForMap(p);
    return { ctx: c, page: p };
  };
  ({ ctx, page } = await openWy(null));
  await new Promise((r) => setTimeout(r, 2000));
  v = await view(page);
  const wyBounds = await page.evaluate(() => {
    const mb = window.__map.getMaxBounds();
    return [mb.getWest(), mb.getSouth(), mb.getEast(), mb.getNorth()];
  });
  check('/wy fallback view: Wyoming fits', v.wy && !v.both, JSON.stringify(v));
  check('/wy max bounds: Wyoming padded 2° east and west', JSON.stringify(wyBounds) === JSON.stringify([-113.06, 37, -102.05, 49]), JSON.stringify(wyBounds));
  await ctx.close();
  // Gillette: state-inspected, so it has pins (Cheyenne's own program is not loaded yet)
  ({ ctx, page } = await openWy({ latitude: 44.29, longitude: -105.5 }));
  await page.waitForFunction(() => window.__map.getZoom() > 10 && !window.__map.isMoving(), { timeout: 20000 }).catch(() => {});
  v = await view(page);
  check('/wy location start: opens at a Wyoming visitor’s town', Math.abs(v.zoom - 11) < 0.6 && Math.abs(v.lng + 105.5) < 0.2 && Math.abs(v.lat - 44.29) < 0.2, JSON.stringify(v));
  await ctx.close();
}

// Counts the map should show, from the published index (same rules as src/lib/geo.ts)
async function expectedCounts() {
  const index = await (await fetch(`${BASE}/data/index.json`)).json();
  const verified = (r) => r.geo_precision === 'rooftop' || r.geo_precision === 'address';
  const mappable = (r) => verified(r) && (r.latest_inspection_date ?? '') >= '2025-01-01';
  const wyBox = ([lng, lat]) => lng >= -111.06 && lng <= -104.05 && lat >= 40.99 && lat <= 45.01;
  const sd = index.restaurants.filter((r) => r.state !== 'WY');
  const wy = index.restaurants.filter((r) => r.state === 'WY');
  return {
    sdOnMap: sd.filter(mappable).length,
    wyOnMap: wy.filter(mappable).length,
    wyUnlocated: wy.filter((r) => !verified(r) && wyBox([r.longitude, r.latitude])).length,
    unlocatedSample: wy.find((r) => r.id === WY_UNLOCATED),
  };
}

const statusCount = (t) => Number((/^([\d,]+) restaurants? on the map/.exec(t.trim())?.[1] ?? 'NaN').replace(/,/g, ''));

async function mainSiteConcealment(browser) {
  const want = await expectedCounts();
  const page = await newPage(browser, VIEWPORTS[3], 'light');
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await waitForMap(page);
  const status = await page.$eval('.map-status', (e) => e.textContent);
  check('main site: the map counts South Dakota restaurants only', statusCount(status) === want.sdOnMap && !/not on the map yet/.test(status), `${status} (expected ${want.sdOnMap})`);
  const nav = await page.$$eval('.header a', (a) => a.map((x) => x.getAttribute('href')));
  check('main site: header links stay on the main site', nav.every((h) => !h.startsWith('/wy')), nav.join(' '));
  const head = await page.evaluate(() => ({ robots: document.querySelector('meta[name="robots"]')?.content ?? null, title: document.title, canvas: document.querySelector('.maplibregl-canvas')?.getAttribute('aria-label') }));
  check('main site: map page indexable, South Dakota title and map name', head.robots === null && !/Wyoming/.test(head.title) && /^Map of South Dakota restaurants/.test(head.canvas ?? ''), JSON.stringify(head));

  // A Wyoming town: nothing from Wyoming on the main site
  await page.type('#map-search', WY_TOWN);
  await page.waitForSelector('.cs-empty, #cs-listbox:not([hidden]) [role="option"]');
  const sugg = await page.evaluate(() => ({
    options: [...document.querySelectorAll('#cs-listbox [role="option"]')].map((o) => o.textContent.replace(/\s+/g, ' ').trim()),
    empty: !!document.querySelector('.cs-empty'),
  }));
  check(`main site: map search for "${WY_TOWN}" shows no Wyoming town or restaurant`, !sugg.options.some((t) => /, WY|Wyoming/.test(t)), sugg.empty ? 'no matches' : sugg.options.join(' | '));
  await page.keyboard.press('Escape');

  await page.goto(`${BASE}/search?q=${WY_TOWN}`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => (document.querySelector('.result-count')?.textContent ?? '').length > 0);
  const search = await page.evaluate(() => ({
    count: document.querySelector('.result-count').textContent,
    wy: [...document.querySelectorAll('.result-addr')].filter((a) => /, WY$/.test(a.textContent.trim())).length,
    cities: [...document.querySelectorAll('.search-primary select option')].filter((o) => /, WY/.test(o.textContent)).length,
  }));
  check(`main site: /search for "${WY_TOWN}" shows no Wyoming results`, search.wy === 0, search.count);
  check('main site: /search city list has no Wyoming towns', search.cities === 0, `${search.cities} WY options`);
  await page.goto(`${BASE}/search?q=cafe&compliance=hide`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.result-card');
  const broad = await page.evaluate(() => ({
    wy: [...document.querySelectorAll('.result-addr')].filter((a) => /, WY$/.test(a.textContent.trim())).length,
    active: document.querySelector('.active-filters')?.textContent ?? '',
  }));
  check('main site: a broad search has no Wyoming results, and a stray compliance setting is ignored', broad.wy === 0 && !/compliance/i.test(broad.active), JSON.stringify(broad));
  await page.click('[aria-controls="more-filters"]');
  const more = await page.$eval('#more-filters', (e) => e.textContent);
  check('main site: no "Hide out of compliance" filter or Wyoming note in Search', !/out of compliance/i.test(more) && !/Wyoming/.test(more));

  await page.goto(`${BASE}/latest`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.result-card');
  const latest = await page.evaluate(() => ({
    wy: [...document.querySelectorAll('.result-addr')].filter((a) => /, WY$/.test(a.textContent.trim())).length,
    cities: [...document.querySelectorAll('.field-row select option')].filter((o) => /, WY/.test(o.textContent)).length,
    text: document.querySelector('.page').innerText,
  }));
  check('main site: Latest has no Wyoming reports or towns', latest.wy === 0 && latest.cities === 0 && !/Wyoming/.test(latest.text), `${latest.wy} WY cards, ${latest.cities} WY towns`);
  check('main site: Latest says South Dakota', /across South Dakota\./.test(latest.text));

  for (const p of ['/about', '/privacy', '/terms', '/support']) {
    await page.goto(BASE + p, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.page h1');
    const t = await page.$eval('.page', (e) => e.innerText + [...e.querySelectorAll('a')].map((a) => a.getAttribute('href')).join(' '));
    check(`main site: ${p} has no Wyoming copy or /wy link`, !/Wyoming/.test(t) && !/(^|\s)\/wy/.test(t));
  }
  await page.close();
}

async function wyomingPreview(browser) {
  const want = await expectedCounts();
  const page = await newPage(browser, VIEWPORTS[3], 'light');
  await page.goto(BASE + '/wy', { waitUntil: 'domcontentloaded' });
  await waitForMap(page);
  const top = await page.evaluate(() => ({
    banner: document.querySelector('.scope-banner')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
    status: document.querySelector('.map-status').textContent,
    robots: document.querySelector('meta[name="robots"]')?.content ?? null,
    canonical: document.querySelector('link[rel="canonical"]')?.href ?? null,
    title: document.title,
    nav: [...document.querySelectorAll('.header a')].map((a) => a.getAttribute('href')),
    canvas: document.querySelector('.maplibregl-canvas')?.getAttribute('aria-label'),
  }));
  check('/wy: preview banner', top.banner === 'Preview of Wyoming coverage. Places without a verified location are listed but not yet on the map.', top.banner);
  check('/wy: noindex meta, no canonical', top.robots === 'noindex' && top.canonical === null, JSON.stringify({ robots: top.robots, canonical: top.canonical }));
  check('/wy: Wyoming title and map name', /Wyoming/.test(top.title) && !/South Dakota/.test(top.title) && /^Map of Wyoming restaurants/.test(top.canvas ?? ''), top.title);
  check('/wy: header links stay inside /wy (About excepted)', JSON.stringify(top.nav) === JSON.stringify(['/wy', '/wy', '/wy/search', '/wy/latest', '/about']), top.nav.join(' '));
  check('/wy: map counts Wyoming places on the map and says how many are not yet', statusCount(top.status) === want.wyOnMap && new RegExp(`${want.wyUnlocated.toLocaleString('en-US')} not on the map yet`).test(top.status), `${top.status} (expected ${want.wyOnMap} + ${want.wyUnlocated})`);
  await shot(page, 'wy-map-desktop-light');

  // Legend and filters: Wyoming rows, compliance filter, no-score note
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.map-btn')].find((x) => x.textContent.trim() === 'Legend');
    if (b.getAttribute('aria-expanded') !== 'true') b.click(); // opens by itself on a first wide-screen visit
  });
  await page.waitForSelector('#map-panel-legend');
  const legend = await page.evaluate(() => ({ rows: document.querySelectorAll('#map-panel-legend .legend-list li').length, text: document.querySelector('#map-panel-legend').textContent }));
  check('/wy: legend has the Wyoming published-result rows', legend.rows === 8 && /In compliance/.test(legend.text) && /Out of compliance/.test(legend.text), `${legend.rows} rows`);
  await page.evaluate(() => [...document.querySelectorAll('.map-btn')].find((b) => /^Filters/.test(b.textContent.trim())).click());
  await page.waitForSelector('#map-panel-filters');
  await page.evaluate(() => [...document.querySelectorAll('#map-panel-filters .filter-chip')].find((c) => c.textContent.trim() === '95+').click());
  await page.waitForFunction(() => /Wyoming agencies do not publish scores/.test(document.querySelector('#map-panel-filters').textContent));
  const filters = await page.$eval('#map-panel-filters', (e) => e.textContent);
  check('/wy: "Hide out of compliance" filter and the no-score note', /Hide out of compliance/.test(filters) && /Wyoming agencies do not publish scores/.test(filters));
  await page.evaluate(() => [...document.querySelectorAll('#map-panel-filters .filter-chip')].find((c) => c.textContent.trim() === 'Reset filters').click());
  await page.keyboard.press('Escape');

  // Map search within Wyoming; a not-yet-located place opens its town
  await page.focus('#map-search');
  await page.keyboard.type(WY_TOWN);
  await page.waitForSelector('#cs-listbox [role="option"]');
  const wySugg = await page.$$eval('#cs-listbox [role="option"]', (o) => o.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  check(`/wy: map search for "${WY_TOWN}" finds the Wyoming town`, wySugg.some((t) => /^Gillette, WY/.test(t)), wySugg.join(' | '));
  await page.keyboard.press('Escape');
  const sample = want.unlocatedSample;
  await page.focus('#map-search');
  await page.keyboard.type(`${sample.name} pine haven`);
  await page.waitForSelector('#cs-listbox [role="option"]');
  const opt = await page.$$eval('#cs-listbox [role="option"]', (o) => o.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  check('/wy: map search says a suggestion is not on the map yet', opt.some((t) => /Pine Haven, WY · not on the map yet/.test(t)), opt.join(' | '));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.quickview');
  await page.waitForFunction(() => !window.__map.isMoving(), { timeout: 15000 }).catch(() => {});
  const picked = await page.evaluate(() => ({ text: document.querySelector('.quickview').textContent, c: window.__map.getCenter(), z: window.__map.getZoom() }));
  check('/wy: picking a not-yet-located place opens its town with the note', /Not shown on the map yet/.test(picked.text) && Math.abs(picked.c.lng - sample.longitude) < 0.3 && Math.abs(picked.c.lat - sample.latitude) < 0.3 && picked.z >= 10, `${picked.z.toFixed(1)} @ ${picked.c.lng.toFixed(3)},${picked.c.lat.toFixed(3)}`);
  await page.evaluate(() => document.querySelector('.qv-close').click());

  // Map list: which places are on the map, and a "Not on the map yet" filter
  await page.evaluate(() => window.__map.jumpTo({ center: [-105.5, 44.29], zoom: 12 })); // Gillette
  await page.evaluate(() => [...document.querySelectorAll('.map-btn')].find((b) => b.textContent.trim() === 'List').click());
  await page.waitForSelector('#map-panel-list .view-list li');
  const list = await page.evaluate(() => ({
    tags: [...document.querySelectorAll('#map-panel-list .place-tag')].map((t) => t.textContent.replace(/\s+/g, ' ').trim()),
    chips: [...document.querySelectorAll('#map-panel-list .filter-chip[aria-pressed]')].map((c) => `${c.textContent.trim()}:${c.getAttribute('aria-pressed')}`),
  }));
  check('/wy list: every row says whether it is on the map', list.tags.length > 0 && list.tags.some((t) => /On the map$/.test(t)) && list.tags.some((t) => /Not on the map yet$/.test(t)), `${list.tags.length} rows`);
  check('/wy list: filter chips with pressed state', list.chips.join(',') === 'All places:true,On the map:false,Not on the map yet:false', list.chips.join(','));
  await page.evaluate(() => [...document.querySelectorAll('#map-panel-list .filter-chip')].find((c) => c.textContent.trim() === 'Not on the map yet').click());
  await page.waitForFunction(() => document.querySelector('#map-panel-list .filter-chip[aria-pressed="true"]')?.textContent.trim() === 'Not on the map yet');
  const only = await page.$$eval('#map-panel-list .place-tag', (t) => t.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  check('/wy list: "Not on the map yet" shows only places not yet located', only.length > 0 && only.every((t) => /Not on the map yet$/.test(t)), `${only.length} rows`);
  await shot(page, 'wy-list-unlocated-desktop-light');
  await axe(page, '/wy with list open (desktop/light)');
  await page.evaluate(() => window.__map.jumpTo({ center: [-107, 43], zoom: 7 }));
  await page.waitForFunction(() => !window.__map.isMoving());
  await new Promise((r) => setTimeout(r, 300));
  const rowName = await page.evaluate(() => {
    const b = document.querySelector('#map-panel-list .view-list button');
    const name = b?.querySelector('.sp-name')?.firstChild?.textContent ?? '';
    b?.click();
    return name;
  });
  await page.waitForSelector('.quickview');
  await page.waitForFunction(() => !window.__map.isMoving(), { timeout: 15000 }).catch(() => {});
  const fromList = await page.evaluate(() => ({ text: document.querySelector('.quickview').textContent, z: window.__map.getZoom() }));
  check('/wy list: selecting a not-yet-located place opens its town with the note', /Not shown on the map yet/.test(fromList.text) && fromList.z >= 10, `${rowName} → zoom ${fromList.z.toFixed(1)}`);
  await page.evaluate(() => document.querySelector('.qv-close').click());

  // In-page navigation stays inside /wy
  await page.evaluate(() => document.querySelector('.header .nav a[href="/wy/search"]').click());
  await page.waitForFunction(() => location.pathname === '/wy/search');
  await page.waitForSelector('.scope-banner');
  await page.type('.search-input', WY_TOWN.toLowerCase());
  await page.waitForSelector('.result-card');
  const wySearch = await page.evaluate(() => ({
    sd: [...document.querySelectorAll('.result-addr')].filter((a) => !/, WY$/.test(a.textContent.trim())).length,
    n: document.querySelectorAll('.result-card').length,
    tags: [...document.querySelectorAll('.result-card .place-tag')].map((t) => t.textContent.replace(/\s+/g, ' ').trim()),
    robots: document.querySelector('meta[name="robots"]')?.content ?? null,
  }));
  check('/wy/search: Wyoming results only, each saying whether it is on the map', wySearch.n > 0 && wySearch.sd === 0 && wySearch.tags.length === wySearch.n, `${wySearch.n} cards, ${wySearch.sd} not WY`);
  check('/wy/search: noindex', wySearch.robots === 'noindex');
  await page.select('.filter-row select', 'not-located');
  await page.waitForFunction(() => new URLSearchParams(location.search).get('map') === 'not-located');
  await page
    .waitForFunction(() => /Not on the map yet/.test(document.querySelector('.active-filters')?.textContent ?? '') && document.querySelectorAll('.result-card').length > 0, { timeout: 10000 })
    .catch(() => {});
  const unl = await page.$$eval('.result-card .place-tag', (t) => t.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  check('/wy/search: "Not on the map yet" filter', unl.length > 0 && unl.every((t) => /Not on the map yet$/.test(t)), `${unl.length} cards`);
  await shot(page, 'wy-search-unlocated-desktop-light');
  await axe(page, '/wy/search (desktop/light)');

  // Wyoming report: noindex, and its links lead back into /wy
  await page.click('.result-card');
  await page.waitForSelector('article.report');
  const rep = await page.evaluate(() => ({
    path: location.pathname,
    robots: document.querySelector('meta[name="robots"]')?.content ?? null,
    canonical: document.querySelector('link[rel="canonical"]')?.href ?? null,
    nav: [...document.querySelectorAll('.header a')].map((a) => a.getAttribute('href')),
    banner: !!document.querySelector('.scope-banner'),
  }));
  check('Wyoming report: keeps its /r/ URL', /^\/r\/wy_/.test(rep.path), rep.path);
  check('Wyoming report: noindex, no canonical (client-side)', rep.robots === 'noindex' && rep.canonical === null, JSON.stringify(rep));
  check('Wyoming report: header links lead back into /wy', rep.nav.includes('/wy/search') && rep.nav.includes('/wy/latest') && rep.nav[0] === '/wy', rep.nav.join(' '));
  await page.goBack();
  await page.waitForFunction(() => location.pathname === '/wy/search');
  await page.evaluate(() => document.querySelector('.header .nav a[href="/wy/latest"]').click());
  await page.waitForFunction(() => location.pathname === '/wy/latest');
  await page.waitForSelector('.result-card');
  const wyLatest = await page.evaluate(() => ({
    sd: [...document.querySelectorAll('.result-addr')].filter((a) => !/, WY$/.test(a.textContent.trim())).length,
    status: document.querySelector('.result-count').textContent,
    banner: !!document.querySelector('.scope-banner'),
  }));
  check('/wy/latest: Wyoming reports only, with the banner', wyLatest.sd === 0 && wyLatest.banner && /across Wyoming/.test(wyLatest.status), wyLatest.status);
  await page.evaluate(() => document.querySelector('.header .nav a[href="/wy"]').click());
  await page.waitForFunction(() => location.pathname === '/wy');
  await waitForMap(page);
  check('/wy: Map link returns to the Wyoming map', /not on the map yet/.test(await page.$eval('.map-status', (e) => e.textContent)));

  // Leaving for the main site: robots meta goes away again
  await page.evaluate(() => document.querySelector('.header .nav a[href="/about"]').click());
  await page.waitForFunction(() => location.pathname === '/about');
  const about = await page.evaluate(() => ({ robots: document.querySelector('meta[name="robots"]')?.content ?? null, canonical: document.querySelector('link[rel="canonical"]')?.href ?? null, banner: !!document.querySelector('.scope-banner') }));
  check('navigation from /wy to a main page restores indexing and drops the banner', about.robots === null && about.canonical === 'https://dinesafesd.com/about' && !about.banner, JSON.stringify(about));
  await page.close();

  // Phone layout of the preview
  const phone = await newPage(browser, VIEWPORTS[0], 'dark');
  await phone.goto(BASE + '/wy', { waitUntil: 'domcontentloaded' });
  await waitForMap(phone);
  check('/wy: no horizontal overflow at 320px', await noOverflow(phone));
  await shot(phone, 'wy-map-320-dark');
  await axe(phone, '/wy (320/dark)');
  await phone.close();
}

async function discoveryFlow(browser) {
  const phone = await newPage(browser, VIEWPORTS[1], 'dark');
  await phone.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await waitForMap(phone);
  const drag = async delta => {
    const grip = await phone.$eval('.sheet-grip', el => {
      const { x, y, width } = el.getBoundingClientRect();
      return { x: Math.round(x + width / 2), y: Math.round(y + 24) };
    });
    await phone.touchscreen.touchStart(grip.x, grip.y);
    await phone.touchscreen.touchMove(grip.x, grip.y + delta);
    await phone.touchscreen.touchEnd();
    await phone.waitForFunction(() => document.querySelector('.map-list').getAnimations().length === 0);
  };
  await drag(-120);
  check('discovery: dragging up opens half sheet', !!await phone.$('.sheet-half'));
  await phone.tap('.sheet-grip');
  await phone.waitForSelector('.sheet-full');
  await phone.waitForFunction(() => document.querySelector('.map-list').getAnimations().length === 0);
  check('discovery: full sheet clears search controls', await phone.evaluate(() =>
    document.querySelector('.map-list').getBoundingClientRect().top >= document.querySelector('.map-actions').getBoundingClientRect().bottom));
  await axe(phone, 'expanded results sheet');
  await phone.$eval('.results-scroll', el => { el.scrollTop = 420; });
  await phone.waitForFunction(() => document.querySelector('.results-scroll').scrollTop >= 419);
  const picked = await phone.evaluate(() => {
    const el = document.querySelectorAll('.view-list button')[7];
    el.click();
    return el.querySelector('.sp-name').textContent;
  });
  await phone.waitForSelector('.qv-cta');
  await phone.tap('.qv-cta');
  await phone.waitForSelector('article.report');
  await phone.goBack();
  await phone.waitForSelector('.qv-close');
  check('discovery: Back restores chosen restaurant', await phone.$eval('.qv-name', el => el.textContent) === picked);
  await phone.tap('.qv-close');
  await phone.waitForSelector('.sheet-full', { visible: true });
  const top = await phone.$eval('.results-scroll', el => el.scrollTop);
  check('discovery: closing preview retains scroll position', Math.abs(top - 420) <= 2, top);
  await drag(290);
  check('discovery: dragging down returns to map', !!await phone.$('.sheet-peek'));
  await phone.close();

  const desktop = await newPage(browser, VIEWPORTS[3], 'light');
  await desktop.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await waitForMap(desktop);
  check('discovery: sidebar opens alongside map', await desktop.evaluate(() =>
    document.querySelector('.map-list').getBoundingClientRect().right <= document.querySelector('.map-container').getBoundingClientRect().left));
  await desktop.evaluate(() => window.__map.jumpTo({ center: [-103.23, 44.08], zoom: 13 }));
  await desktop.waitForFunction(() => document.querySelector('.view-list .view-city')?.textContent.includes('Rapid City'));
  const visible = await desktop.evaluate(async () => {
    const { restaurants } = await (await fetch('/data/index.json')).json();
    const bounds = window.__map.getBounds();
    const expected = restaurants.filter(r => r.state === 'SD'
      && ['rooftop', 'address'].includes(r.geo_precision)
      && r.latest_inspection_date >= '2025-01-01'
      && bounds.contains([r.longitude, r.latitude]))
      .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 50).map(r => r.id);
    const listed = [...document.querySelectorAll('.view-list .sp-row')].map(row => row.dataset.restaurantId);
    return { expected, listed };
  });
  check('discovery: map motion updates results', visible.expected.length > 0 &&
    JSON.stringify(visible.expected) === JSON.stringify(visible.listed), visible.listed.length);
  await desktop.close();
}

const ONLY = process.env.ONLY ?? '';
const browser = await puppeteer.launch({
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
try {
  if (!ONLY || ONLY === 'discovery') await discoveryFlow(browser);
  if (!ONLY || ONLY === 'http') await httpChecks();
  if (!ONLY || ONLY === 'concealment') await mainSiteConcealment(browser);
  if (!ONLY || ONLY === 'wy') await wyomingPreview(browser);
  if (!ONLY || ONLY === 'keyboard') await keyboardFlow(browser);
  if (!ONLY || ONLY === 'content') await contentFlows(browser);
  if (!ONLY || ONLY === 'location') await locationStart(browser);
  if (!ONLY || ONLY === 'layout') {
    for (const vp of VIEWPORTS) for (const theme of THEMES) await layoutChecks(browser, vp, theme);
  }
} catch (e) {
  check('e2e run completed', false, e.stack?.split('\n').slice(0, 3).join(' ') ?? String(e));
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
writeFileSync(path.join(here, 'results.json'), JSON.stringify({ base: BASE, ranAt: new Date().toISOString(), passed: results.length - failed.length, failed: failed.length, results, axeFindings }, null, 2));
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
