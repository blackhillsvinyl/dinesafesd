import { applySeverityRules } from '@dinesafe/inspection/inspection';
export { applySeverityRules };
import type { RestaurantDetail, RestaurantIndex } from '../types';

/** The data file does not exist — as opposed to a network or server failure. */
export class NotFoundError extends Error {
  constructor(path: string) {
    super(`Not found: ${path}`);
    this.name = 'NotFoundError';
  }
}

/** Retry temporary failures a couple of times; never retry "does not exist". */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  return !(error instanceof NotFoundError) && failureCount < 2;
}

// Static data published by the pipeline into public/data/ — served by this
// same site, so all fetches are relative.
async function fetchJson<T>(path: string): Promise<T> {
  const resp = await fetch(`/data${path}`);
  if (resp.status === 404) throw new NotFoundError(path);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${path}`);
  // Only a 404 establishes that a record does not exist. A 200 that is not
  // JSON (an error or maintenance page from the host or a proxy) is an
  // outage: reporting it as "not found" would also mark a real page noindex.
  const type = resp.headers.get('content-type') ?? '';
  if (!type.includes('json')) throw new Error(`Unexpected ${type || 'untyped'} response for ${path}`);
  return resp.json() as Promise<T>;
}

export async function fetchIndex(): Promise<RestaurantIndex> {
  return applySeverityRules(await fetchJson<RestaurantIndex>('/index.json'));
}

export function fetchRestaurant(id: string): Promise<RestaurantDetail> {
  return fetchJson<RestaurantDetail>(`/r/${encodeURIComponent(id)}.json`);
}
