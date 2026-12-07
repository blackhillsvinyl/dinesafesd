import { useQuery } from '@tanstack/react-query';
import { fetchIndex } from './api';
import { scopeIndex } from './scope';
import type { Scope } from './scope';
import type { RestaurantIndex } from '../types';

// Stable selectors, so React Query keeps each scope's view of the shared
// index until the index itself changes.
const SELECT: Record<Scope, (index: RestaurantIndex) => RestaurantIndex> = {
  sd: (index) => scopeIndex(index, 'sd'),
  wy: (index) => scopeIndex(index, 'wy'),
};

/** The restaurant index, limited to the rows and sources a scope shows. */
export function useScopedIndex(scope: Scope) {
  return useQuery({
    queryKey: ['restaurant-index'],
    queryFn: fetchIndex,
    staleTime: 1000 * 60 * 60,
    select: SELECT[scope],
  });
}
