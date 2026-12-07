import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import ScopeBanner from '../ScopeBanner';
import ResultCard from '../ResultCard';
import PlaceTag from '../PlaceTag';
import { row, wyRow } from '../../lib/__tests__/fixtures';

const html = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
const text = (s: string) => s.replace(/<[^>]*>/g, '');

describe('Wyoming preview banner', () => {
  it('says this is a preview and that unlocated places are listed but not mapped', () => {
    const out = text(html(<ScopeBanner scope="wy" />));
    expect(out).toBe(
      'Preview of Wyoming coverage. Places without a verified location are listed but not yet on the map.'
    );
  });

  it('is absent on the main site', () => {
    expect(html(<ScopeBanner scope="sd" />)).toBe('');
  });
});

describe('on-the-map tag', () => {
  it('states in words whether a place is on the map', () => {
    expect(text(html(<PlaceTag placement="on-map" />))).toContain('On the map');
    expect(text(html(<PlaceTag placement="not-located" />))).toContain('Not on the map yet');
  });

  it('appears on result cards only when asked (Wyoming preview)', () => {
    const unlocated = wyRow({ geo_precision: 'city' });
    const pinned = wyRow({ id: 'wy_wda_pinned', geo_precision: 'address' });
    expect(text(html(<ResultCard restaurant={unlocated} placement />))).toContain('Not on the map yet');
    expect(text(html(<ResultCard restaurant={pinned} placement />))).toContain('On the map');
    expect(text(html(<ResultCard restaurant={unlocated} />))).not.toMatch(/on the map/i);
    expect(text(html(<ResultCard restaurant={row()} />))).not.toMatch(/on the map/i);
  });
});
