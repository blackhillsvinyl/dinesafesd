import type { Restaurant } from '../types';

// Official record locations. SWEEPS detail pages are plain GET URLs keyed by
// the site id we already store, so they can be deep linked. The SD DOH portal
// is an ASP.NET WebForms search (results only via postback), so the best we
// can do there is open its public search page and hand over the exact name.

export const SWEEPS_HOME = 'https://sweepsdata.siouxfalls.gov/';
// Every establishment on the SWEEPS list uses this facility type (the same
// value the pipeline follows in sync-sioux-falls.ts).
const SWEEPS_FAC_TYPE = '16F';
// The portal root is a licensee login page; this is the public search.
export const SD_DOH_SEARCH =
  'https://sddoh.safefoodinspection.com/Inspection/publicinspectionsearch.aspx';
// Wyoming's state portal runs on the same platform as SD DOH: a postback
// search with no per-establishment URL.
export const WY_WDA_SEARCH =
  'https://wda.safefoodinspection.com/Inspection/publicinspectionsearch.aspx';

// Wyoming's local health departments (Cheyenne, Casper, Jackson) publish on
// MyHealthDepartment, which has a page per permit. Our record id is the
// source key, an underscore, and the permit id lower-cased.
const MHD_BASE = 'https://inspections.myhealthdepartment.com';
const MHD_AGENCIES: Record<string, { slug: string; agency: string }> = {
  wy_laramie_county: { slug: 'cheyenne-laramie', agency: 'Cheyenne-Laramie County Health Department' },
  wy_natrona_county: { slug: 'casper-natrona', agency: 'Casper-Natrona County Health Department' },
  wy_teton_county: { slug: 'tetonwy', agency: 'Teton County Health Department' },
};

/** Wyoming agencies publish no numeric inspection score. */
export function publishesScores(source: string): boolean {
  return !source.startsWith('wy_');
}

export interface OfficialSource {
  agency: string;
  portalName: string;
  url: string;
  /** True when url opens this establishment's own record. */
  deepLink: boolean;
}

export function officialSource(r: Pick<Restaurant, 'id' | 'source'>): OfficialSource {
  if (r.source === 'sf_sweeps') {
    const siteId = /^sf_sweeps_(\d+)$/.exec(r.id)?.[1];
    return {
      agency: 'City of Sioux Falls Health Department',
      portalName: 'Sioux Falls SWEEPS database',
      url: siteId
        ? `${SWEEPS_HOME}Restaurant_Detail.aspx?SiteID=${siteId}&FacType=${SWEEPS_FAC_TYPE}&inv=1`
        : SWEEPS_HOME,
      deepLink: !!siteId,
    };
  }
  const mhd = MHD_AGENCIES[r.source];
  if (mhd) {
    const prefix = `${r.source}_`;
    const permit = r.id.startsWith(prefix) ? r.id.slice(prefix.length).toUpperCase() : '';
    const home = `${MHD_BASE}/${mhd.slug}/`;
    return {
      agency: mhd.agency,
      portalName: `${mhd.agency} inspection site`,
      url: permit ? `${home}permit/?permitID=${encodeURIComponent(permit)}` : home,
      deepLink: !!permit,
    };
  }
  if (r.source === 'wy_wda') {
    return {
      agency: 'Wyoming Department of Agriculture, Consumer Health Services',
      portalName: 'Wyoming Consumer Health Services inspection search',
      url: WY_WDA_SEARCH,
      deepLink: false,
    };
  }
  return {
    agency: 'South Dakota Department of Health',
    portalName: 'SD DOH public inspection search',
    url: SD_DOH_SEARCH,
    deepLink: false,
  };
}
