import { SafeFoodPortalSource, type SourceConfig } from './safefood-portal.js';
import { SD_PORTAL } from './portal-configs.js';

/** The South Dakota Department of Health portal. */
export class SDDOHSource extends SafeFoodPortalSource {
  constructor(config: SourceConfig) {
    super(config, SD_PORTAL);
  }
}
