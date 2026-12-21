import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSearchIndex, normalize, rankRestaurants, searchRestaurants } from '../search';
import type { Restaurant } from '../../types';

const place = (name: string, city: string, latest_score: number | null, address = '1 MAIN ST'): Restaurant =>
  ({ id: `${name}-${city}`, name, city, address, state: 'SD', zip_code: null, latest_score }) as Restaurant;

// The case reported from the live site: typing "social" did not show
// THE SOCIAL HOUSE (Rapid City, score 85) until "the social" was typed.
const SOCIAL = [
  place('JACK ROSE SOCIAL CLUB STEEL', 'Sioux Falls', 96),
  place('THE W SOCIAL HOUSE', 'Vermillion', 95),
  place('UNION SOCIAL', 'Harrisburg', 95),
  place('JACK ROSE SOCIAL CLUB', 'Sioux Falls', 95),
  place('DEADWOOD SOCIAL CLUB', 'Deadwood', 87),
  place('THE SOCIAL HOUSE', 'Rapid City', 85),
  place('OAHE SOFTBALL ASSOCIATION', 'Pierre', 100),
];

describe('search ranking', () => {
  const index = buildSearchIndex(SOCIAL);
  const names = (q: string) => rankRestaurants(index, q).map((r) => r.name);

  it('does not rank by inspection score', () => {
    const top = names('social');
    // the name that starts with the query (ignoring "the") leads, then the shortest name
    expect(top.slice(0, 2)).toEqual(['THE SOCIAL HOUSE', 'UNION SOCIAL']);
    // identical data with the scores reversed gives the identical order
    const flipped = buildSearchIndex(SOCIAL.map((r) => ({ ...r, latest_score: 181 - (r.latest_score ?? 0) })));
    expect(rankRestaurants(flipped, 'social').map((r) => r.name)).toEqual(top);
  });

  it('finds every "social" restaurant and nothing else', () => {
    expect(names('social')).toHaveLength(6);
    expect(names('social')).not.toContain('OAHE SOFTBALL ASSOCIATION');
  });

  it('ignores a leading "the" when deciding what a name starts with', () => {
    expect(names('social house')[0]).toBe('THE SOCIAL HOUSE');
    expect(names('the social')[0]).toBe('THE SOCIAL HOUSE');
  });

  it('ranks a whole word above the start of a word above a fragment', () => {
    const idx = buildSearchIndex([
      place('ANTISOCIAL CLUB', 'Pierre', 99),
      place('SOCIALITE CAFE', 'Pierre', 99),
      place('THE SOCIAL', 'Pierre', 70),
    ]);
    expect(rankRestaurants(idx, 'social').map((r) => r.name)).toEqual(['THE SOCIAL', 'SOCIALITE CAFE', 'ANTISOCIAL CLUB']);
  });

  it('still tolerates a typo and matches across name and city', () => {
    expect(names('socail deadwood')).toEqual(['DEADWOOD SOCIAL CLUB']);
    expect(searchRestaurants(index, 'social', 3)).toHaveLength(3);
  });
});

describe('search on the published data', () => {
  const all: Restaurant[] = JSON.parse(
    readFileSync(new URL('../../../public/data/index.json', import.meta.url), 'utf8')
  ).restaurants;
  const index = buildSearchIndex(all);

  it('returns every published Papa Murphys location regardless of apostrophe style', () => {
    const expected = all.filter(r => /papa murphy['’`]?s/i.test(r.name));
    expect(expected.length).toBeGreaterThan(1);
    const plain = rankRestaurants(index, 'Papa Murphys');
    expect(plain).toEqual(expect.arrayContaining(expected));
    for (const query of ["Papa Murphy's", 'Papa Murphy’s', 'Papa Murphy`s']) {
      expect(rankRestaurants(index, query)).toEqual(plain);
    }
  });

  it('uses the same search key after removing punctuation from every published name', () => {
    const changed = all.filter(r => /[\p{P}\p{S}]/u.test(r.name));
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.filter(r => normalize(r.name) !== normalize(r.name.replace(/[\p{P}\p{S}]/gu, '')))).toEqual([]);
  });

  it.each([['A&W', 'AW'], ['A & W', 'AW'], ['B.B.Q.', 'BBQ'], ['Hy-Vee', 'Hyvee'],
    ['Hy–Vee', 'Hyvee'], ['Papa Murphy’s', 'Papa Murphys'], ['Pizza/Ranch', 'PizzaRanch']])(
    'returns the same ordered IDs and suggestions for %s and %s', (query, plain) => {
      const ids = (q: string) => rankRestaurants(index, q).map(r => r.id);
      const expected = ids(plain);
      expect(expected.length).toBeGreaterThan(0);
      expect(ids(query)).toEqual(expected);
      expect(searchRestaurants(index, query, 8).map(r => r.id)).toEqual(expected.slice(0, 8));
    }
  );

  it('shows THE SOCIAL HOUSE within the first eight results for "social"', () => {
    const top = rankRestaurants(index, 'social').slice(0, 8).map((r) => `${r.name}, ${r.city}`);
    expect(top).toContain('THE SOCIAL HOUSE, Rapid City');
  });
});

describe('punctuation-independent restaurant lookup', () => {
  const variants = ["Papa Murphy's", 'Papa Murphys', 'Papa Murphy’s', 'Papa Murphy`s', 'Papa Murphyʼs'];
  const rows = variants.map((name, i) => place(name, 'Pierre', 90 + i));
  const index = buildSearchIndex([...rows, place('Papa Johns', 'Pierre', 99)]);

  it.each(variants)('keeps every spelling in the same order for %s', query => {
    expect(rankRestaurants(index, query)).toEqual(rows);
    expect(searchRestaurants(index, query, 2)).toEqual(rows.slice(0, 2));
  });

  it.each([['A&W', 'AW'], ['Hy-Vee', 'hyvee'], ['B.B.Q.', 'bbq'], ['O’Neil’s', 'oneils']])(
    'finds %s with or without punctuation', (name, plain) => {
      const places = [place(name, 'Pierre', 95), place(plain, 'Huron', 96)];
      const indexed = buildSearchIndex(places);
      for (const q of [name, plain]) expect(new Set(rankRestaurants(indexed, q))).toEqual(new Set(places));
    }
  );

  it('ranks joined initials above fragments without joining unrelated words', () => {
    const restaurant = place('A & W', 'Pierre', 90);
    const fragment = place('Outlaw', 'Pierre', 92);
    const idx = buildSearchIndex([place('Pizza World', 'Pierre', 93), fragment, restaurant]);
    expect(rankRestaurants(idx, 'aw')).toEqual([restaurant, fragment]);
  });

  it('ignores punctuation alone and still matches a city and typo together', () => {
    expect(rankRestaurants(index, '’.-!')).toEqual([]);
    expect(rankRestaurants(index, 'murphsy peirre')).toEqual(rows);
  });
});
