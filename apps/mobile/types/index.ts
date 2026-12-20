import type { Restaurant } from '@dinesafe/inspection/types';
export * from '@dinesafe/inspection/types';

export interface RestaurantWithDistance extends Restaurant {
  distanceMeters: number;
}

export interface FilterState {
  minScore: number;
  maxDistance: number;
  recentOnly: boolean;
  hideCritical: boolean;
  violationTypes: string[];
}

export type SortOption = 'score' | 'distance' | 'recent';
