import { PLACEMENT_LABEL } from '../lib/geo';
import type { MapPlacement } from '../lib/geo';

/**
 * Says in words whether a listed place is on the map. A place on the map
 * gets a small pin glyph; one not yet located gets a hollow one. The words
 * carry the meaning; the glyph only helps scanning.
 */
export default function PlaceTag({ placement }: { placement: MapPlacement }) {
  return (
    <span className={`place-tag${placement === 'on-map' ? ' on-map' : ''}`}>
      <span aria-hidden="true">{placement === 'on-map' ? '●' : '○'} </span>
      {PLACEMENT_LABEL[placement]}
    </span>
  );
}
