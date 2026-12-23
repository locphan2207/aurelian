import type { GradeListing, ListingCondition, NearbyResale } from '@/types/listing';
import { fmtFullPrice } from '@/lib/format';

export interface RepairJobConfig {
  label: string;
  description: string;
  per_sqft_low: number;
  per_sqft_high: number;
}

export interface RepairCostsConfig {
  market: string;
  last_checked: string;
  rounding_step: number;
  disclaimer: string;
  condition_clue_words: string[];
  jobs: {
    light_update: RepairJobConfig;
    mid_range: RepairJobConfig;
  };
}

interface RepairConfigModule {
  default?: RepairCostsConfig;
}

const FALLBACK_REPAIR_CONFIG: RepairCostsConfig = {
  market: 'Orange County, CA',
  last_checked: '2026-12-23',
  rounding_step: 10000,
  disclaimer: 'Rough guess, not a quote. Hidden problems cost extra.',
  condition_clue_words: ['fixer', 'as-is', 'bring your contractor', 'completely remodeled'],
  jobs: {
    light_update: {
      label: 'Light update',
      description:
        'Paint, flooring, light fixtures, and a cosmetic kitchen or bath refresh (no walls moved or major systems replaced)',
      per_sqft_low: 60,
      per_sqft_high: 120,
    },
    mid_range: {
      label: 'Mid-range remodel',
      description:
        'New kitchen, updated bathrooms, new flooring throughout, and partial electrical or plumbing updates',
      per_sqft_low: 175,
      per_sqft_high: 300,
    },
  },
};

const configModules = import.meta.glob<RepairConfigModule>(
  ['../../../config/repair_costs.json'],
  { eager: true },
);

function loadRepairConfig(): RepairCostsConfig {
  for (const mod of Object.values(configModules)) {
    const candidate = mod?.default ?? (mod as unknown as RepairCostsConfig);
    if (candidate && candidate.jobs?.light_update && candidate.jobs?.mid_range) {
      return candidate;
    }
  }
  return FALLBACK_REPAIR_CONFIG;
}

export const REPAIR_CONFIG: RepairCostsConfig = loadRepairConfig();
export const CONDITION_CLUE_WORDS: readonly string[] = REPAIR_CONFIG.condition_clue_words;
export const REPAIR_DISCLAIMER: string = REPAIR_CONFIG.disclaimer;

export interface ConditionDisplay {
  status: ListingCondition;
  label: string;
  quote: string | null;
}

export interface RepairRanges {
  lightLow: number;
  lightHigh: number;
  midLow: number;
  midHigh: number;
}

export function getConditionDisplay(listing: Pick<GradeListing, 'condition' | 'condition_quote'>): ConditionDisplay {
  const status: ListingCondition =
    listing.condition === 'fixer' || listing.condition === 'remodeled'
      ? listing.condition
      : 'unknown';
  const quote = listing.condition_quote?.trim() || null;

  if (status === 'fixer') {
    return { status, label: 'Listing says: fixer', quote };
  }
  if (status === 'remodeled') {
    return { status, label: 'Listing says: remodeled', quote };
  }
  return { status: 'unknown', label: 'Condition unknown', quote: null };
}

export function roundToStep(amount: number, step = REPAIR_CONFIG.rounding_step): number {
  const safeStep = step > 0 ? step : 10000;
  const rounded = Math.round(amount / safeStep) * safeStep;
  return Math.max(safeStep, rounded);
}

export function resolveRepairRanges(
  listing: Pick<
    GradeListing,
    | 'sqft'
    | 'condition'
    | 'repair_light_low'
    | 'repair_light_high'
    | 'repair_mid_low'
    | 'repair_mid_high'
  >,
): RepairRanges | null {
  const status = listing.condition ?? 'unknown';
  if (status === 'remodeled') return null;

  const step = REPAIR_CONFIG.rounding_step;

  if (
    listing.repair_light_low != null &&
    listing.repair_light_high != null &&
    listing.repair_mid_low != null &&
    listing.repair_mid_high != null &&
    listing.repair_light_low > 0 &&
    listing.repair_mid_low > 0
  ) {
    const lightLow = listing.repair_light_low;
    const lightHigh = Math.max(lightLow + step, listing.repair_light_high);
    const midLow = listing.repair_mid_low;
    const midHigh = Math.max(midLow + step, listing.repair_mid_high);
    return { lightLow, lightHigh, midLow, midHigh };
  }

  if (listing.sqft == null || listing.sqft <= 0) return null;

  const { light_update: light, mid_range: mid } = REPAIR_CONFIG.jobs;
  const lightLow = roundToStep(listing.sqft * light.per_sqft_low, step);
  const lightHigh = Math.max(lightLow + step, roundToStep(listing.sqft * light.per_sqft_high, step));
  const midLow = roundToStep(listing.sqft * mid.per_sqft_low, step);
  const midHigh = Math.max(midLow + step, roundToStep(listing.sqft * mid.per_sqft_high, step));

  return { lightLow, lightHigh, midLow, midHigh };
}

export function formatRepairRange(low: number, high: number): string {
  return `${fmtFullPrice(low)} – ${fmtFullPrice(high)}`;
}

function roundToThousand(amount: number): number {
  const sign = amount < 0 ? -1 : 1;
  return sign * Math.round(Math.abs(amount) / 1000) * 1000;
}

export function buildResaleRepairComparison(
  ranges: RepairRanges | null,
  nearbyResales: readonly NearbyResale[] | undefined,
): string | null {
  if (!ranges || !nearbyResales || nearbyResales.length === 0) return null;

  const leftValues = nearbyResales
    .map((r) => r.left_after_costs)
    .filter((v): v is number => typeof v === 'number' && !Number.isNaN(v))
    .sort((a, b) => a - b);

  if (leftValues.length === 0) return null;

  const n = leftValues.length;
  const midIdx = Math.floor(n / 2);
  const medianLeft =
    n % 2 === 1
      ? leftValues[midIdx]
      : (leftValues[midIdx - 1] + leftValues[midIdx]) / 2;

  const medDisplay = roundToThousand(medianLeft);
  const lead = n === 1 ? 'A nearby resale' : 'Nearby resales typically';

  if (medDisplay < 0) {
    return `${lead} came up about ${fmtFullPrice(Math.abs(medDisplay))} short after buying and selling costs — leaving no room for a light update or mid-range remodel.`;
  }
  if (medDisplay === 0) {
    return `${lead} broke even after buying and selling costs — leaving no room for a light update or mid-range remodel.`;
  }
  if (medianLeft < ranges.lightLow) {
    return `${lead} left about ${fmtFullPrice(medDisplay)} after buying and selling costs — less than even a light update, before loan payments.`;
  }
  if (medianLeft <= ranges.lightHigh) {
    return `${lead} left about ${fmtFullPrice(medDisplay)} after buying and selling costs — roughly enough for a light update, but short of a mid-range remodel once loan payments are counted.`;
  }
  if (medianLeft < ranges.midLow) {
    return `${lead} left about ${fmtFullPrice(medDisplay)} after buying and selling costs — enough to cover a light update, though still short of a mid-range remodel once loan payments are counted.`;
  }
  if (medianLeft <= ranges.midHigh) {
    return `${lead} left about ${fmtFullPrice(medDisplay)} after buying and selling costs — enough for a light update and in the ballpark of a mid-range remodel, though tight once loan payments are counted.`;
  }
  return `${lead} left about ${fmtFullPrice(medDisplay)} after buying and selling costs — above the rough range for both a light update and a mid-range remodel, before loan payments.`;
}
