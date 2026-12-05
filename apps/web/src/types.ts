// Shapes of the static JSON published by the pipeline
// (services/data-pipeline/src/lib/store.ts). Mirrors apps/mobile/types/index.ts.

/** The In/Out result an agency publishes instead of a score (Wyoming state portal). */
export type Compliance = 'in' | 'out';

export interface Restaurant {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  zip_code: string | null;
  phone: string | null;
  latitude: number;
  longitude: number;
  source: string;
  latest_score: number | null;
  /**
   * Latest inspection's official In/Out result. Null when the agency
   * publishes none; absent on files written before the field existed.
   */
  latest_compliance?: Compliance | null;
  latest_inspection_date: string | null;
  average_score: number | null;
  inspection_count: number;
  has_critical_violations: boolean;
  violation_categories: string[];
  score_history: ScorePoint[];
  score_trend: 'up' | 'down' | 'flat' | null;
  violation_history: ViolationPoint[];
  violation_trend: 'up' | 'down' | 'flat' | null;
  geo_precision?: 'rooftop' | 'address' | 'street' | 'city' | null;
  source_address?: string | null;
}

export interface ScorePoint {
  date: string;
  score: number;
}

export interface ViolationPoint {
  date: string;
  count: number;
}

export interface Violation {
  code: string;
  description: string;
  // 'unclassified': the source publishes no severity for this violation.
  // 'major' only exists in files written before severity rules 2.
  severity: 'critical' | 'major' | 'minor' | 'unclassified';
  corrected: boolean;
}

export interface Inspection {
  date: string; // YYYY-MM-DD
  score: number | null;
  /** Official In/Out result for this inspection, where the agency publishes one. */
  compliance?: Compliance | null;
  grade: string | null;
  inspection_type: string | null;
  comments: string;
  // Count published by the source even when the individual violations were
  // not fetched. Absent/null means the count itself is unknown.
  violation_count?: number | null;
  violations: Violation[];
}

export interface RestaurantDetail extends Restaurant {
  inspections: Inspection[]; // newest first
}

export interface SourceRun {
  // 'partial': the run saved what it read but could not read everything
  status: 'success' | 'partial' | 'failure';
  finished_at: string;
  restaurants_upserted: number | null;
  inspections_upserted: number | null;
  error: string | null;
}

export interface RestaurantIndex {
  updated_at: string;
  /** Pipeline severity rules the whole dataset follows (absent = 1). */
  severity_rules?: number;
  sources: Record<string, SourceRun>;
  restaurants: Restaurant[];
}
