import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import ResultPill from '../ResultPill';
import ResultCard from '../ResultCard';
import StackPicker from '../StackPicker';
import QuickView from '../QuickView';
import { COMPLIANCE_THEMES } from '../../scoring';
import { row, wyRow } from '../../lib/__tests__/fixtures';

const html = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);

describe('ResultPill', () => {
  it('shows a score exactly as before', () => {
    const out = html(<ResultPill className="score-pill" score={97} />);
    expect(out).toContain('class="score-pill"');
    expect(out).toContain('97<span class="sr-only"> out of 100</span>');
  });

  it('shows a published compliance result with no number', () => {
    const out = html(<ResultPill className="score-pill" score={null} compliance="out" />);
    expect(out).toContain('class="score-pill is-compliance"');
    expect(out).toContain('Out of compliance');
    expect(out).toContain(COMPLIANCE_THEMES.out.markerColor);
    // The visible text carries no number (the inline color values do have digits)
    expect(out.replace(/<[^>]*>/g, '')).not.toMatch(/\d/);
  });

  it('shows a dash and says so when nothing is published', () => {
    const out = html(<ResultPill className="sp-score" score={null} compliance={null} />);
    expect(out).toContain('<span aria-hidden="true">—</span>');
    expect(out).toContain('<span class="sr-only">No score published</span>');
  });
});

describe('result lists', () => {
  it('result card: Wyoming place shows its compliance result, the state, and no /100', () => {
    const out = html(<ResultCard restaurant={wyRow()} date />);
    expect(out).toContain('In compliance');
    expect(out).toContain('224 S Main ST, Lusk, WY');
    expect(out).toContain('No violations recorded');
    expect(out).not.toContain('out of 100');
  });

  it('result card: a place with neither a score nor a result shows the count and a neutral dash', () => {
    const r = wyRow({
      id: 'wy_laramie_county_CO211202',
      source: 'wy_laramie_county',
      latest_compliance: null,
      violation_history: [{ date: '2026-11-19', count: 3 }],
    });
    const out = html(<ResultCard restaurant={r} />);
    expect(out).toContain('3 violations recorded');
    expect(out).toContain('No score published');
    expect(out).not.toContain('compliance');
  });

  it('result card: South Dakota place is unchanged', () => {
    const out = html(<ResultCard restaurant={row({ latest_score: 96 })} />);
    expect(out).toContain('96<span class="sr-only"> out of 100</span>');
  });

  it('stack picker rows use the same pill', () => {
    const out = html(<StackPicker restaurants={[row(), wyRow({ latest_compliance: 'out' })]} onPick={() => {}} onClose={() => {}} />);
    expect(out).toContain('Out of compliance');
    expect(out).toContain('96<span class="sr-only"> out of 100</span>');
  });

  it('quick view: compliance replaces the number and the /100', () => {
    const out = html(<QuickView restaurant={wyRow()} onClose={() => {}} />);
    expect(out).toContain('class="qv-score is-compliance"');
    expect(out).toContain('In compliance');
    expect(out).not.toContain('/100');
    expect(out).not.toContain('No score published');
  });

  it('quick view: a scored place still shows its number over 100', () => {
    const out = html(<QuickView restaurant={row({ latest_score: 88 })} onClose={() => {}} />);
    expect(out).toContain('>88<');
    expect(out).toContain('/100');
  });
});
