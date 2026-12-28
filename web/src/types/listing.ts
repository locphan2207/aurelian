export type GradeKey = 'excellent' | 'good' | 'fair' | 'weak' | 'avoid' | 'unscored';

export type PriceFlag = 'low' | 'too_cheap' | null;

export type ListingCondition = 'fixer' | 'remodeled' | 'unknown';

export type TabId = 'list' | 'map' | 'saved';

export type SortOption =
  | 'score_desc'
  | 'price_asc'
  | 'price_desc'
  | 'under_desc'
  | 'sqft_desc'
  | 'lot_desc'
  | 'yard_desc'
  | 'newest'
  | 'oldest';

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

export interface NearbyResale {
  address: string;
  city: string;
  dist_mi: number;
  buy_date: string;
  buy_price: number;
  sell_date: string;
  sell_price: number;
  days_between: number;
  gap: number;
  left_after_costs: number;
  sqft: number | null;
  beds: number | null;
  baths: number | null;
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
  estimate_low?: number | null;
  estimate_high?: number | null;
  estimate_confidence: 'high' | 'medium' | 'low' | 'none' | string;
  comps_used: number;
  comps: string | CompItem[] | null;
  nearby_resales?: NearbyResale[];
  recent_sales_gap?: boolean | null;
  condition?: ListingCondition;
  condition_quote?: string | null;
  repair_light_low?: number | null;
  repair_light_high?: number | null;
  repair_mid_low?: number | null;
  repair_mid_high?: number | null;
  offer: number | null;
  score: number | null;
  label: string;
  too_cheap: boolean;
  price_flag?: PriceFlag;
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

  // Optional v4 grading, hazard, rate, and rental fields (gracefully fall back on older docs)
  raw_score?: number | null;
  cap_reason?: string | null;
  miss_pct?: number | null;
  ceiling_estimate?: number | null;
  offer_discount_pct?: number | null;
  recent_flip?: boolean | null;
  rail_ft?: number | null;
  hv_power_ft?: number | null;
  active_well_ft?: number | null;
  corner_lot?: boolean | null;
  cul_de_sac?: boolean | null;
  detached_struct_sqft?: number | null;
  shared_building?: boolean | null;
  flood_ins_mo?: number | null;
  rate_now?: number | null;
  rate_low?: number | null;
  comp_rate?: number | null;
  monthly_low_rate?: number | null;
  monthly_offer?: number | null;
  buydown_credit?: number | null;
  buydown_rate?: number | null;
  monthly_buydown?: number | null;
  buy_now_refi_win_mo?: number | null;
  prop13_annual_save?: number | null;
  bargain_leverage?: 'strong' | 'moderate' | 'tight' | string | null;
  bargain_note?: string | null;
  rent_house?: number | null;
  rent_house_low?: number | null;
  rent_house_high?: number | null;
  rent_source?: string | null;
  rent_is_rough_guess?: boolean | null;
  rent_adu?: number | null;
  adu_build_cost?: number | null;
  adu_loan_monthly?: number | null;
  net_monthly_with_adu?: number | null;
  breakeven_rate?: number | null;
  zip_rent_growth_pct?: number | null;

  // Optional 7-check school, neighborhood, park, grocery/mall, and adjacency fields
  p_schools?: number | null;
  why_schools?: string | null;
  school_score?: number | null;
  elem_school?: string | null;
  mid_school?: string | null;
  high_school?: string | null;
  school_district?: string | null;
  tract_owner_pct?: number | null;
  tract_vacancy_pct?: number | null;
  park_ft?: number | null;
  park_name?: string | null;
  grocery_mi?: number | null;
  grocery_name?: string | null;
  groceries_1mi?: number | null;
  mall_mi?: number | null;
  mall_name?: string | null;
  dining_half_mi?: number | null;
  retail_adj_ft?: number | null;
  industrial_ft?: number | null;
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
  strongBargainOnly: boolean;
  hideRecentFlips: boolean;
  hideNuisances: boolean;
  topSchoolsOnly: boolean;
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
  strongBargainOnly: false,
  hideRecentFlips: false,
  hideNuisances: false,
  topSchoolsOnly: false,
  searchQuery: '',
};

export const INITIAL_FILTERS: FilterState = {
  ...DEFAULT_FILTERS,
  minScore: 80,
};
