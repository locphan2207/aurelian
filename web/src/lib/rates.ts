import type { GradeListing } from '@/types/listing';
import { vsEstimatePct } from '@/lib/format';

export type RateMode = 'now' | 'low';
export type BargainLevel = 'strong' | 'moderate' | 'tight';

export const DEFAULT_RATE_NOW = 6.5;
export const DEFAULT_RATE_LOW = 5.5;
export const DEFAULT_COMP_RATE = 6.3;
export const DEFAULT_MISS_PCT = 7;

const CA_TAX_RATE = 0.0115;
const HOME_INS_MO = 150;
const FLOOD_INS_FALLBACK_MO = 250;

function isFloodInsuranceRequired(flood: string | null | undefined): boolean {
  if (!flood) return false;
  const f = flood.trim().toUpperCase();
  return f.startsWith('A') || f.startsWith('V');
}

export function sanitizeRateNote(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return '';
  return raw
    .replace(/\barm['’]?s-length\s+comps?\b/gi, 'normal nearby home sales')
    .replace(/\bcomps?\b/gi, 'nearby sales')
    .replace(/\bbuydown\b/gi, 'rate help')
    .replace(/\bbuyer\s+leverage\b/gi, 'room to bargain')
    .replace(/\bcash-flows\s+positive\b/gi, 'rent covers the mortgage')
    .replace(/\beasements?\b/gi, 'underground pipe or wire rules')
    .replace(/\bFEMA\b/gi, 'flood-map')
    .replace(/\bZORI\b/gi, 'local rent data')
    .replace(/\bOverture\b/gi, 'street maps')
    .trim();
}

/**
 * Standard 30-year fixed monthly ownership cost:
 * 20% down, P&I + 1.15% CA property tax + home insurance + HOA + flood insurance.
 */
export function estimateMonthlyCost(
  price: number,
  annualRatePct: number,
  hoa: number | null | undefined = 0,
  floodInsMo: number | null | undefined = 0,
): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const loan = price * 0.8;
  const r = annualRatePct / 100 / 12;
  const n = 360;
  const pi = r > 0 ? (loan * (r * (1 + r) ** n)) / ((1 + r) ** n - 1) : loan / n;
  const tax = (price * CA_TAX_RATE) / 12;
  const total = pi + tax + HOME_INS_MO + (hoa ?? 0) + (floodInsMo ?? 0);
  return Math.round(total / 10) * 10;
}

export function normalizeBargainLevel(listing: GradeListing): BargainLevel {
  const raw = (listing.bargain_leverage ?? '').trim().toLowerCase();
  if (raw === 'strong' || raw === 'high') return 'strong';
  if (raw === 'moderate' || raw === 'some' || raw === 'medium') return 'moderate';
  if (raw === 'tight' || raw === 'little' || raw === 'low') return 'tight';

  const vs = vsEstimatePct(listing.asking, listing.estimate);
  const days = listing.days_listed ?? 0;

  if (days >= 45 || (vs != null && vs.direction === 'over' && vs.pct >= 4)) {
    return 'strong';
  }
  if (days >= 21 || (vs != null && vs.direction === 'over')) {
    return 'moderate';
  }
  return 'tight';
}

export function bargainLevelWord(level: BargainLevel): string {
  switch (level) {
    case 'strong':
      return 'Strong';
    case 'moderate':
      return 'Some';
    case 'tight':
      return 'Little';
  }
}

export function formatMissPct(missPct: number): string {
  const rounded = Math.round(missPct * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

export interface RateInsights {
  rateNow: number;
  rateLow: number;
  compRate: number;
  floodInsMo: number;
  monthlyNow: number;
  monthlyLowRate: number;
  offerPrice: number | null;
  walkAway: number | null;
  offerDiscountPct: number | null;
  monthlyOfferNow: number | null;
  monthlyOfferLow: number | null;
  missPct: number;
  sellerCredit: number;
  loweredRate: number;
  monthlyWithCredit: number;
  creditMonthlySave: number;
  refiMonthlySave: number;
  prop13AnnualSave: number | null;
  bargainLevel: BargainLevel;
  bargainLabel: string;
  bargainNote: string;
  rentHouse: number | null;
  rentAdu: number | null;
  aduBuildCost: number | null;
  netMonthlyWithAdu: number | null;
  breakevenRate: number | null;
  ceilingEstimate: number | null;
  netFlipHeadroom: number | null;
  flipHeadroomPct: number | null;
}

export function computeRateInsights(listing: GradeListing): RateInsights {
  const rateNow = listing.rate_now != null && listing.rate_now > 0 ? listing.rate_now : DEFAULT_RATE_NOW;
  const rateLow = listing.rate_low != null && listing.rate_low > 0 ? listing.rate_low : DEFAULT_RATE_LOW;
  const compRate = listing.comp_rate != null && listing.comp_rate > 0 ? listing.comp_rate : DEFAULT_COMP_RATE;

  const floodInsMo =
    listing.flood_ins_mo != null
      ? Math.max(0, Math.round(listing.flood_ins_mo))
      : isFloodInsuranceRequired(listing.flood)
        ? FLOOD_INS_FALLBACK_MO
        : 0;

  const monthlyNow =
    listing.monthly != null && listing.monthly > 0
      ? Math.round(listing.monthly)
      : estimateMonthlyCost(listing.asking, rateNow, listing.hoa, floodInsMo);

  const monthlyLowRate =
    listing.monthly_low_rate != null && listing.monthly_low_rate > 0
      ? Math.round(listing.monthly_low_rate)
      : estimateMonthlyCost(listing.asking, rateLow, listing.hoa, floodInsMo);

  const offerPrice =
    listing.offer != null && listing.offer > 0
      ? Math.round(listing.offer)
      : listing.estimate != null && listing.estimate > 0
        ? Math.round(Math.min(listing.asking, listing.estimate * 0.96) / 1000) * 1000
        : null;

  const walkAway =
    listing.walk_away != null && listing.walk_away > 0
      ? Math.round(listing.walk_away)
      : listing.estimate != null && listing.estimate > 0
        ? Math.round((listing.estimate * 1.02) / 1000) * 1000
        : null;

  const offerDiscountPct =
    listing.offer_discount_pct != null
      ? Math.max(0, Math.round(listing.offer_discount_pct * 10) / 10)
      : offerPrice != null && listing.asking > 0
        ? Math.max(0, Math.round(((listing.asking - offerPrice) / listing.asking) * 1000) / 10)
        : null;

  const monthlyOfferNow =
    listing.monthly_offer != null && listing.monthly_offer > 0
      ? Math.round(listing.monthly_offer)
      : offerPrice != null
        ? estimateMonthlyCost(offerPrice, rateNow, listing.hoa, floodInsMo)
        : null;

  const monthlyOfferLow =
    offerPrice != null
      ? estimateMonthlyCost(offerPrice, rateLow, listing.hoa, floodInsMo)
      : null;

  const missPct =
    listing.miss_pct != null && listing.miss_pct > 0
      ? Math.round(listing.miss_pct * 10) / 10
      : DEFAULT_MISS_PCT;

  const basePrice = offerPrice ?? listing.asking;
  const sellerCredit =
    listing.buydown_credit != null && listing.buydown_credit > 0
      ? Math.round(listing.buydown_credit)
      : Math.max(5000, Math.round((basePrice * 0.8 * 0.02) / 500) * 500);

  const loweredRate =
    listing.buydown_rate != null && listing.buydown_rate > 0
      ? Math.round(listing.buydown_rate * 100) / 100
      : Math.max(4.5, Math.round((rateNow - 0.5) * 100) / 100);

  const monthlyWithCredit =
    listing.monthly_buydown != null && listing.monthly_buydown > 0
      ? Math.round(listing.monthly_buydown)
      : estimateMonthlyCost(basePrice, loweredRate, listing.hoa, floodInsMo);

  const refMonthly = monthlyOfferNow ?? monthlyNow;
  const creditMonthlySave = Math.max(0, Math.round(refMonthly - monthlyWithCredit));

  const refiMonthlySave =
    listing.buy_now_refi_win_mo != null && listing.buy_now_refi_win_mo > 0
      ? Math.round(listing.buy_now_refi_win_mo)
      : monthlyOfferNow != null && monthlyOfferLow != null
        ? Math.max(0, Math.round(monthlyOfferNow - monthlyOfferLow))
        : Math.max(0, Math.round(monthlyNow - monthlyLowRate));

  const prop13AnnualSave =
    listing.prop13_annual_save != null && listing.prop13_annual_save > 0
      ? Math.round(listing.prop13_annual_save)
      : offerPrice != null && listing.asking > offerPrice
        ? Math.round((listing.asking - offerPrice) * CA_TAX_RATE)
        : null;

  const bargainLevel = normalizeBargainLevel(listing);
  const bargainLabel = bargainLevelWord(bargainLevel);

  let bargainNote = sanitizeRateNote(listing.bargain_note);
  if (!bargainNote) {
    const days = listing.days_listed;
    const vs = vsEstimatePct(listing.asking, listing.estimate);
    if (bargainLevel === 'strong') {
      if (days != null && days >= 45) {
        bargainNote = `Listed for ${days} days — seller is more likely to negotiate on price or rate help.`;
      } else if (vs && vs.direction === 'over') {
        bargainNote = `Asking ${vs.pct}% over nearby sales — good room to offer lower or ask for rate help.`;
      } else {
        bargainNote = 'Good room to negotiate a lower price or seller rate help.';
      }
    } else if (bargainLevel === 'moderate') {
      if (days != null && days >= 21) {
        bargainNote = `Listed for ${days} days — worth asking for a small discount or seller rate help.`;
      } else {
        bargainNote = 'Some room to negotiate, especially if you ask for seller rate help.';
      }
    } else {
      bargainNote = 'Fresh or sharply priced listing — expect less wiggle room on price.';
    }
  }

  const rentHouse = listing.rent_house != null && listing.rent_house > 0 ? Math.round(listing.rent_house) : null;
  const rentAdu = listing.rent_adu != null && listing.rent_adu > 0 ? Math.round(listing.rent_adu) : null;
  const aduBuildCost = listing.adu_build_cost != null && listing.adu_build_cost > 0 ? Math.round(listing.adu_build_cost) : null;

  const netMonthlyWithAdu =
    listing.net_monthly_with_adu != null
      ? Math.round(listing.net_monthly_with_adu)
      : rentHouse != null && rentAdu != null
        ? Math.round(refMonthly - rentHouse - rentAdu)
        : null;

  const breakevenRate =
    listing.breakeven_rate != null && listing.breakeven_rate > 0
      ? Math.round(listing.breakeven_rate * 10) / 10
      : null;

  const ceilingEstimate =
    listing.ceiling_estimate != null && listing.ceiling_estimate > 0
      ? Math.round(listing.ceiling_estimate)
      : null;

  const netFlipHeadroom =
    listing.net_flip_headroom != null ? Math.round(listing.net_flip_headroom) : null;

  const flipHeadroomPct =
    listing.flip_headroom_pct != null ? Math.round(listing.flip_headroom_pct * 10) / 10 : null;

  return {
    rateNow,
    rateLow,
    compRate,
    floodInsMo,
    monthlyNow,
    monthlyLowRate,
    offerPrice,
    walkAway,
    offerDiscountPct,
    monthlyOfferNow,
    monthlyOfferLow,
    missPct,
    sellerCredit,
    loweredRate,
    monthlyWithCredit,
    creditMonthlySave,
    refiMonthlySave,
    prop13AnnualSave,
    bargainLevel,
    bargainLabel,
    bargainNote,
    rentHouse,
    rentAdu,
    aduBuildCost,
    netMonthlyWithAdu,
    breakevenRate,
    ceilingEstimate,
    netFlipHeadroom,
    flipHeadroomPct,
  };
}
