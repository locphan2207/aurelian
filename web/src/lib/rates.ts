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

const RENT_REF_SQFT_BY_BEDS: Record<number, number> = {
  0: 550,
  1: 700,
  2: 1150,
  3: 1400,
  4: 1900,
  5: 2400,
  6: 2800,
};
const RENT_SIZE_EXPONENT = 0.5;
const RENT_SIZE_MIN_MULT = 0.8;
const RENT_SIZE_MAX_MULT = 1.25;

export function rentSizeMultiplier(
  sqft: number | null | undefined,
  beds: number | null | undefined,
): number {
  if (sqft == null || !Number.isFinite(sqft) || sqft <= 0) return 1;
  const b = beds != null && Number.isFinite(beds) ? Math.max(0, Math.min(6, Math.round(beds))) : 3;
  const ref = RENT_REF_SQFT_BY_BEDS[b] ?? 1400;
  const raw = (sqft / ref) ** RENT_SIZE_EXPONENT;
  return Math.max(RENT_SIZE_MIN_MULT, Math.min(RENT_SIZE_MAX_MULT, raw));
}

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

function pmtFactor(annualRatePct: number): number {
  const r = annualRatePct / 100 / 12;
  const n = 360;
  return r > 0 ? (r * (1 + r) ** n) / ((1 + r) ** n - 1) : 1 / n;
}

/**
 * Standard 30-year fixed monthly P&I payment on a borrowed principal amount.
 */
export function estimateLoanMonthly(principal: number, annualRatePct: number): number {
  if (!Number.isFinite(principal) || principal <= 0) return 0;
  const pi = principal * pmtFactor(annualRatePct);
  return Math.round(pi / 10) * 10;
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
  const pi = price * 0.8 * pmtFactor(annualRatePct);
  const tax = (price * CA_TAX_RATE) / 12;
  const total = pi + tax + HOME_INS_MO + (hoa ?? 0) + (floodInsMo ?? 0);
  return Math.round(total / 10) * 10;
}

/**
 * Purchase price at today's rate (`rateNow`) that produces the same monthly ownership cost
 * as buying at `asking` under the lower rate (`rateLow`). Fixed monthly costs (HOA, home
 * insurance, flood insurance) cancel out. Rounded to the nearest $1,000.
 */
export function estimateMatchLowRatePrice(
  asking: number,
  rateNow: number,
  rateLow: number,
): number | null {
  if (
    !Number.isFinite(asking) ||
    asking <= 0 ||
    !Number.isFinite(rateNow) ||
    !Number.isFinite(rateLow) ||
    rateNow <= rateLow ||
    rateNow <= 0 ||
    rateLow < 0
  ) {
    return null;
  }
  const factorNow = 0.8 * pmtFactor(rateNow) + CA_TAX_RATE / 12;
  const factorLow = 0.8 * pmtFactor(rateLow) + CA_TAX_RATE / 12;
  if (factorNow <= 0 || factorLow <= 0) return null;
  const raw = (asking * factorLow) / factorNow;
  const rounded = Math.round(raw / 1000) * 1000;
  if (!Number.isFinite(rounded) || rounded >= asking || rounded <= 0) return null;
  return rounded;
}

/**
 * Annual mortgage rate (%) where monthly ownership cost (including any ADU loan) equals total rent.
 */
