import type { GradeListing } from '@/types/listing';
import { CORE_OC_CITIES } from '@/components/allhomes/plainText';

const SUFFIX_MAP: Record<string, string> = {
  street: 'st',
  st: 'st',
  drive: 'dr',
  dr: 'dr',
  lane: 'ln',
  ln: 'ln',
  avenue: 'ave',
  ave: 'ave',
  boulevard: 'blvd',
  blvd: 'blvd',
  court: 'ct',
  ct: 'ct',
  place: 'pl',
  pl: 'pl',
  road: 'rd',
  rd: 'rd',
  circle: 'cir',
  cir: 'cir',
  way: 'way',
  terrace: 'ter',
  ter: 'ter',
  parkway: 'pkwy',
  pkwy: 'pkwy',
  trail: 'trl',
  trl: 'trl',
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
};

function tokenizeNormalized(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => SUFFIX_MAP[tok] ?? tok);
}

/**
 * Fuzzy-matches user street input against already-loaded active listings (0 API calls).
 * Activates once the user types at least 3 characters.
 */
export function findMatchingListings(
  listings: GradeListing[],
  streetQuery: string,
  selectedCity: string | null,
  limit = 3,
): GradeListing[] {
  const streetPart = streetQuery.split(',')[0]?.trim() ?? '';
  if (streetPart.length < 3) return [];

  const qTokens = tokenizeNormalized(streetPart);
  if (qTokens.length === 0) return [];
  const qCompact = qTokens.join(' ');
  const cityNorm = selectedCity ? selectedCity.trim().toLowerCase() : '';

  const scored: Array<{ listing: GradeListing; rank: number }> = [];

  for (const item of listings) {
    const addrTokens = tokenizeNormalized(item.address);
    if (addrTokens.length === 0) continue;
    const addrCompact = addrTokens.join(' ');
    const itemCity = (item.city || '').trim().toLowerCase();

    let rank = 0;

    if (addrCompact === qCompact) {
      rank = 100;
    } else if (addrCompact.startsWith(qCompact)) {
      rank = 85;
    } else if (
      qTokens.length >= 2 &&
      addrTokens[0] === qTokens[0] &&
      qTokens.slice(1).every((qt) => addrTokens.slice(1).some((at) => at.startsWith(qt)))
    ) {
      rank = 75;
    } else if (
      qTokens.length === 1 &&
      /^\d{3,}$/.test(qTokens[0]) &&
      addrTokens[0].startsWith(qTokens[0])
    ) {
      rank = 45;
    } else if (
      qTokens.length >= 1 &&
      qTokens[0].length >= 3 &&
      qTokens.every((qt) => addrTokens.some((at) => at.startsWith(qt)))
    ) {
      rank = 55;
    } else if (addrCompact.includes(qCompact) && qCompact.length >= 4) {
      rank = 40;
    }

    if (rank === 0) continue;

    if (cityNorm) {
      if (itemCity === cityNorm) {
        rank += 20;
      } else {
        rank -= 5;
      }
    }

    scored.push({ listing: item, rank });
  }

  scored.sort((a, b) => {
    if (b.rank !== a.rank) return b.rank - a.rank;
    return (b.listing.score ?? -1) - (a.listing.score ?? -1);
  });

  return scored.slice(0, limit).map((entry) => entry.listing);
}

export interface ParsedAddressParts {
  street: string;
  city: string;
  state: string;
  isOtherCity: boolean;
  zip: string;
}

/**
 * Splits a full comma-separated address like "13631 Sutter Dr, Westminster, CA 92683"
 * into structured street, city, state, and optional 5-digit ZIP fields.
 */
export function parseStructuredAddress(raw: string): ParsedAddressParts | null {
  if (!raw.includes(',')) return null;
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;

  const street = parts[0];
  let city = '';
  let state = 'CA';
  let zip = '';

  const tail = parts.slice(1).join(', ');
  const zipMatch = tail.match(/\b(\d{5})(?:-\d{4})?\b/);
  if (zipMatch) {
    zip = zipMatch[1];
  }

  const stateMatch = tail.match(/\b(California|[A-Z]{2})\b/);
  if (stateMatch) {
    const token = stateMatch[1].toUpperCase();
    if (token === 'CALIFORNIA') state = 'CA';
    else if (token !== 'US') state = token;
  }

  // Second segment is usually the city (sometimes "Westminster CA 92683").
  const rawCity = parts[1]
    .replace(/\b(?:CA|California|USA)\b/gi, '')
    .replace(/\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/, '')
    .replace(/\b\d{5}(?:-\d{4})?\b/, '')
    .trim();

  if (rawCity) {
    const matchedCore = CORE_OC_CITIES.find(
      (c) => c.toLowerCase() === rawCity.toLowerCase(),
    );
    if (matchedCore) {
      return { street, city: matchedCore, state, isOtherCity: false, zip };
    }
    city = rawCity;
    return { street, city, state, isOtherCity: true, zip };
  }

  return { street, city, state, isOtherCity: false, zip };
}

export function formatFullOcAddress(
  street: string,
  city: string,
  zip: string,
  state = 'CA',
): string {
  const s = street.trim();
  const c = city.trim();
  const st = (state || 'CA').trim().toUpperCase();
  const z = zip.trim();
  if (!s || !c) return '';
  return z ? `${s}, ${c}, ${st} ${z}` : `${s}, ${c}, ${st}`;
}
