/**
 * Per-state settings for the safefoodinspection.com public inspection portal.
 * One source (safefood-portal.ts) reads every state through these.
 */
export interface PortalConfig {
  /** Source id recorded on every restaurant and in index.json run records. */
  sourceId: string;
  /** Two-letter state code as the portal prints it in addresses. */
  state: string;
  agency: string;
  searchUrl: string;
  counties: string[];
  /** Value for the classification dropdown; null where the portal has none. */
  classification: string | null;
  /** What the fourth results column holds. */
  resultColumn: 'score' | 'compliance';
  /** The portal errors on a county search with no dates: walk year windows. */
  requireDateRangeWithCounty: boolean;
  /** First year of published history, for the year windows. */
  firstYear: number;
  searchTimeoutMs: number;
  /** No classification filter: decide food vs non-food from the report PDF. */
  classifyFromReport: boolean;
  /**
   * The portal prints the violations link with no text when a clean
   * inspection (score 100, or In compliance) has none — there is no
   * "Violation(s) 0". See portalViolationCount.
   */
  emptyViolationsLinkMeansZero: boolean;
  /** City names matched before the double-space split. */
  multiWordCities: string[];
  /**
   * How a new record gets coordinates. 'town-anchor' = placed at its town
   * (no pin) until the geo jobs verify the exact location.
   */
  locate: 'sd-validated' | 'town-anchor';
  /** Fallback coordinates for a record with no verified location. */
  center: { lat: number; lng: number };
  countyCenters: Record<string, { lat: number; lng: number }>;
}

export const SD_PORTAL: PortalConfig = {
  sourceId: 'sd_doh',
  state: 'SD',
  agency: 'South Dakota Department of Health',
  searchUrl: 'https://sddoh.safefoodinspection.com/Inspection/publicinspectionsearch.aspx',
  counties: [
    'Aurora', 'Beadle', 'Bennett', 'Bon Homme', 'Brookings', 'Brown', 'Brule',
    'Buffalo', 'Butte', 'Campbell', 'Charles Mix', 'Clark', 'Clay', 'Codington',
    'Corson', 'Custer', 'Davison', 'Day', 'Deuel', 'Dewey', 'Douglas', 'Edmunds',
    'Fall River', 'Faulk', 'Grant', 'Gregory', 'Haakon', 'Hamlin', 'Hand',
    'Hanson', 'Harding', 'Hughes', 'Hutchinson', 'Hyde', 'Jackson', 'Jerauld',
    'Jones', 'Kingsbury', 'Lake', 'Lawrence', 'Lincoln', 'Lyman', 'Marshall',
    'McCook', 'McPherson', 'Meade', 'Mellette', 'Miner', 'Minnehaha', 'Moody',
    'Oglala Lakota', 'Pennington', 'Perkins', 'Potter', 'Roberts', 'Sanborn',
    'Spink', 'Stanley', 'Sully', 'Todd', 'Tripp', 'Turner', 'Union', 'Walworth',
    'Yankton', 'Ziebach',
  ],
  classification: 'Food',
  resultColumn: 'score',
  requireDateRangeWithCounty: false,
  firstYear: 2015,
  searchTimeoutMs: 120_000,
  classifyFromReport: false,
  // Checked 2026-12-05/06: every score-100 row has an empty link, and waiting
  // on its popup timed out and marked each daily run partial.
  emptyViolationsLinkMeansZero: true,
  multiWordCities: [
    'Rapid City', 'Sioux Falls', 'North Sioux City', 'Box Elder',
    'Belle Fourche', 'Hot Springs', 'Fort Pierre', 'Dell Rapids',
    'Black Hawk', 'Hill City', 'Lead Deadwood', 'Pine Ridge',
    'Eagle Butte', 'Elk Point', 'Tea Area', 'Dakota Dunes',
    'Whitewood', 'Summerset', 'Colonial Pine Hills',
  ],
  locate: 'sd-validated',
  center: { lat: 44.3668, lng: -100.3538 },
  countyCenters: {
    Minnehaha: { lat: 43.5461, lng: -96.7313 },
    Pennington: { lat: 44.0806, lng: -103.231 },
    Lincoln: { lat: 43.2802, lng: -96.7219 },
    Brown: { lat: 45.4606, lng: -98.4648 },
    Brookings: { lat: 44.3114, lng: -96.7984 },
    Codington: { lat: 44.9078, lng: -97.0892 },
    Lawrence: { lat: 44.39, lng: -103.8589 },
    Meade: { lat: 44.57, lng: -102.49 },
    Davison: { lat: 43.6735, lng: -98.0657 },
    Yankton: { lat: 42.8839, lng: -97.3973 },
  },
};

export const WY_PORTAL: PortalConfig = {
  sourceId: 'wy_wda',
  state: 'WY',
  agency: 'Wyoming Department of Agriculture, Consumer Health Services',
  searchUrl: 'https://wda.safefoodinspection.com/Inspection/publicinspectionsearch.aspx',
  // Every county in the portal's list except Sweetwater (a local program
  // that publishes nothing here) and the portal's "UNKNOWN" entry. Laramie,
  // Natrona and Teton hold only a few state-inspected establishments.
  counties: [
    'Albany', 'Big Horn', 'Campbell', 'Carbon', 'Converse', 'Crook', 'Fremont',
    'Goshen', 'Hot Springs', 'Johnson', 'Laramie', 'Lincoln', 'Natrona',
    'Niobrara', 'Park', 'Platte', 'Sheridan', 'Sublette', 'Teton', 'Uinta',
    'Washakie', 'Weston',
  ],
  classification: null,
  resultColumn: 'compliance',
  // County-only searches returned HTTP 500 and date-only searches returned a
  // false "no records" (checked 2026-12-05); county plus dates works.
  requireDateRangeWithCounty: true,
  firstYear: 2015,
  // Searches took 6-108 s when checked
  searchTimeoutMs: 240_000,
  classifyFromReport: true,
  emptyViolationsLinkMeansZero: true,
  // Every Wyoming address seen has a double space before the city, which the
  // split handles for any city. A name list would risk reading a street like
  // "GREEN RIVER RD" as the city, so there is none.
  multiWordCities: [],
  locate: 'town-anchor',
  center: { lat: 43.0, lng: -107.55 },
  countyCenters: {},
};

export function portalForState(state: 'sd' | 'wy'): PortalConfig {
  return state === 'wy' ? WY_PORTAL : SD_PORTAL;
}
