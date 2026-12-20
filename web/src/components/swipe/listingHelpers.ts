import type { GradeListing } from '@/types/listing';
import {
  computeFreeYard,
  gradeColorVar,
  gradeKey,
  isNewToday,
  vsEstimatePct,
} from '@/lib/format';

export interface PlainCheckItem {
  key: 'price' | 'lot' | 'bones' | 'hazards' | 'road' | 'resale';
  label: string;
  weight: string;
  score: number | null;
  reason: string;
}

export interface ListingTag {
  label: string;
  variant: 'good' | 'warn' | 'neutral';
}

function capitalize(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Translate raw grader hazard notes into plain English with no data-source names
 * (e.g. "FEMA zone X" -> "Low flood risk: flood insurance not required").
 */
export function sanitizeHazardReason(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) {
    return 'Low flood risk: flood insurance not required';
  }

  const lower = raw.toLowerCase();
  if (lower.includes('no flood, tsunami or oil-well flags')) {
    return 'Low flood risk: flood insurance not required';
  }
  if (lower.includes('not on the hazard maps')) {
    return 'No flood or hazard map data available';
  }

  const parts = raw
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const pLower = part.toLowerCase();
      if (pLower.includes('fema zone v')) {
        return 'Coastal flood zone: flood insurance required';
      }
      if (pLower.includes('fema zone a')) {
        return 'High flood risk: flood insurance required';
      }
      if (pLower.includes('fema zone x')) {
        if (pLower.includes('500') || pLower.includes('moderate')) {
          return 'Moderate flood risk: flood insurance not required';
        }
        return 'Low flood risk: flood insurance not required';
      }
      if (pLower.includes('fema')) {
        return part.replace(/FEMA\s+zone\s+[A-Za-z0-9-]+/gi, 'Flood zone');
      }
      return part;
    });

  // Drop the universal 88% liquefaction boilerplate when other clear reasons exist,
  // or keep it concise if it's the only note.
  const withoutQuakeBoilerplate = parts.filter(
    (p) => !p.toLowerCase().startsWith('soft-ground quake zone'),
  );
  const chosen =
    withoutQuakeBoilerplate.length > 0
      ? withoutQuakeBoilerplate
      : ['Low flood risk: flood insurance not required (soft-ground quake area)'];

  return capitalize(chosen.join('; '));
}

export function sanitizeBonesReason(
  raw: string | null | undefined,
  built: number | null,
): string {
  if (!raw || !raw.trim()) {
    return built != null
      ? built < 1978
        ? `Built ${built}: test for lead and asbestos`
        : `Built ${built}`
      : 'Year built not listed';
  }
  const cleaned = raw.replace(/\s*\(test for lead and asbestos\)/i, ': test for lead and asbestos');
  return capitalize(cleaned);
}

export function getPlainChecks(listing: GradeListing): PlainCheckItem[] {
  const vs = vsEstimatePct(listing.asking, listing.estimate);

  let priceReason = listing.why_price ? capitalize(listing.why_price) : '';
  if (!priceReason) {
    if (listing.estimate == null) {
      priceReason = 'Fewer than 3 similar sales within a mile: no estimate';
    } else if (listing.too_cheap && vs) {
      priceReason = `Asking ${vs.pct}% under nearby sales: too cheap to trust, find out why`;
    } else if (vs && vs.direction !== 'at') {
      priceReason = `Asking ${vs.pct}% ${vs.direction} similar nearby sales`;
    } else {
      priceReason = 'Asking right around similar nearby sales';
    }
  }

  const lotReason = listing.why_lot
    ? capitalize(listing.why_lot)
    : listing.type !== 'House'
      ? 'Townhouse: no yard of your own'
      : 'Lot size not listed';

  const bonesReason = sanitizeBonesReason(listing.why_bones, listing.built);
  const hazardsReason = sanitizeHazardReason(listing.why_hazards);
  const roadReason = listing.why_road
    ? capitalize(listing.why_road)
    : 'No road proximity data';
  const resaleReason = listing.why_resale
    ? capitalize(listing.why_resale)
    : `${listing.type}${listing.beds != null ? `, ${listing.beds} beds` : ''}`;

  return [
    { key: 'price', label: 'Price', weight: '30%', score: listing.p_price, reason: priceReason },
    { key: 'lot', label: 'Lot', weight: '20%', score: listing.p_lot, reason: lotReason },
    { key: 'bones', label: 'Age', weight: '15%', score: listing.p_bones, reason: bonesReason },
    {
      key: 'hazards',
      label: 'Hazards',
      weight: '10%',
      score: listing.p_hazards,
      reason: hazardsReason,
    },
    { key: 'road', label: 'Road', weight: '10%', score: listing.p_road, reason: roadReason },
    { key: 'resale', label: 'Resale', weight: '10%', score: listing.p_resale, reason: resaleReason },
  ];
}

