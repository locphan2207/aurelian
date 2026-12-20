import type { FilterState, GradeListing, SortOption } from '@/types/listing';
import { computeFreeYard, fmtShortPrice, gradeWord } from '@/lib/format';
import { isHighFloodZone } from '@/lib/filter';

export interface CheckRowData {
  key: 'price' | 'lot' | 'bones' | 'hazards' | 'road' | 'resale';
  label: string;
  weight: string;
  score: number | null;
  reason: string;
}

export interface DetailTag {
  label: string;
  tone: 'positive' | 'warning' | 'neutral';
}

export const CORE_OC_CITIES = [
  'Fountain Valley',
  'Huntington Beach',
  'Garden Grove',
  'Westminster',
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
    value: 'yard_desc',
    label: 'Largest free yard',
    shortLabel: 'Free yard',
    footerLabel: 'largest free yard first',
  },
  {
    value: 'newest',
    label: 'Newest first',
    shortLabel: 'Newest',
    footerLabel: 'newest first',
  },
];

export const FREE_YARD_TOOLTIP =
  'Lot left after the house, in sq ft. 2,500+ leaves room for an ADU (a small second home) or a big garden.';

export function sortOptionMeta(sortBy: SortOption) {
  return SORT_OPTIONS.find((opt) => opt.value === sortBy) ?? SORT_OPTIONS[0];
}

function capitalizeFirst(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Translates raw grader hazard notes into plain English without data-source jargon
 * (e.g., "FEMA zone X" -> "Low flood risk: flood insurance not required") while keeping real numbers.
 */
function plainHazardReason(raw: string | null, listing: GradeListing): string {
  if (!raw || !raw.trim()) {
    if (isHighFloodZone(listing.flood)) {
      const upper = (listing.flood ?? '').trim().toUpperCase();
      return upper.startsWith('V')
        ? 'Coastal flood zone: flood insurance required'
        : 'High flood risk: flood insurance required';
    }
    return 'Low flood risk: no flood, tsunami, or oil-well flags';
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
        return 'Coastal flood zone: flood insurance required';
      }
      if (/^fema\s+zone\s+a/i.test(part)) {
        return 'Flood zone: flood insurance required';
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
      return capitalizeFirst(part.replace(/\bFEMA\b/gi, 'flood-map'));
    });

  return parts.join('; ');
}

function plainPriceReason(raw: string | null, listing: GradeListing): string {
  if (listing.score == null || listing.estimate == null) {
    return 'Fewer than 3 similar sales within 1 mile in the past year';
  }
  if (!raw || !raw.trim()) {
    return `Compared against ${listing.comps_used} nearby similar sales`;
  }
  return capitalizeFirst(raw);
}

function plainLotReason(raw: string | null, listing: GradeListing): string {
  if (raw && raw.trim()) {
    return capitalizeFirst(raw);
  }
  const yard = computeFreeYard(listing);
  if (isSharedLot(listing)) {
    return listing.type === 'Townhouse'
      ? 'Townhouse: no private yard of your own'
      : 'Shared lot in an HOA complex: no private yard';
  }
  if (yard == null) return 'Lot size not listed';
  if (yard >= 2500) return `${yard.toLocaleString('en-US')} sq ft free yard: room for a backyard ADU`;
  if (yard >= 1500) return `${yard.toLocaleString('en-US')} sq ft free yard: tight for a detached ADU`;
  return `${yard.toLocaleString('en-US')} sq ft free yard: no room for an ADU`;
}

function plainBonesReason(raw: string | null, listing: GradeListing): string {
  if (raw && raw.trim()) {
    return capitalizeFirst(raw);
  }
  if (listing.built == null) return 'Year built not listed';
  return `Built ${listing.built}${listing.built < 1978 ? ' (test for lead and asbestos)' : ''}`;
}

function plainRoadReason(raw: string | null, listing: GradeListing): string {
  if (raw && raw.trim()) {
    return capitalizeFirst(raw);
  }
  if (listing.busy_ft != null && listing.busy_ft <= 300) {
    return `${Math.round(listing.busy_ft)} ft from a major road`;
  }
  if (listing.freeway_ft != null && listing.freeway_ft <= 500) {
    return `${Math.round(listing.freeway_ft)} ft from a freeway: air-quality guidance says avoid within 500 ft`;
  }
  return 'Quiet street, away from major roads and freeways';
}

function plainResaleReason(raw: string | null, listing: GradeListing): string {
  if (raw && raw.trim()) {
    return capitalizeFirst(raw);
  }
  const typeWord = listing.type === 'Townhouse' ? 'Townhouse' : 'House';
  return listing.beds != null ? `${typeWord}, ${listing.beds} beds` : typeWord;
}

export function buildCheckRows(listing: GradeListing): CheckRowData[] {
  return [
    {
      key: 'price',
      label: 'Price',
      weight: '30%',
      score: listing.p_price,
      reason: plainPriceReason(listing.why_price, listing),
    },
    {
      key: 'lot',
      label: 'Lot',
      weight: '20%',
      score: listing.p_lot,
      reason: plainLotReason(listing.why_lot, listing),
    },
    {
      key: 'bones',
      label: 'Age',
      weight: '15%',
      score: listing.p_bones,
      reason: plainBonesReason(listing.why_bones, listing),
    },
    {
      key: 'hazards',
      label: 'Hazards',
      weight: '10%',
      score: listing.p_hazards,
      reason: plainHazardReason(listing.why_hazards, listing),
    },
    {
      key: 'road',
      label: 'Road',
      weight: '10%',
      score: listing.p_road,
      reason: plainRoadReason(listing.why_road, listing),
    },
    {
      key: 'resale',
      label: 'Resale',
      weight: '10%',
      score: listing.p_resale,
      reason: plainResaleReason(listing.why_resale, listing),
    },
  ];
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

export function formatFreeYardCell(
  listing: Pick<GradeListing, 'free_yard' | 'lot' | 'sqft' | 'type' | 'address' | 'hoa'>,
): string {
  const yard = computeFreeYard(listing);
  if (yard != null) {
    return Math.max(0, yard).toLocaleString('en-US');
  }
  if (isSharedLot(listing)) return 'Shared';
  return '—';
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

  if (yard != null && yard >= 2500) {
    tags.push({ label: 'Room for ADU', tone: 'positive' });
  }

  const quietRoad =
    (listing.busy_ft == null || listing.busy_ft > 300) &&
    (listing.freeway_ft == null || listing.freeway_ft > 1000) &&
    (listing.p_road == null || listing.p_road >= 90);
  if (quietRoad && listing.p_road != null) {
    tags.push({ label: 'Quiet street', tone: 'positive' });
  }

  if (listing.too_cheap) {
    tags.push({ label: 'Too cheap to trust', tone: 'warning' });
  }

  if (listing.built != null && listing.built < 1978) {
    tags.push({ label: `Built ${listing.built}: test for lead`, tone: 'warning' });
  }

  if (isHighFloodZone(listing.flood)) {
    const upper = (listing.flood ?? '').trim().toUpperCase();
    tags.push({
      label: upper.startsWith('V') ? 'Coastal flood zone' : 'Flood insurance required',
      tone: 'warning',
    });
  }

  if (hasTsunamiFlag(listing.tsunami)) {
    tags.push({ label: 'Tsunami evacuation area', tone: 'warning' });
  }

  if (listing.well_ft != null && listing.well_ft <= 300) {
    tags.push({ label: `Oil well ${Math.round(listing.well_ft)} ft away`, tone: 'warning' });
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
