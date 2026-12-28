import type { GradeListing } from '@/types/listing';
import { computeFreeYard } from '@/lib/format';
import { buildCheckRows, type CheckRowData } from '@/components/allhomes/plainText';

export type PlainCheckItem = CheckRowData;

export interface ListingTag {
  label: string;
  variant: 'good' | 'caution' | 'warn' | 'neutral';
}

export function getPlainChecks(listing: GradeListing): PlainCheckItem[] {
  return buildCheckRows(listing);
}

export function getListingTags(listing: GradeListing): ListingTag[] {
  const tags: ListingTag[] = [];
  const freeYard = computeFreeYard(listing);

  if (listing.school_score != null && listing.school_score >= 85) {
    const highSchool = listing.high_school?.trim();
    tags.push({
      label: highSchool ? `Top-rated schools (${highSchool})` : 'Top-rated schools',
      variant: 'good',
    });
  }

  if (freeYard != null && freeYard >= 2500) {
    tags.push({ label: 'Room for backyard unit (ADU)', variant: 'good' });
  }

  if (listing.park_ft != null && listing.park_ft <= 1320) {
    const parkName = listing.park_name?.trim();
    tags.push({
      label: parkName ? `Walk to ${parkName}` : 'Walk to nearby park',
      variant: 'good',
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
      variant: 'good',
    });
  }

  if (listing.cul_de_sac) {
    tags.push({ label: 'Cul-de-sac street', variant: 'good' });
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
    (listing.busy_ft == null || listing.busy_ft > 300) &&
    (listing.rail_ft == null || listing.rail_ft > 300) &&
    (listing.hv_power_ft == null || listing.hv_power_ft > 300) &&
    (listing.retail_adj_ft == null || listing.retail_adj_ft > 150) &&
    (listing.industrial_ft == null || listing.industrial_ft > 250)
  ) {
    tags.push({ label: 'Quiet street', variant: 'good' });
  }

  if (listing.retail_adj_ft != null && listing.retail_adj_ft <= 150) {
    tags.push({ label: 'Backs onto strip-mall lot', variant: 'warn' });
  }

  if (listing.industrial_ft != null && listing.industrial_ft <= 250) {
    tags.push({ label: 'Next to industrial zone', variant: 'warn' });
  }

  if (listing.recent_flip) {
    tags.push({ label: 'Quick investor markup (resold within 2 years)', variant: 'warn' });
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

  const wellDist = listing.active_well_ft ?? listing.well_ft;
  if (wellDist != null && wellDist <= 300) {
    tags.push({ label: `Oil well ${Math.round(wellDist)} ft away`, variant: 'warn' });
  }

  if (listing.rail_ft != null && listing.rail_ft <= 300) {
    tags.push({ label: `Train tracks ${Math.round(listing.rail_ft)} ft away`, variant: 'warn' });
  }

  if (listing.hv_power_ft != null && listing.hv_power_ft <= 300) {
    tags.push({ label: `Power towers ${Math.round(listing.hv_power_ft)} ft away`, variant: 'warn' });
  }

  return tags;
}

export function formatCardFacts(listing: GradeListing): string {
  return [
    listing.city,
    listing.type && listing.type !== 'House' ? listing.type : null,
    listing.beds != null ? `${listing.beds} bd` : null,
    listing.baths != null ? `${listing.baths} ba` : null,
    listing.sqft != null ? `${listing.sqft.toLocaleString('en-US')} sq ft` : null,
    listing.built != null ? `built ${listing.built}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Builds the `/api/streetview` proxy URL for a listing.
 * Default size is 640x360 (16:9), matching the server's 640x480 maximum.
 */
export function buildStreetViewProxyUrl(
  listing: GradeListing,
  size = '640x360',
): string | null {
  const params = new URLSearchParams();
  const street = listing.address?.trim();
  const city = listing.city?.trim();
  const state = listing.state?.trim() || 'CA';
  const zip = listing.zip?.trim();

  if (street) {
    const cityState = city ? `${city}, ${state}` : state;
    const full = zip ? `${street}, ${cityState} ${zip}` : `${street}, ${cityState}`;
    params.set('location', full.slice(0, 200));
  } else if (
    listing.lat != null &&
    listing.lon != null &&
    Number.isFinite(listing.lat) &&
    Number.isFinite(listing.lon)
  ) {
    params.set('lat', listing.lat.toFixed(6));
    params.set('lon', listing.lon.toFixed(6));
  } else {
    return null;
  }

  params.set('size', size);

  return `/api/streetview?${params.toString()}`;
}