export function solveBreakevenRate(
  price: number,
  totalRent: number,
  hoa: number | null | undefined = 0,
  floodInsMo: number | null | undefined = 0,
  aduBuildCost: number | null | undefined = 0,
): number | null {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(totalRent) || totalRent <= 0) {
    return null;
  }
  const aduCost = aduBuildCost != null && aduBuildCost > 0 ? aduBuildCost : 0;
  const totalAt = (rate: number) =>
    estimateMonthlyCost(price, rate, hoa, floodInsMo) +
    (aduCost > 0 ? estimateLoanMonthly(aduCost, rate) : 0);
  if (totalAt(1.0) > totalRent) return null;
  if (totalAt(12.0) <= totalRent) return 12.0;
  let lo = 1.0;
  let hi = 12.0;
  for (let i = 0; i < 28; i++) {
    const mid = 0.5 * (lo + hi);
    if (totalAt(mid) <= totalRent) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return Math.round(lo * 10) / 10;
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
  estimateLow: number | null;
  estimateHigh: number | null;
  offerDiscountPct: number | null;
  matchLowRatePrice: number | null;
  matchLowRateDiscountPct: number | null;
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
  rentHouseLow: number | null;
  rentHouseHigh: number | null;
  rentIsRoughGuess: boolean;
  rentAdu: number | null;
  aduBuildCost: number | null;
  aduLoanMonthlyNow: number | null;
  aduLoanMonthlyLow: number | null;
  netMonthlyWithAdu: number | null;
  netMonthlyWithAduLow: number | null;
  breakevenRate: number | null;
  ceilingEstimate: number | null;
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

  const missPct =
    listing.miss_pct != null && listing.miss_pct > 0
      ? Math.round(listing.miss_pct * 10) / 10
      : DEFAULT_MISS_PCT;

  const estimateLow =
    listing.estimate_low != null && listing.estimate_low > 0
      ? Math.round(listing.estimate_low)
      : listing.estimate != null && listing.estimate > 0
        ? Math.round((listing.estimate * (1 - missPct / 100)) / 1000) * 1000
        : null;

  const estimateHigh =
    listing.estimate_high != null && listing.estimate_high > 0
      ? Math.round(listing.estimate_high)
      : listing.estimate != null && listing.estimate > 0
        ? Math.round((listing.estimate * (1 + missPct / 100)) / 1000) * 1000
        : null;

  const offerDiscountPct =
    listing.offer_discount_pct != null
      ? Math.max(0, Math.round(listing.offer_discount_pct * 10) / 10)
      : offerPrice != null && listing.asking > 0
        ? Math.max(0, Math.round(((listing.asking - offerPrice) / listing.asking) * 1000) / 10)
        : null;

  const matchLowRatePrice = estimateMatchLowRatePrice(listing.asking, rateNow, rateLow);
  const matchLowRateDiscountPct =
    matchLowRatePrice != null && listing.asking > 0
      ? Math.max(0, Math.round(((listing.asking - matchLowRatePrice) / listing.asking) * 1000) / 10)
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
  const refMonthlyLow = monthlyOfferLow ?? monthlyLowRate;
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

  const rawRentHouse = listing.rent_house != null && listing.rent_house > 0 ? Math.round(listing.rent_house) : null;
  const rentSource = listing.rent_source ?? '';
  const hasServerSizeAdj = rentSource.endsWith('_size');
  const needsFallbackSizeAdj =
    rawRentHouse != null &&
    !hasServerSizeAdj &&
    rentSource.startsWith('hud_safmr_') &&
    listing.sqft != null &&
    listing.sqft > 0;
  const fallbackSizeMult = needsFallbackSizeAdj ? rentSizeMultiplier(listing.sqft, listing.beds) : 1;
  const adjRawRent = rawRentHouse != null ? rawRentHouse * fallbackSizeMult : null;

  const rentHouse =
    adjRawRent != null
      ? needsFallbackSizeAdj
        ? Math.round(adjRawRent / 50) * 50
        : rawRentHouse
      : null;
  const rentHouseLow =
    !needsFallbackSizeAdj && listing.rent_house_low != null && listing.rent_house_low > 0
      ? Math.round(listing.rent_house_low)
      : adjRawRent != null
        ? Math.round((adjRawRent * 0.88) / 50) * 50
        : null;
  const rentHouseHigh =
    !needsFallbackSizeAdj && listing.rent_house_high != null && listing.rent_house_high > 0
      ? Math.round(listing.rent_house_high)
      : adjRawRent != null
        ? Math.round((adjRawRent * 1.12) / 50) * 50
        : null;
  const rentIsRoughGuess =
    listing.rent_is_rough_guess != null
      ? Boolean(listing.rent_is_rough_guess)
      : listing.rent_source == null;

  const rentAdu = listing.rent_adu != null && listing.rent_adu > 0 ? Math.round(listing.rent_adu) : null;
  const aduBuildCost = listing.adu_build_cost != null && listing.adu_build_cost > 0 ? Math.round(listing.adu_build_cost) : null;

  const aduLoanMonthlyNow =
    listing.adu_loan_monthly != null && listing.adu_loan_monthly > 0
      ? Math.round(listing.adu_loan_monthly)
      : aduBuildCost != null
        ? estimateLoanMonthly(aduBuildCost, rateNow)
        : null;
  const aduLoanMonthlyLow =
    aduBuildCost != null ? estimateLoanMonthly(aduBuildCost, rateLow) : null;

  // Only trust stored net_monthly_with_adu / breakeven_rate when server rent is already
  // size-adjusted and adu_loan_monthly is present (or there is no ADU build cost), so older
  // Firestore docs stay consistent with the size-adjusted house rent and ADU loan payment.
  const hasServerAduLoan = listing.adu_loan_monthly != null && listing.adu_loan_monthly > 0;
  const netMonthlyWithAdu =
    !needsFallbackSizeAdj && hasServerAduLoan && listing.net_monthly_with_adu != null
      ? Math.round(listing.net_monthly_with_adu)
      : rentHouse != null && rentAdu != null
        ? Math.round(refMonthly + (aduLoanMonthlyNow ?? 0) - rentHouse - rentAdu)
        : null;

  const netMonthlyWithAduLow =
    rentHouse != null && rentAdu != null
      ? Math.round(refMonthlyLow + (aduLoanMonthlyLow ?? 0) - rentHouse - rentAdu)
      : null;

  const breakevenRate =
    !needsFallbackSizeAdj &&
    (hasServerAduLoan || aduBuildCost == null) &&
    listing.breakeven_rate != null &&
    listing.breakeven_rate > 0
      ? Math.round(listing.breakeven_rate * 10) / 10
      : rentHouse != null
        ? solveBreakevenRate(
            basePrice,
            rentHouse + (rentAdu ?? 0),
            listing.hoa,
            floodInsMo,
            rentAdu != null ? aduBuildCost : 0,
          )
        : null;

  const ceilingEstimate =
    listing.ceiling_estimate != null && listing.ceiling_estimate > 0
      ? Math.round(listing.ceiling_estimate)
      : null;

  return {
    rateNow,
    rateLow,
    compRate,
    floodInsMo,
    monthlyNow,
    monthlyLowRate,
    offerPrice,
    estimateLow,
    estimateHigh,
    offerDiscountPct,
    matchLowRatePrice,
    matchLowRateDiscountPct,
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
    rentHouseLow,
    rentHouseHigh,
    rentIsRoughGuess,
    rentAdu,
    aduBuildCost,
    aduLoanMonthlyNow,
    aduLoanMonthlyLow,
    netMonthlyWithAdu,
    netMonthlyWithAduLow,
    breakevenRate,
    ceilingEstimate,
  };
}
