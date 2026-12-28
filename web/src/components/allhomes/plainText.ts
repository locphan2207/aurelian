import type { FilterState, GradeListing, SortOption } from '@/types/listing';
import {
  computeFreeYard,
  computeLotArea,
  fmtShortPrice,
  gradeWord,
  resolvePriceFlag,
} from '@/lib/format';
import { isHighFloodZone } from '@/lib/filter';

export type CheckKey = 'price' | 'lot' | 'schools' | 'bones' | 'hazards' | 'road' | 'resale';

export interface CheckMeta {
  key: CheckKey;
  label: string;
  weightNum: number;
  weight: string;
  weightLabel: string;
  subtitle: string;
}

export const CHECK_META: readonly CheckMeta[] = [
  {
    key: 'price',
    label: 'Price deal',
    weightNum: 30,
    weight: '30%',
    weightLabel: '30% of score',
    subtitle: 'Checks asking price vs. nearby sales & room to remodel',
  },
  {
    key: 'lot',
    label: 'Yard & rental space',
    weightNum: 18,
    weight: '18%',
    weightLabel: '18% of score',
    subtitle: 'Checks open yard left for a small backyard home (ADU)',
  },
  {
    key: 'schools',
    label: 'Schools & neighborhood',
    weightNum: 15,
    weight: '15%',
    weightLabel: '15% of score',
    subtitle: 'Checks assigned public school ratings, homeowner stability & nearby parks',
  },
  {
    key: 'bones',
    label: 'Home age & layout',
    weightNum: 12,
    weight: '12%',
    weightLabel: '12% of score',
    subtitle: 'Checks build era (pipes/paint), bed-to-bath balance & quick flips',
  },
  {
    key: 'hazards',
    label: 'Flood & quake safety',
    weightNum: 9,
    weight: '9%',
    weightLabel: '9% of score',
    subtitle: 'Checks flood insurance zones, quake ground, fire & oil wells',
  },
  {
    key: 'road',
    label: 'Quiet street',
    weightNum: 8,
    weight: '8%',
    weightLabel: '8% of score',
    subtitle: 'Checks distance from freeways, busy traffic, trains, power towers & strip-mall docks',
  },
  {
    key: 'resale',
    label: 'Shops, malls & resale',
    weightNum: 8,
    weight: '8%',
    weightLabel: '8% of score',
    subtitle: 'Checks minutes to groceries & shopping centers, monthly HOA fees & bedroom fit',
  },
] as const;

export interface CheckRowData extends CheckMeta {
  score: number | null;
  reason: string;
}

export interface ScoreCapInfo {
  rawWeighted: number;
  score: number;
  gradeLabel: string;
  reason: string;
}

export interface DetailTag {
  label: string;
  tone: 'positive' | 'caution' | 'warning' | 'neutral';
}

export const CORE_OC_CITIES = [
  'Aliso Viejo',
  'Anaheim',
  'Brea',
  'Buena Park',
  'Costa Mesa',
  'Cypress',
  'Dana Point',
  'Fountain Valley',
  'Fullerton',
  'Garden Grove',
  'Huntington Beach',
  'Irvine',
  'La Habra',
  'La Palma',
  'Laguna Beach',
  'Laguna Hills',
  'Laguna Niguel',
  'Laguna Woods',
  'Lake Forest',
  'Los Alamitos',
  'Mission Viejo',
  'Newport Beach',
  'Orange',
  'Placentia',
  'Rancho Santa Margarita',
  'San Clemente',
  'San Juan Capistrano',
  'Santa Ana',
  'Seal Beach',
  'Stanton',
  'Tustin',
  'Villa Park',
  'Westminster',
  'Yorba Linda',
] as const;

