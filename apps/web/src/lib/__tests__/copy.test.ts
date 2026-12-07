import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HOME_INTRO, SITE_NAME, SITE_ORIGIN, STATIC_META, buildStaticMeta } from '../meta';
import { scopeCopy } from '../scope';
import { CRITICAL_FILTER_NOTE, criticalFilterNote } from '../inspection';

const web = new URL('../../../', import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, web), 'utf8');

describe('main-site copy while Wyoming is concealed', () => {
  it('keeps the name and the domain', () => {
    expect(SITE_NAME).toBe('DineSafeSD');
    expect(SITE_ORIGIN).toBe('https://dinesafesd.com');
  });

  it('introduces the site as South Dakota only, in the wording used before Wyoming', () => {
    expect(HOME_INTRO).toBe(
      'South Dakota restaurant health inspections. Search official scores, violations, and inspection history. Free—no account needed.'
    );
    expect(STATIC_META['/'].title).toBe('DineSafeSD — South Dakota Restaurant Health Inspections');
    expect(STATIC_META['/search'].title).toBe('Search South Dakota restaurant inspections | DineSafeSD');
    expect(STATIC_META['/latest'].title).toBe('Latest South Dakota restaurant inspection reports | DineSafeSD');
    expect(STATIC_META['/terms'].description).toBe(
      'Terms of use for DineSafeSD, a free viewer for public South Dakota restaurant inspection records.'
    );
    for (const route of ['/', '/search', '/latest', '/about', '/privacy', '/terms', '/support']) {
      const m = STATIC_META[route];
      expect(`${m.title} ${m.description}`, route).not.toMatch(/Wyoming/);
      expect(m.noindex, route).toBeFalsy();
    }
  });

  it('keeps the static shell and manifest in step with the metadata', () => {
    const shell = read('index.html');
    expect(shell).toContain(`<title>${STATIC_META['/'].title}</title>`);
    expect(shell).toContain(`content="${HOME_INTRO}"`);
    expect(shell).not.toMatch(/Wyoming/);
    const manifest = JSON.parse(read('public/site.webmanifest')) as { description: string; short_name: string };
    expect(manifest.description).toBe(scopeCopy('sd').manifestDescription);
    expect(manifest.description).toBe('Restaurant health inspection scores across South Dakota.');
    expect(manifest.short_name).toBe('DineSafeSD');
  });

  it('has no hard-coded state names in the pages that take them from the scope', () => {
    for (const f of ['src/pages/MapPage.tsx', 'src/pages/LatestPage.tsx', 'src/pages/SearchPage.tsx', 'scripts/prerender.tsx']) {
      expect(read(f), f).not.toMatch(/South Dakota and Wyoming/);
    }
  });

  it('never links to the Wyoming preview from a main-site page', () => {
    for (const f of [
      'src/App.tsx',
      'src/pages/AboutPage.tsx',
      'src/pages/PrivacyPage.tsx',
      'src/pages/TermsPage.tsx',
      'src/pages/SupportPage.tsx',
      'index.html',
    ]) {
      expect(read(f), f).not.toMatch(/["'`]\/wy[/"'`?]/);
    }
  });

  it('says only South Dakota records carry or lack official critical marks', () => {
    expect(criticalFilterNote(false)).toBe(
      'Only Sioux Falls reports and South Dakota scoresheets mark violations critical. The South Dakota portal, the source of most statewide latest inspections, does not publish a severity.'
    );
    expect(criticalFilterNote(true)).toBe(CRITICAL_FILTER_NOTE);
    expect(CRITICAL_FILTER_NOTE).toMatch(/neither do Wyoming records/);
  });
});

describe('main-site copy with Wyoming switched on', () => {
  const meta = buildStaticMeta(true);

  it('is today’s two-state copy', () => {
    expect(meta['/'].title).toBe('DineSafeSD — South Dakota and Wyoming Restaurant Health Inspections');
    expect(meta['/'].description).toBe(
      'South Dakota and Wyoming restaurant health inspections. Search official scores, compliance results, violations, and inspection history. Free—no account needed.'
    );
    expect(meta['/search'].title).toContain('South Dakota and Wyoming');
    expect(meta['/latest'].title).toContain('South Dakota and Wyoming');
    expect(meta['/latest'].description).toContain('Wyoming Department of Agriculture');
    expect(meta['/terms'].description).toContain('South Dakota and Wyoming');
  });

  it('still names the Wyoming source and its gaps on the About page', () => {
    const about = read('src/pages/AboutPage.tsx');
    for (const s of ['Wyoming Department of Agriculture', 'Sweetwater County', 'follow-up', 'Cheyenne', 'Casper', 'Jackson', 'WY_WDA_SEARCH']) {
      expect(about, s).toContain(s);
    }
  });
});

describe('Wyoming preview pages', () => {
  it('exist for the map, search and latest, and are never indexed', () => {
    for (const route of ['/wy', '/wy/search', '/wy/latest']) {
      const m = STATIC_META[route];
      expect(m, route).toBeDefined();
      expect(m.path).toBe(route);
      expect(m.noindex, route).toBe(true);
      expect(m.title, route).toMatch(/Wyoming/);
      expect(m.title, route).not.toMatch(/South Dakota/);
    }
  });

  it('stay unindexed with Wyoming switched on', () => {
    const meta = buildStaticMeta(true);
    for (const route of ['/wy', '/wy/search', '/wy/latest']) expect(meta[route].noindex, route).toBe(true);
  });
});
