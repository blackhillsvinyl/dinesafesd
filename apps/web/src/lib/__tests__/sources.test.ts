import { describe, expect, it } from 'vitest';
import { officialSource, publishesScores } from '../sources';
import { sourceNotices } from '../sourceHealth';

describe('Wyoming local health departments', () => {
  const cases = [
    ['wy_laramie_county', 'cheyenne-laramie', 'Cheyenne-Laramie County Health Department'],
    ['wy_natrona_county', 'casper-natrona', 'Casper-Natrona County Health Department'],
    ['wy_teton_county', 'tetonwy', 'Teton County Health Department'],
  ] as const;

  for (const [source, slug, agency] of cases) {
    it(`${source}: names the agency and deep-links the permit record`, () => {
      const s = officialSource({ id: `${source}_co211202`, source });
      expect(s.agency).toBe(agency);
      expect(s.deepLink).toBe(true);
      expect(s.url).toBe(`https://inspections.myhealthdepartment.com/${slug}/permit/?permitID=CO211202`);
      expect(publishesScores(source)).toBe(false);
    });

    it(`${source}: falls back to the agency's portal when the id has no permit`, () => {
      const s = officialSource({ id: source, source });
      expect(s.agency).toBe(agency);
      expect(s.deepLink).toBe(false);
      expect(s.url).toBe(`https://inspections.myhealthdepartment.com/${slug}/`);
    });

    it(`${source}: source-health notices use the agency name`, () => {
      const notices = sourceNotices(
        { sources: { [source]: { status: 'failure', finished_at: '2026-12-01T12:00:00Z', restaurants_upserted: null, inspections_upserted: null, error: 'x' } } },
        new Date('2026-12-02T12:00:00Z')
      );
      expect(notices).toHaveLength(1);
      expect(notices[0]).toContain(agency);
    });
  }

  it('encodes a permit id safely in the link', () => {
    expect(officialSource({ id: 'wy_teton_county_ab 12/3', source: 'wy_teton_county' }).url).toBe(
      'https://inspections.myhealthdepartment.com/tetonwy/permit/?permitID=AB%2012%2F3'
    );
  });

  it('keeps the existing sources as they were', () => {
    expect(officialSource({ id: 'wy_wda_x', source: 'wy_wda' }).deepLink).toBe(false);
    expect(officialSource({ id: 'sf_sweeps_715', source: 'sf_sweeps' }).url).toBe(
      'https://sweepsdata.siouxfalls.gov/Restaurant_Detail.aspx?SiteID=715&FacType=16F&inv=1'
    );
    expect(officialSource({ id: 'sd_doh_x', source: 'sd_doh' }).agency).toBe('South Dakota Department of Health');
  });
});