export const SORT_OPTIONS: readonly { value: SortOption; label: string; shortLabel: string; footerLabel: string }[] = [
  {
    value: 'score_desc',
    label: 'Best score first',
    shortLabel: 'Best score',
    footerLabel: 'best score first',
  },
  {
    value: 'price_asc',
    label: 'Cheapest first',
    shortLabel: 'Cheapest',
    footerLabel: 'cheapest first',
  },
  {
    value: 'price_desc',
    label: 'Most expensive',
    shortLabel: 'Highest price',
    footerLabel: 'most expensive first',
  },
  {
    value: 'under_desc',
    label: 'Biggest discount',
    shortLabel: 'Biggest discount',
    footerLabel: 'biggest discount first',
  },
  {
    value: 'sqft_desc',
    label: 'Largest house',
    shortLabel: 'House area',
    footerLabel: 'largest house first',
  },
  {
    value: 'lot_desc',
    label: 'Largest lot',
    shortLabel: 'Lot area',
    footerLabel: 'largest lot first',
  },
  {
    value: 'yard_desc',
    label: 'Largest free yard',
    shortLabel: 'Free yard',
    footerLabel: 'largest free yard first',
  },
  {
    value: 'newest',
    label: 'Newest on market',
    shortLabel: 'Newest',
    footerLabel: 'newest on market first',
  },
  {
    value: 'oldest',
    label: 'Longest on market',
    shortLabel: 'Longest listed',
    footerLabel: 'longest on market first',
  },
];

export const FREE_YARD_TOOLTIP =
  'Open yard left after the house, in sq ft. 2,500+ leaves room for a backyard unit (ADU — a small second home you can rent out) or a big garden.';

export function sortOptionMeta(sortBy: SortOption) {
  return SORT_OPTIONS.find((opt) => opt.value === sortBy) ?? SORT_OPTIONS[0];
}

