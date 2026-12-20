export type GradeKey = 'excellent' | 'good' | 'fair' | 'weak' | 'avoid' | 'unscored';

export type TabId = 'swipe' | 'list' | 'map' | 'saved';

export type SortOption =
  | 'score_desc'
  | 'price_asc'
  | 'price_desc'
  | 'under_desc'
  | 'yard_desc'
  | 'newest';

export interface CompItem {
  address: string;
  price: number | null;
  priceText: string;
  date: string;
}

export interface PriceHistoryItem {
  date: string;
  price: number;
}

export interface GradeListing {
  id: string;
  address: string;
  city: string;
  state: string;
  zip: string | null;
  type: 'House' | 'Townhouse' | string;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  lot: number | null;
  built: number | null;
  hoa: number | null;
  asking: number;
  days_listed: number | null;
  url: string | null;
  source: string | null;
  lat: number | null;
  lon: number | null;
  estimate: number | null;
  estimate_confidence: 'high' | 'medium' | 'low' | 'none' | string;
  comps_used: number;
  comps: string | CompItem[] | null;
  offer: number | null;
  walk_away: number | null;
  score: number | null;
  label: string;
  too_cheap: boolean;
  checks_with_data: number;
  checks_total: number;
  flags: string | null;
  busy_ft: number | null;
  freeway_ft: number | null;
  well_ft: number | null;
  flood: string | null;
  tsunami: boolean | string | null;
  monthly: number | null;
  per_sqft: number | null;
  per_lot_sqft: number | null;
  per_sqft_vs_city: number | null;
  per_lot_vs_city: number | null;
  free_yard: number | null;
  p_price: number | null;
  why_price: string | null;
  p_lot: number | null;
  why_lot: string | null;
  p_bones: number | null;
  why_bones: string | null;
  p_hazards: number | null;
  why_hazards: string | null;
  p_road: number | null;
  why_road: string | null;
  p_resale: number | null;
  why_resale: string | null;
  reasons: string;
  first_seen_at: string | null;
  graded_at: string | null;
  price_history: PriceHistoryItem[];
  active: boolean;
  market_id: string;
}

export interface FilterState {
  cities: string[];
  types: string[];
  minPrice: number | null;
  maxPrice: number | null;
  minBeds: number | null;
  minFreeYard: number | null;
  minScore: number | null;
  grades: GradeKey[];
  includeUnscored: boolean;
  hideBusyRoad: boolean;
  hideFlood: boolean;
  hideTooCheap: boolean;
  searchQuery: string;
}

export const DEFAULT_FILTERS: FilterState = {
  cities: [],
  types: [],
  minPrice: null,
  maxPrice: null,
  minBeds: null,
  minFreeYard: null,
  minScore: null,
  grades: [],
  includeUnscored: true,
  hideBusyRoad: false,
  hideFlood: false,
  hideTooCheap: false,
  searchQuery: '',
};
