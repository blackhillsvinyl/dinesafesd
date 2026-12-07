import { scopeCopy } from '../lib/scope';
import type { Scope } from '../lib/scope';

/**
 * The short note on /wy pages. Router-free, so the prerendered pages carry
 * the same banner. Renders nothing on the main site.
 */
export default function ScopeBanner({ scope }: { scope: Scope }) {
  const banner = scopeCopy(scope).banner;
  if (!banner) return null;
  return (
    <div className="map-intro scope-banner" role="note">
      <p>
        <strong>{banner.lead}</strong> {banner.text}
      </p>
    </div>
  );
}
