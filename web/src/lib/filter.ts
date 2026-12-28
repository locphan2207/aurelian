import type { FilterState, GradeListing, SortOption } from '@/types/listing';
import {
  computeFreeYard,
  computeLotArea,
  gradeKey,
  resolvePriceFlag,
  vsEstimatePct,
} from '@/lib/format';
import { normalizeBargainLevel } from '@/lib/rates';

export function sortListingsDefault(listings: GradeListing[]): GradeListing[] {
  return [...listings].sort((a, b) => {
    const aUnscored = a.score == null ? 1 : 0;
    const bUnscored = b.score == null ? 1 : 0;
    if (aUnscored !== bUnscored) return aUnscored - bUnscored;
    const scoreDiff = (b.score ?? -1) - (a.score ?? -1);
    if (scoreDiff !== 0) return scoreDiff;
    return (a.asking ?? Number.MAX_SAFE_INTEGER) - (b.asking ?? Number.MAX_SAFE_INTEGER);
  });
}

export function isHighFloodZone(flood: string | null | undefined): boolean {
  if (!flood) return false;
  const f = flood.trim().toUpperCase();
  return f.startsWith('A') || f.startsWith('V');
}

export function isRecentFlipListing(item: GradeListing): boolean {
  if (item.recent_flip === true) return true;
  const hay = `${item.flags ?? ''} ${item.why_bones ?? ''}`.toLowerCase();
  return (
    hay.includes('recent flip') ||
    hay.includes('quick flip') ||
    hay.includes('resold within 2 years') ||
    hay.includes('quick investor markup')
  );
}

export function hasNuisanceFlag(item: GradeListing): boolean {
  if (item.rail_ft != null && item.rail_ft <= 300) return true;
  if (item.hv_power_ft != null && item.hv_power_ft <= 300) return true;
  if (item.active_well_ft != null && item.active_well_ft <= 300) return true;
  if (item.well_ft != null && item.well_ft <= 300) return true;
  if (item.industrial_ft != null && item.industrial_ft <= 250) return true;
  return false;
}

export function filterAndSortListings(
  listings: GradeListing[],
  filters: FilterState,
  sortBy: SortOption,
  mapViewIds: Set<string> | null,
): GradeListing[] {
  const q = filters.searchQuery.trim().toLowerCase();

  const filtered = listings.filter((item) => {
    if (mapViewIds && !mapViewIds.has(item.id)) return false;

    if (!filters.includeUnscored && item.score == null) return false;

    if (filters.cities.length > 0 && !filters.cities.includes(item.city)) {
      return false;
    }

    if (filters.types.length > 0 && !filters.types.includes(item.type)) {
      return false;
    }

    if (filters.minPrice != null && item.asking < filters.minPrice) {
      return false;
    }

    if (filters.maxPrice != null && item.asking > filters.maxPrice) {
      return false;
    }

    if (filters.minBeds != null && (item.beds == null || item.beds < filters.minBeds)) {
      return false;
    }

    if (filters.minFreeYard != null) {
      const yard = computeFreeYard(item);
      if (yard == null || yard < filters.minFreeYard) return false;
    }

    if (filters.minScore != null) {
      if (item.score == null || item.score < filters.minScore) return false;
    }

    if (filters.grades.length > 0) {
      const key = gradeKey(item.score);
      if (!filters.grades.includes(key)) return false;
    }

    if (filters.hideBusyRoad && item.busy_ft != null && item.busy_ft <= 300) {
      return false;
    }

    if (filters.hideFlood && isHighFloodZone(item.flood)) {
      return false;
    }

    if (filters.hideTooCheap && resolvePriceFlag(item) === 'too_cheap') {
      return false;
    }

    if (filters.strongBargainOnly && normalizeBargainLevel(item) !== 'strong') {
      return false;
    }

    if (filters.hideRecentFlips && isRecentFlipListing(item)) {
      return false;
    }

    if (filters.hideNuisances && hasNuisanceFlag(item)) {
      return false;
    }

    if (filters.topSchoolsOnly && (item.school_score ?? item.p_schools ?? 0) < 80) {
      return false;
    }

    if (q) {
      const hay = `${item.address} ${item.city} ${item.zip ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (sortBy) {
      case 'score_desc': {
        const aNone = a.score == null ? 1 : 0;
        const bNone = b.score == null ? 1 : 0;
        if (aNone !== bNone) return aNone - bNone;
        const diff = (b.score ?? -1) - (a.score ?? -1);
        return diff !== 0 ? diff : a.asking - b.asking;
      }
      case 'price_asc':
        return a.asking - b.asking;
      case 'price_desc':
        return b.asking - a.asking;
      case 'under_desc': {
        const aVs = vsEstimatePct(a.asking, a.estimate)?.signedPct ?? -999;
        const bVs = vsEstimatePct(b.asking, b.estimate)?.signedPct ?? -999;
        return bVs - aVs;
      }
      case 'sqft_desc': {
        const aSqft = a.sqft != null && a.sqft > 0 ? a.sqft : -1;
        const bSqft = b.sqft != null && b.sqft > 0 ? b.sqft : -1;
        if (aSqft !== bSqft) return bSqft - aSqft;
        return (b.score ?? -1) - (a.score ?? -1);
      }
      case 'lot_desc': {
        const aLot = computeLotArea(a) ?? -1;
        const bLot = computeLotArea(b) ?? -1;
        if (aLot !== bLot) return bLot - aLot;
        return (b.score ?? -1) - (a.score ?? -1);
      }
      case 'yard_desc': {
        const aYard = computeFreeYard(a) ?? -1;
        const bYard = computeFreeYard(b) ?? -1;
        return bYard - aYard;
      }
      case 'newest': {
        const aDays = a.days_listed ?? Number.MAX_SAFE_INTEGER;
        const bDays = b.days_listed ?? Number.MAX_SAFE_INTEGER;
        if (aDays !== bDays) return aDays - bDays;
        return (b.first_seen_at ?? '').localeCompare(a.first_seen_at ?? '');
      }
      case 'oldest': {
        const aDays = a.days_listed ?? -1;
        const bDays = b.days_listed ?? -1;
        if (aDays !== bDays) return bDays - aDays;
        return (a.first_seen_at ?? '').localeCompare(b.first_seen_at ?? '');
      }
    }
  });
}