export function getListingTags(listing: GradeListing): ListingTag[] {
  const tags: ListingTag[] = [];
  const freeYard = computeFreeYard(listing);

  if (freeYard != null && freeYard >= 2500) {
    tags.push({ label: 'Room for ADU', variant: 'good' });
  }

  if (listing.busy_ft != null && listing.busy_ft <= 150) {
    tags.push({ label: 'On a major road', variant: 'warn' });
  } else if (listing.busy_ft != null && listing.busy_ft <= 300) {
    tags.push({ label: 'Near major road', variant: 'warn' });
  } else if (listing.freeway_ft != null && listing.freeway_ft <= 500) {
    tags.push({ label: 'Near freeway', variant: 'warn' });
  } else if (
    listing.p_road != null &&
    listing.p_road >= 90 &&
    (listing.busy_ft == null || listing.busy_ft > 300)
  ) {
    tags.push({ label: 'Quiet street', variant: 'good' });
  }

  if (listing.built != null && listing.built < 1978) {
    tags.push({ label: `Built ${listing.built}: test for lead`, variant: 'warn' });
  }

  const flagsLower = (listing.flags ?? '').toLowerCase();
  if (flagsLower.includes('coastal flood')) {
    tags.push({ label: 'Coastal flood zone', variant: 'warn' });
  } else if (flagsLower.includes('flood insurance')) {
    tags.push({ label: 'Flood insurance required', variant: 'warn' });
  }

  const hasTsunami =
    listing.tsunami === true ||
    (typeof listing.tsunami === 'string' && listing.tsunami.toLowerCase().startsWith('yes')) ||
    flagsLower.includes('tsunami');
  if (hasTsunami) {
    tags.push({ label: 'Tsunami zone', variant: 'warn' });
  }

  if (listing.well_ft != null && listing.well_ft <= 300) {
    tags.push({ label: `Oil well ${listing.well_ft} ft away`, variant: 'warn' });
  }

  return tags;
}

export function formatCardFacts(listing: GradeListing): string {
  return [
    listing.city,
    listing.beds != null ? `${listing.beds} bd` : null,
    listing.baths != null ? `${listing.baths} ba` : null,
    listing.sqft != null ? `${listing.sqft.toLocaleString('en-US')} sq ft` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function formatFullFacts(listing: GradeListing): string {
  return [
    listing.city,
    listing.type,
    listing.beds != null ? `${listing.beds} bd` : null,
    listing.baths != null ? `${listing.baths} ba` : null,
    listing.sqft != null ? `${listing.sqft.toLocaleString('en-US')} sq ft` : null,
    listing.built != null ? `built ${listing.built}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function getVerdictText(listing: GradeListing): string {
  if (listing.score == null) {
    return 'Not enough nearby sales to grade yet. Fewer than 3 similar recent sales within a mile.';
  }
  const vs = vsEstimatePct(listing.asking, listing.estimate);
  if (vs) {
    const compWord =
      listing.comps_used > 0 ? `${listing.comps_used} nearby sales` : 'similar nearby sales';
    if (vs.direction === 'at') {
      return `Asking matches what ${compWord} say it is worth.`;
    }
    return `Asking is ${vs.pct}% ${vs.direction} what ${compWord} say it is worth.`;
  }
  return listing.reasons ? capitalize(listing.reasons) : 'Graded from similar nearby sales.';
}

/**
 * Color for big score numbers inside "Your shortlist" (permitted by docs/design.md).
 * Avoid uses --problem instead of --grade-avoid to preserve 4.5:1+ contrast on dark panels.
 */
export function shortlistScoreColorVar(score: number | null | undefined): string {
  const key = gradeKey(score);
  if (key === 'avoid') return 'var(--problem)';
  if (key === 'unscored') return 'var(--text-muted)';
  return gradeColorVar(score);
}

/**
 * Build the "New for you" swipe deck:
 * - Excludes already saved or skipped homes.
 * - Graded listings first (new today prioritized, then highest score first).
 * - Unscored listings after graded so users can keep reviewing if they want.
 */
export function buildSwipeDeck(
  listings: GradeListing[],
  savedIds: Set<string>,
  skippedIds: Set<string>,
): GradeListing[] {
  const remaining = listings.filter((item) => !savedIds.has(item.id) && !skippedIds.has(item.id));
  const now = new Date();

  return remaining.sort((a, b) => {
    const aGraded = a.score != null ? 1 : 0;
    const bGraded = b.score != null ? 1 : 0;
    if (aGraded !== bGraded) return bGraded - aGraded;

    const aNew = isNewToday(a, now) ? 1 : 0;
    const bNew = isNewToday(b, now) ? 1 : 0;
    if (aNew !== bNew) return bNew - aNew;

    if (a.score != null && b.score != null && a.score !== b.score) {
      return b.score - a.score;
    }

    const aDays = a.days_listed ?? Number.MAX_SAFE_INTEGER;
    const bDays = b.days_listed ?? Number.MAX_SAFE_INTEGER;
    if (aDays !== bDays) return aDays - bDays;

    return a.asking - b.asking;
  });
}
