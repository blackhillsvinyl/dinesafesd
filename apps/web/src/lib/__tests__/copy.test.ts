import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HOME_INTRO, SITE_NAME, SITE_ORIGIN, STATIC_META } from '../meta';

const web = new URL('../../../', import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, web), 'utf8');

describe('two-state copy', () => {
  it('keeps the name and the domain', () => {
    expect(SITE_NAME).toBe('DineSafeSD');
    expect(SITE_ORIGIN).toBe('https://dinesafesd.com');
  });

  it('introduces the site as covering both states', () => {
    expect(HOME_INTRO).toBe(
      'South Dakota and Wyoming restaurant health inspections. Search official scores, compliance results, violations, and inspection history. Free—no account needed.'
    );
    expect(STATIC_META['/'].title).toBe('DineSafeSD — South Dakota and Wyoming Restaurant Health Inspections');
    expect(STATIC_META['/search'].title).toContain('South Dakota and Wyoming');
    expect(STATIC_META['/latest'].title).toContain('South Dakota and Wyoming');
    expect(STATIC_META['/latest'].description).toContain('Wyoming Department of Agriculture');
    expect(STATIC_META['/terms'].description).toContain('South Dakota and Wyoming');
  });

  it('keeps the static shell in step with the metadata', () => {
    const shell = read('index.html');
    expect(shell).toContain(`<title>${STATIC_META['/'].title}</title>`);
    expect(shell).toContain(`content="${HOME_INTRO}"`);
    const manifest = JSON.parse(read('public/site.webmanifest')) as { description: string; short_name: string };
    expect(manifest.description).toBe('Restaurant health inspection results across South Dakota and Wyoming.');
    expect(manifest.short_name).toBe('DineSafeSD');
  });

  it('leaves no page describing the site as South Dakota only', () => {
    const alone = /South Dakota(?! and Wyoming| Department of Health|,)/;
    for (const f of ['src/pages/LatestPage.tsx', 'src/pages/PrivacyPage.tsx', 'scripts/prerender.tsx']) {
      expect(read(f), f).not.toMatch(alone);
    }
    const map = read('src/pages/MapPage.tsx');
    expect(map).toContain('Map of South Dakota and Wyoming restaurants.');
    expect(map).toContain('South Dakota and Wyoming restaurant health inspection map');
  });

  it('names the Wyoming source and its gaps on the About page', () => {
    const about = read('src/pages/AboutPage.tsx');
    for (const s of ['Wyoming Department of Agriculture', 'Sweetwater County', 'follow-up', 'Cheyenne', 'Casper', 'Jackson', 'WY_WDA_SEARCH']) {
      expect(about, s).toContain(s);
    }
  });
});
