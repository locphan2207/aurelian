import type { CompItem, GradeKey, GradeListing, PriceFlag } from '@/types/listing';

export function resolvePriceFlag(
  listing: Pick<GradeListing, 'price_flag' | 'too_cheap'>,
): PriceFlag {
  if (listing.price_flag === 'low' || listing.price_flag === 'too_cheap') {
    return listing.price_flag;
  }
  if (listing.price_flag === undefined && listing.too_cheap) {
    return 'too_cheap';
  }
  return null;
}

export const PRICE_FLAG_COPY = {
  low: {
    heading: 'Priced low — ask why',
    body: 'Could be priced low for a bidding war, a dated interior needing remodel work, or a catch — ask the agent.',
  },
  too_cheap: {
    heading: 'Too cheap to trust',
    body: 'Extreme discount — usually hides major damage, leased land, unpermitted work, or a title/tenant catch. Find out why before anything else.',
  },
} as const;

export function fmtShortPrice(price: number | null | undefined): string {
  if (price == null || Number.isNaN(price)) return '—';
  if (price >= 1_000_000) {
    return `$${(price / 1_000_000).toFixed(2)}M`;
  }
  if (price >= 1_000) {
    return `$${Math.round(price / 1_000)}K`;
  }
  return `$${Math.round(price)}`;
}

export function fmtFullPrice(price: number | null | undefined): string {
  if (price == null || Number.isNaN(price)) return '—';
  return `$${Math.round(price).toLocaleString('en-US')}`;
}

export function fmtMonthly(monthly: number | null | undefined): string {
  if (monthly == null || Number.isNaN(monthly)) return '—';
  return `$${Math.round(monthly).toLocaleString('en-US')}/mo`;
}

export function gradeKey(score: number | null | undefined): GradeKey {
  if (score == null || Number.isNaN(score)) return 'unscored';
  if (score >= 85) return 'excellent';
  if (score >= 70) return 'good';
  if (score >= 55) return 'fair';
  if (score >= 40) return 'weak';
  return 'avoid';
}

export function gradeWord(score: number | null | undefined): string {
  switch (gradeKey(score)) {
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

export function gradeColorVar(score: number | null | undefined): string {
  switch (gradeKey(score)) {
    case 'excellent':
      return 'var(--grade-excellent)';
    case 'good':
      return 'var(--grade-good)';
    case 'fair':
      return 'var(--grade-fair)';
    case 'weak':
      return 'var(--grade-weak)';
    case 'avoid':
      return 'var(--grade-avoid)';
    case 'unscored':
      return 'var(--raised-4)';
  }
}

export interface VsEstimateResult {
  /** Signed percentage: positive means asking is under estimate, negative means over. */
  signedPct: number;
  /** Absolute rounded percentage. */
  pct: number;
  direction: 'under' | 'over' | 'at';
  label: string;
}

export function vsEstimatePct(
  asking: number | null | undefined,
  estimate: number | null | undefined,
): VsEstimateResult | null {
  if (asking == null || estimate == null || estimate <= 0) return null;
  const raw = ((estimate - asking) / estimate) * 100;
  const signedPct = Math.round(raw);
  const pct = Math.abs(signedPct);
  if (signedPct > 0) {
    return { signedPct, pct, direction: 'under', label: `${pct}% under` };
  }
  if (signedPct < 0) {
    return { signedPct, pct, direction: 'over', label: `${pct}% over` };
  }
  return { signedPct: 0, pct: 0, direction: 'at', label: 'At estimate' };
}

export function isNewToday(
  listing: Pick<GradeListing, 'first_seen_at' | 'days_listed'>,
  now: Date = new Date(),
): boolean {
  if (listing.first_seen_at) {
    const seen = new Date(listing.first_seen_at);
    if (!Number.isNaN(seen.getTime())) {
      const diffMs = now.getTime() - seen.getTime();
      if (diffMs >= 0 && diffMs <= 24 * 60 * 60 * 1000) {
        return true;
      }
      if (
        seen.getFullYear() === now.getFullYear() &&
        seen.getMonth() === now.getMonth() &&
        seen.getDate() === now.getDate()
      ) {
        return true;
      }
    }
  }
  if (listing.days_listed != null && listing.days_listed <= 1) {
    return true;
  }
  return false;
}

export function computeFreeYard(
  listing: Pick<GradeListing, 'free_yard' | 'lot' | 'sqft' | 'type' | 'address' | 'hoa'>,
): number | null {
  if (listing.free_yard != null && !Number.isNaN(listing.free_yard)) {
    return Math.round(listing.free_yard);
  }
  if (listing.type !== 'House') return null;
  if (listing.address.includes('#')) return null;
  if (listing.hoa && listing.lot && listing.lot > 15_000) return null;
  if (listing.lot != null && listing.sqft != null) {
    return Math.round(listing.lot - 0.75 * listing.sqft);
  }
  return null;
}

export function computeLotArea(
  listing: Pick<GradeListing, 'lot' | 'type' | 'address' | 'hoa'>,
): number | null {
  if (listing.lot == null || Number.isNaN(listing.lot) || listing.lot <= 0) {
    return null;
  }
  const isComplexSharedParcel =
    listing.lot > 15_000 &&
    (listing.type !== 'House' ||
      listing.address.includes('#') ||
      (listing.hoa != null && listing.hoa > 0));
  if (isComplexSharedParcel) {
    return null;
  }
  return Math.round(listing.lot);
}

export function formatFreeYard(
  listing: Pick<GradeListing, 'free_yard' | 'lot' | 'sqft' | 'type' | 'address' | 'hoa'>,
): string {
  const yard = computeFreeYard(listing);
  if (yard == null) return '—';
  return Math.max(0, yard).toLocaleString('en-US');
}

export function listingSourceLabel(url: string | null | undefined): string {
  if (url && url.toLowerCase().includes('zillow.com')) {
    return 'Open on Zillow';
  }
  return 'Open on Redfin';
}

export function listingSourceShortLabel(url: string | null | undefined): string {
  if (!url) return 'Listing';
  const lower = url.toLowerCase();
  if (lower.includes('zillow.com')) return 'Zillow';
  if (lower.includes('redfin.com')) return 'Redfin';
  return 'Listing';
}

export function parseComps(comps: string | CompItem[] | null | undefined): CompItem[] {
  if (!comps) return [];
  if (Array.isArray(comps)) return comps;
  return comps
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((entry) => {
      const match = entry.match(/^(.+?)\s+(\$[\d.,]+[MK]?)\s+([A-Za-z]{3}\s+\d{4})$/);
      if (match) {
        const [, address, priceText, date] = match;
        return { address: address.trim(), price: parseShortPrice(priceText), priceText, date };
      }
      return { address: entry, price: null, priceText: '', date: '' };
    });
}

function parseShortPrice(text: string): number | null {
  const cleaned = text.replace(/[$,]/g, '').trim();
  if (cleaned.endsWith('M')) {
    const n = Number.parseFloat(cleaned.slice(0, -1));
    return Number.isNaN(n) ? null : Math.round(n * 1_000_000);
  }
  if (cleaned.endsWith('K')) {
    const n = Number.parseFloat(cleaned.slice(0, -1));
    return Number.isNaN(n) ? null : Math.round(n * 1_000);
  }
  const n = Number.parseFloat(cleaned);
  return Number.isNaN(n) ? null : Math.round(n);
}
