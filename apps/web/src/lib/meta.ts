import { format, parseISO } from 'date-fns';
import type { Restaurant, RestaurantDetail } from '../types';
import { inspectionFindings } from './inspection';
import { officialSource } from './sources';
import { isVerifiedLocation } from './geo';
import { WYOMING_ON_MAIN_SITE, WY_BASE, isWyomingRecord, scopeCopy, scopePath } from './scope';
import type { Scope } from './scope';

// Titles, descriptions and canonical URLs — one definition used by both the
// running app (usePageMeta) and the build-time prerender (scripts/prerender.tsx).

export const SITE_ORIGIN = 'https://dinesafesd.com';
export const SITE_NAME = 'DineSafeSD';
export const SOCIAL_IMAGE = `${SITE_ORIGIN}/icon-512.png`;

export interface PageMeta {
  title: string;
  description: string;
  /** Site-relative canonical path, e.g. "/r/abc". */
  path: string;
  noindex?: boolean;
}

/**
 * Head tags for every static route, main site and Wyoming preview. The main
 * site's wording follows the Wyoming switch; /wy pages are never indexed.
 */
export function buildStaticMeta(wyOnMain: boolean = WYOMING_ON_MAIN_SITE): Record<string, PageMeta> {
  const main = scopeCopy('sd', wyOnMain);
  const wy = scopeCopy('wy', wyOnMain);
  return {
    '/': {
      title: main.homeTitle,
      description: main.homeIntro,
      path: '/',
    },
    '/search': {
      title: main.searchTitle,
      description: main.searchDescription,
      path: '/search',
    },
    '/latest': {
      title: main.latestTitle,
      description: main.latestDescription,
      path: '/latest',
    },
    '/about': {
      title: 'About DineSafeSD — data sources, coverage, and score guide',
      description:
        'Where DineSafeSD inspection data comes from, what it covers, its known gaps, and how scores and severity labels are shown.',
      path: '/about',
    },
    '/privacy': {
      title: 'Privacy Policy | DineSafeSD',
      description: 'DineSafeSD has no accounts, analytics, advertising, or tracking. Saved restaurants stay on your device.',
      path: '/privacy',
    },
    '/terms': {
      title: 'Terms of Use | DineSafeSD',
      description: `Terms of use for DineSafeSD, a free viewer for public ${main.region} restaurant inspection records.`,
      path: '/terms',
    },
    '/support': {
      title: 'Support | DineSafeSD',
      description: 'Get help with DineSafeSD or report a data or map problem.',
      path: '/support',
    },
    [WY_BASE]: { title: wy.homeTitle, description: wy.homeIntro, path: WY_BASE, noindex: true },
    [`${WY_BASE}/search`]: {
      title: wy.searchTitle,
      description: wy.searchDescription,
      path: `${WY_BASE}/search`,
      noindex: true,
    },
    [`${WY_BASE}/latest`]: {
      title: wy.latestTitle,
      description: wy.latestDescription,
      path: `${WY_BASE}/latest`,
      noindex: true,
    },
  };
}

export const STATIC_META: Record<string, PageMeta> = buildStaticMeta();

/** The main site's introduction (South Dakota while Wyoming is concealed). */
export const HOME_INTRO = STATIC_META['/'].description;

/** The meta for a scope's map, search or latest page. */
export function scopeMeta(scope: Scope, route: '/' | '/search' | '/latest'): PageMeta {
  return STATIC_META[scopePath(scope, route)];
}

export const NOT_FOUND_META: PageMeta = {
  title: 'Page not found | DineSafeSD',
  description: 'This page does not exist on DineSafeSD.',
  path: '/',
  noindex: true,
};

export function restaurantPath(id: string): string {
  return `/r/${encodeURIComponent(id)}`;
}

export function longDate(iso: string): string {
  return format(parseISO(iso), 'MMMM d, yyyy');
}

/**
 * Head tags for a restaurant page. While Wyoming is concealed, Wyoming
 * restaurant pages are kept out of search engines (noindex, no sitemap).
 */
export function restaurantMeta(r: RestaurantDetail, wyOnMain: boolean = WYOMING_ON_MAIN_SITE): PageMeta {
  const where = `${r.city}, ${r.state}`;
  const agency = officialSource(r).agency;
  const latest = r.inspections[0];
  const parts: string[] = [];
  if (latest) {
    const f = inspectionFindings(latest, r.source);
    const bits = [`Latest inspection ${longDate(latest.date)}`];
    if (latest.score != null) bits.push(`score ${latest.score} out of 100`);
    else if (latest.compliance === 'in') bits.push('found in compliance');
    else if (latest.compliance === 'out') bits.push('found out of compliance');
    if (f.kind === 'itemized' || f.kind === 'count-only') {
      const n = f.kind === 'itemized' && f.listed !== null ? f.listed : f.count;
      bits.push(`${n} violation${n === 1 ? '' : 's'} recorded`);
    } else if (f.kind === 'none-recorded') {
      bits.push('no violations recorded');
    }
    parts.push(bits.join(', ') + '.');
  } else {
    parts.push('No inspections on record yet.');
  }
  parts.push(`Inspection history for ${r.name}, ${r.address}, ${where}, from the ${agency}.`);
  return {
    title: `${r.name} — ${where} health inspections | ${SITE_NAME}`,
    description: parts.join(' '),
    path: restaurantPath(r.id),
    ...(isWyomingRecord(r) && !wyOnMain ? { noindex: true } : {}),
  };
}

/**
 * Structured data limited to what the page actually states: a web page about
 * a named business at an address. Inspection scores are deliberately not
 * expressed as ratings or reviews — they are neither.
 */
export function restaurantJsonLd(r: RestaurantDetail, meta: PageMeta): Record<string, unknown> {
  const business: Record<string, unknown> = {
    '@type': 'LocalBusiness',
    name: r.name,
    address: {
      '@type': 'PostalAddress',
      streetAddress: r.address,
      addressLocality: r.city,
      addressRegion: r.state,
      ...(r.zip_code ? { postalCode: r.zip_code } : {}),
      addressCountry: 'US',
    },
  };
  if (r.phone) business.telephone = r.phone;
  if (isVerifiedLocation(r as Restaurant)) {
    business.geo = { '@type': 'GeoCoordinates', latitude: r.latitude, longitude: r.longitude };
  }
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: meta.title,
    description: meta.description,
    url: SITE_ORIGIN + meta.path,
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_ORIGIN + '/' },
    ...(r.latest_inspection_date ? { dateModified: r.latest_inspection_date } : {}),
    about: business,
  };
}