function capitalizeFirst(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Strips industry jargon and data-vendor names from any raw grader string.
 */
export function sanitizePlainReason(raw: string): string {
  return raw
    .replace(/\barm['’]?s-length\s+comps?\b/gi, 'normal nearby home sales')
    .replace(/\bcomps?\b/gi, 'nearby sales')
    .replace(/\bbuydown\b/gi, 'rate help')
    .replace(/\bbuyer\s+leverage\b/gi, 'room to bargain')
    .replace(/\bcash-flows\s+positive\b/gi, 'rent covers the mortgage')
    .replace(/\beasements?\b/gi, 'underground pipe or wire rules')
    .replace(/\brecent\s+flip\b/gi, 'quick investor markup (resold within 2 years)')
    .replace(/\bFEMA\s+zone\s+V[A-Za-z0-9-]*/gi, 'Coastal flood zone (flood insurance required)')
    .replace(/\bFEMA\s+zone\s+A[A-Za-z0-9-]*/gi, 'Flood insurance required')
    .replace(/\bFEMA\s+zone\s+X\b/gi, 'Low flood risk (flood insurance not required)')
    .replace(/\bFEMA\b/gi, 'flood map')
    .replace(/\bZORI\b/gi, 'local rent data')
    .replace(/\bOverture\b/gi, 'street maps')
    .trim();
}

/**
 * Translates raw grader hazard notes into plain English without data-source names
 * while preserving exact numbers.
 */
function plainHazardReason(raw: string | null, listing: GradeListing): string {
  const floodCostNote =
    listing.flood_ins_mo != null && listing.flood_ins_mo > 0
      ? ` (~$${Math.round(listing.flood_ins_mo)}/mo)`
      : '';

  if (!raw || !raw.trim()) {
    if (isHighFloodZone(listing.flood)) {
      const upper = (listing.flood ?? '').trim().toUpperCase();
      return upper.startsWith('V')
        ? `Coastal flood zone: flood insurance required${floodCostNote}`
        : `High flood risk: flood insurance required${floodCostNote}`;
    }
    return 'Low flood risk: flood insurance not required, no tsunami or oil-well flags';
  }

  const parts = raw
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (/^fema\s+zone\s+x\b/i.test(part)) {
        return 'Low flood risk: flood insurance not required';
      }
      if (/^fema\s+zone\s+v/i.test(part)) {
        return `Coastal flood zone: flood insurance required${floodCostNote}`;
      }
      if (/^fema\s+zone\s+a/i.test(part)) {
        return `Flood insurance required${floodCostNote}`;
      }
      if (lower === 'no flood, tsunami or oil-well flags') {
        return 'Low flood risk: flood insurance not required, no tsunami or oil-well flags';
      }
      if (lower.startsWith('in the tsunami evacuation area')) {
        return 'In the tsunami evacuation area';
      }
      if (lower.startsWith('soft-ground quake zone')) {
        return 'Soft-ground quake zone (same as 88% of local homes)';
      }
      return capitalizeFirst(sanitizePlainReason(part));
    });

  return parts.join('; ');
}

function plainPriceReason(raw: string | null, listing: GradeListing): string {
  if (listing.score == null || listing.estimate == null) {
    return 'Fewer than 3 normal nearby home sales within 1 mile in the past year';
  }
  if (!raw || !raw.trim()) {
    return `Compared against ${listing.comps_used} nearby similar sales`;
  }
  return capitalizeFirst(sanitizePlainReason(raw));
}

function plainLotReason(raw: string | null, listing: GradeListing): string {
  if (raw && raw.trim()) {
    return capitalizeFirst(sanitizePlainReason(raw));
  }
  const yard = computeFreeYard(listing);
  if (isSharedLot(listing)) {
    return listing.type === 'Townhouse'
      ? 'Townhouse: no private yard of your own'
      : 'Shared lot in an HOA complex: no private yard';
  }
  if (yard == null) return 'Lot size not listed';
  if (yard >= 2500) {
    return `${yard.toLocaleString('en-US')} sq ft open yard: room for a backyard unit (ADU)`;
  }
  if (yard >= 1500) {
    return `${yard.toLocaleString('en-US')} sq ft open yard: tight for a separate backyard unit (ADU)`;
  }
  return `${yard.toLocaleString('en-US')} sq ft open yard: too small for a backyard unit (ADU)`;
}

function plainSchoolsReason(raw: string | null | undefined, listing: GradeListing): string {
  if (raw && raw.trim()) {
    return capitalizeFirst(sanitizePlainReason(raw));
  }
  const parts: string[] = [];
  if (listing.school_score != null && Number.isFinite(listing.school_score)) {
    const highSchool = listing.high_school?.trim();
    parts.push(
      highSchool
        ? `Assigned schools rated ${Math.round(listing.school_score)}/100 (${highSchool})`
        : `Assigned schools rated ${Math.round(listing.school_score)}/100`,
    );
  } else if (listing.high_school?.trim()) {
    parts.push(`Assigned high school: ${listing.high_school.trim()}`);
  }
  if (listing.tract_owner_pct != null && Number.isFinite(listing.tract_owner_pct)) {
    parts.push(`${Math.round(listing.tract_owner_pct)}% owner-occupied neighborhood`);
  }
  if (listing.park_ft != null && listing.park_ft <= 1320) {
    const parkName = listing.park_name?.trim();
    parts.push(parkName ? `walk to ${parkName}` : 'walk to a neighborhood park');
  }
  if (parts.length > 0) {
    return capitalizeFirst(parts.join('; '));
  }
  return 'School & neighborhood ratings load on next refresh';
}

function plainBonesReason(raw: string | null, listing: GradeListing): string {
  if (raw && raw.trim()) {
    return capitalizeFirst(sanitizePlainReason(raw));
  }
  if (listing.recent_flip) {
    return 'Quick investor markup (resold within 2 years) — inspect remodel quality closely';
  }
  if (listing.built == null) return 'Year built not listed';
  return `Built ${listing.built}${listing.built < 1978 ? ' (test for lead and asbestos)' : ''}`;
}

function plainRoadReason(raw: string | null, listing: GradeListing): string {
  if (raw && raw.trim()) {
    return capitalizeFirst(sanitizePlainReason(raw));
  }
  if (listing.hv_power_ft != null && listing.hv_power_ft <= 300) {
    return `${Math.round(listing.hv_power_ft)} ft from high-voltage power towers`;
  }
  if (listing.rail_ft != null && listing.rail_ft <= 300) {
    return `${Math.round(listing.rail_ft)} ft from train tracks`;
  }
  if (listing.retail_adj_ft != null && listing.retail_adj_ft <= 150) {
    return `Backs onto a strip-mall lot (${Math.round(listing.retail_adj_ft)} ft away)`;
  }
  if (listing.industrial_ft != null && listing.industrial_ft <= 250) {
    return `Next to an industrial zone (${Math.round(listing.industrial_ft)} ft away)`;
  }
  if (listing.busy_ft != null && listing.busy_ft <= 300) {
    return `${Math.round(listing.busy_ft)} ft from a major road`;
  }
  if (listing.freeway_ft != null && listing.freeway_ft <= 500) {
    return `${Math.round(listing.freeway_ft)} ft from a freeway: air-quality guidance says avoid within 500 ft`;
  }
  return 'Quiet street, away from freeways, major roads, and train tracks';
}

function plainResaleReason(raw: string | null, listing: GradeListing): string {
  if (raw && raw.trim()) {
    return capitalizeFirst(sanitizePlainReason(raw));
  }
  const typeWord = listing.type === 'Townhouse' ? 'Townhouse' : 'House';
  return listing.beds != null ? `${typeWord}, ${listing.beds} beds` : typeWord;
}

export function buildCheckRows(listing: GradeListing): CheckRowData[] {
  const scores: Record<CheckKey, number | null> = {
    price: listing.p_price,
    lot: listing.p_lot,
    schools: listing.p_schools ?? null,
    bones: listing.p_bones,
    hazards: listing.p_hazards,
    road: listing.p_road,
    resale: listing.p_resale,
  };

  const reasons: Record<CheckKey, string> = {
    price: plainPriceReason(listing.why_price, listing),
    lot: plainLotReason(listing.why_lot, listing),
    schools: plainSchoolsReason(listing.why_schools, listing),
    bones: plainBonesReason(listing.why_bones, listing),
    hazards: plainHazardReason(listing.why_hazards, listing),
    road: plainRoadReason(listing.why_road, listing),
    resale: plainResaleReason(listing.why_resale, listing),
  };

  return CHECK_META.map((meta) => ({
    ...meta,
    score: scores[meta.key],
    reason: reasons[meta.key],
  }));
}

/**
 * Detects when a safety or location cap held the home's overall score at least 5 points
 * below the weighted sum of its available checks.
 */
export function computeScoreCapInfo(listing: GradeListing): ScoreCapInfo | null {
  if (listing.score == null) return null;

  let rawWeighted: number | null = null;
  if (listing.raw_score != null && Number.isFinite(listing.raw_score)) {
    rawWeighted = Math.round(listing.raw_score);
  } else {
    const scores: Record<CheckKey, number | null> = {
      price: listing.p_price,
      lot: listing.p_lot,
      schools: listing.p_schools ?? null,
      bones: listing.p_bones,
      hazards: listing.p_hazards,
      road: listing.p_road,
      resale: listing.p_resale,
    };
    let weightedSum = 0;
    let totalWeight = 0;
    for (const meta of CHECK_META) {
      const s = scores[meta.key];
      if (s != null && Number.isFinite(s)) {
        weightedSum += s * meta.weightNum;
        totalWeight += meta.weightNum;
      }
    }
    if (totalWeight > 0) {
      rawWeighted = Math.round(weightedSum / totalWeight);
    }
  }

  if (rawWeighted == null || rawWeighted - listing.score < 5) {
    return null;
  }

  let reason = listing.cap_reason ? sanitizePlainReason(listing.cap_reason) : '';
  if (reason) {
    // Normalize leading phrase so it reads smoothly in "homes <reason> are capped..."
    reason = reason.charAt(0).toLowerCase() + reason.slice(1);
    reason = reason.replace(/\.$/, '');
  } else if (isHighFloodZone(listing.flood)) {
    reason = 'in a mandatory flood-insurance zone';
  } else if (listing.freeway_ft != null && listing.freeway_ft <= 150) {
    reason = `within 150 ft of a freeway (${Math.round(listing.freeway_ft)} ft away)`;
  } else if (
    (listing.active_well_ft != null && listing.active_well_ft <= 150) ||
    (listing.well_ft != null && listing.well_ft <= 150)
  ) {
    const dist = Math.round(listing.active_well_ft ?? listing.well_ft ?? 150);
    reason = `within 150 ft of an oil well (${dist} ft away)`;
  } else if (listing.hv_power_ft != null && listing.hv_power_ft <= 100) {
    reason = `within 100 ft of high-voltage power towers (${Math.round(listing.hv_power_ft)} ft away)`;
  } else if (listing.rail_ft != null && listing.rail_ft <= 100) {
    reason = `within 100 ft of train tracks (${Math.round(listing.rail_ft)} ft away)`;
  } else if (listing.busy_ft != null && listing.busy_ft <= 150) {
    reason = `right on a busy multi-lane road (${Math.round(listing.busy_ft)} ft away)`;
  } else if (resolvePriceFlag(listing) === 'too_cheap') {
    reason = 'priced 30%+ & $400K+ below nearby sales';
  } else if (resolvePriceFlag(listing) === 'low') {
    reason = 'priced low vs. nearby sales — ask why';
  } else {
    reason = 'with a major safety or location flag';
  }

  return {
    rawWeighted,
    score: listing.score,
    gradeLabel: gradeWord(listing.score),
    reason,
  };
}

export function isSharedLot(
  listing: Pick<GradeListing, 'type' | 'address' | 'hoa' | 'lot'>,
): boolean {
  if (listing.type !== 'House') return true;
  if (listing.address.includes('#')) return true;
  if (listing.hoa != null && listing.hoa > 0 && listing.lot != null && listing.lot > 15_000) {
    return true;
  }
  return false;
}

export function formatHouseAreaCell(listing: Pick<GradeListing, 'sqft'>): string {
  if (listing.sqft == null || Number.isNaN(listing.sqft) || listing.sqft <= 0) {
    return '—';
  }
  return `${Math.round(listing.sqft).toLocaleString('en-US')} sq ft`;
}

export function formatPricePerSqftCell(
  listing: Pick<GradeListing, 'per_sqft' | 'asking' | 'sqft'>,
): string | null {
  let perSqft: number | null = null;
  if (listing.per_sqft != null && !Number.isNaN(listing.per_sqft) && listing.per_sqft > 0) {
    perSqft = Math.round(listing.per_sqft);
  } else if (
    listing.asking > 0 &&
    listing.sqft != null &&
    !Number.isNaN(listing.sqft) &&
    listing.sqft > 0
  ) {
    perSqft = Math.round(listing.asking / listing.sqft);
  }
  if (perSqft == null) return null;
  return `$${perSqft.toLocaleString('en-US')}/sq ft`;
}

export function formatLotAreaCell(
  listing: Pick<GradeListing, 'lot' | 'type' | 'address' | 'hoa'>,
): string {
  const lot = computeLotArea(listing);
  if (lot != null) {
    return `${lot.toLocaleString('en-US')} sq ft`;
  }
  if (isSharedLot(listing)) return 'Shared';
  return '—';
}

export function formatFreeYardCell(
  listing: Pick<GradeListing, 'free_yard' | 'lot' | 'sqft' | 'type' | 'address' | 'hoa'>,
): string {
  const yard = computeFreeYard(listing);
  if (isSharedLot(listing) && (yard == null || yard <= 0)) {
    return 'Shared';
  }
  if (yard != null) {
    return `${Math.max(0, yard).toLocaleString('en-US')} sq ft`;
  }
  return '—';
}

export function formatDaysOnMarketCell(daysListed: number | null | undefined): string {
  if (daysListed == null || Number.isNaN(daysListed) || daysListed < 0) {
    return '—';
  }
  const days = Math.round(daysListed);
  if (days === 0) return 'Today';
  if (days === 1) return '1 day';
  return `${days.toLocaleString('en-US')} days`;
}

export function formatAddressMeta(
  listing: Pick<GradeListing, 'city' | 'beds' | 'baths' | 'built'>,
): string {
  const parts: string[] = [];
  if (listing.city) parts.push(listing.city);
  if (listing.beds != null) parts.push(`${listing.beds} bd`);
  if (listing.baths != null) parts.push(`${listing.baths} ba`);
  if (listing.built != null && !Number.isNaN(listing.built) && listing.built > 0) {
    parts.push(String(Math.round(listing.built)));
  }
  return parts.join(' · ');
}

export function hasTsunamiFlag(tsunami: boolean | string | null | undefined): boolean {
  if (tsunami === true) return true;
  if (typeof tsunami === 'string') {
    const lower = tsunami.trim().toLowerCase();
    return lower === 'true' || lower.startsWith('yes');
  }
  return false;
}

export function buildDetailTags(listing: GradeListing): DetailTag[] {
  const tags: DetailTag[] = [];
  const yard = computeFreeYard(listing);

  if (listing.school_score != null && listing.school_score >= 85) {
    const highSchool = listing.high_school?.trim();
    tags.push({
      label: highSchool ? `Top-rated schools (${highSchool})` : 'Top-rated schools',
      tone: 'positive',
    });
  }

  if (yard != null && yard >= 2500) {
    tags.push({ label: 'Room for backyard unit (ADU)', tone: 'positive' });
  }

  if (listing.park_ft != null && listing.park_ft <= 1320) {
    const parkName = listing.park_name?.trim();
    tags.push({
      label: parkName ? `Walk to ${parkName}` : 'Walk to nearby park',
      tone: 'positive',
    });
  }

  if (
    listing.grocery_mi != null &&
    listing.grocery_mi <= 0.5 &&
    (listing.retail_adj_ft == null || listing.retail_adj_ft > 150)
  ) {
    const groceryName = listing.grocery_name?.trim();
    tags.push({
      label: groceryName ? `Near ${groceryName} & shops` : 'Near groceries & shops',
      tone: 'positive',
    });
  }

  if (listing.cul_de_sac) {
    tags.push({ label: 'Cul-de-sac street', tone: 'positive' });
  }

  const quietRoad =
    (listing.busy_ft == null || listing.busy_ft > 300) &&
    (listing.freeway_ft == null || listing.freeway_ft > 1000) &&
    (listing.rail_ft == null || listing.rail_ft > 300) &&
    (listing.hv_power_ft == null || listing.hv_power_ft > 300) &&
    (listing.retail_adj_ft == null || listing.retail_adj_ft > 150) &&
    (listing.industrial_ft == null || listing.industrial_ft > 250) &&
    (listing.p_road == null || listing.p_road >= 90);
  if (quietRoad && listing.p_road != null) {
    tags.push({ label: 'Quiet street', tone: 'positive' });
  }

  if (listing.retail_adj_ft != null && listing.retail_adj_ft <= 150) {
    tags.push({ label: 'Backs onto strip-mall lot', tone: 'warning' });
  }

  if (listing.industrial_ft != null && listing.industrial_ft <= 250) {
    tags.push({ label: 'Next to industrial zone', tone: 'warning' });
  }

  const priceFlag = resolvePriceFlag(listing);
  if (priceFlag === 'too_cheap') {
    tags.push({ label: 'Too cheap to trust', tone: 'warning' });
  } else if (priceFlag === 'low') {
    tags.push({ label: 'Priced low — ask why', tone: 'caution' });
  }

  if (listing.recent_flip) {
    tags.push({ label: 'Quick investor markup (resold within 2 years)', tone: 'warning' });
  }

  if (listing.built != null && listing.built < 1978) {
    tags.push({ label: `Built ${listing.built}: test for lead`, tone: 'warning' });
  }

  if (isHighFloodZone(listing.flood)) {
    const upper = (listing.flood ?? '').trim().toUpperCase();
    const costNote =
      listing.flood_ins_mo != null && listing.flood_ins_mo > 0
        ? ` (~$${Math.round(listing.flood_ins_mo)}/mo)`
        : '';
    tags.push({
      label: upper.startsWith('V')
        ? `Coastal flood zone${costNote}`
        : `Flood insurance required${costNote}`,
      tone: 'warning',
    });
  }

  if (hasTsunamiFlag(listing.tsunami)) {
    tags.push({ label: 'Tsunami evacuation area', tone: 'warning' });
  }

  const oilWellDist = listing.active_well_ft ?? listing.well_ft;
  if (oilWellDist != null && oilWellDist <= 300) {
    tags.push({ label: `Oil well ${Math.round(oilWellDist)} ft away`, tone: 'warning' });
  }

  if (listing.rail_ft != null && listing.rail_ft <= 300) {
    tags.push({ label: `Train tracks ${Math.round(listing.rail_ft)} ft away`, tone: 'warning' });
  }

  if (listing.hv_power_ft != null && listing.hv_power_ft <= 300) {
    tags.push({ label: `Power towers ${Math.round(listing.hv_power_ft)} ft away`, tone: 'warning' });
  }

  if (listing.busy_ft != null && listing.busy_ft <= 300) {
    tags.push({ label: `Busy road (${Math.round(listing.busy_ft)} ft)`, tone: 'warning' });
  }

  if (listing.freeway_ft != null && listing.freeway_ft <= 500) {
    tags.push({ label: `Freeway ${Math.round(listing.freeway_ft)} ft away`, tone: 'warning' });
  }

  if (listing.hoa != null && listing.hoa > 0) {
    const highHouseHoa = listing.type === 'House' && listing.hoa >= 150;
    tags.push({
      label: `HOA $${Math.round(listing.hoa).toLocaleString('en-US')}/mo`,
      tone: highHouseHoa ? 'warning' : 'neutral',
    });
  }

  return tags;
}

export function formatPriceRangeToken(minPrice: number | null, maxPrice: number | null): string {
  if (minPrice != null && maxPrice != null) {
    return `${fmtShortPrice(minPrice)}–${fmtShortPrice(maxPrice)}`;
  }
  if (minPrice != null) return `${fmtShortPrice(minPrice)}+`;
  if (maxPrice != null) return `Under ${fmtShortPrice(maxPrice)}`;
  return '';
}

export function formatGradeFilterLabel(key: FilterState['grades'][number]): string {
  switch (key) {
    case 'excellent':
      return 'Excellent';
    case 'good':
      return 'Good';
    case 'fair':
      return 'Fair';
    case 'weak':
      return 'Weak';
    case 'avoid':
      return 'Avoid';
    case 'unscored':
      return 'No score';
  }
}

export const MIN_SCORE_OPTIONS: readonly (number | null)[] = [null, 55, 70, 80, 85];

export function buildTableFooterText(params: {
  shown: number;
  allListings: GradeListing[];
  filters: FilterState;
  sortBy: SortOption;
  mapViewActive: boolean;
 }): string {
  const { shown, allListings, filters, sortBy, mapViewActive } = params;
  const totalGraded = allListings.filter((item) => item.score != null).length;

  const noun =
    filters.types.length === 1
      ? filters.types[0] === 'House'
        ? 'houses'
        : 'townhouses'
      : 'homes';

  const cityScope =
    filters.cities.length === 1
      ? ` in ${filters.cities[0]}`
      : filters.cities.length > 1
        ? ` in ${filters.cities.length} cities`
        : '';

  const mapScope = mapViewActive ? ' in map view' : '';

  const includesUnscored =
    filters.includeUnscored && !filters.grades.length && filters.minScore == null;
  const totalDenominator = includesUnscored ? allListings.length : totalGraded;
  const baseWord = includesUnscored ? 'active' : 'graded';

  const sortText = sortOptionMeta(sortBy).footerLabel;

  return `Showing ${shown} of ${totalDenominator} ${baseWord} ${noun}${cityScope}${mapScope}, ${sortText}`;
}

export function formatPhoneSubtitle(listing: GradeListing): string {
  const parts = [gradeWord(listing.score)];
  if (listing.beds != null) parts.push(`${listing.beds} bd`);
  return parts.join(' · ');
}
