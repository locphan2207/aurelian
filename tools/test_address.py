"""Comprehensive unit tests for shared address matching, sale deduplication, and Redfin terms filtering."""
import unittest
from datetime import date

from tools.address import (
    addresses_match,
    assign_canonical_keys,
    dedupe_sales,
    is_same_sale,
    norm_addr,
    parse_address,
)
import tools.resales as resales


def _rec(
    addr,
    city='Fountain Valley',
    sold_date=date(2026, 8, 1),
    price=1_200_000,
    lat=33.7000,
    lon=-117.9600,
    sqft=1600,
    beds=4,
    baths=2,
    source='rentcast',
):
    return {
        'addr': addr,
        'city': city,
        'date': sold_date,
        'price': price,
        'lat': lat,
        'lon': lon,
        'sqft': sqft,
        'beds': beds,
        'baths': baths,
        'type': 'SFR',
        'source': source,
    }


class TestAddressParsingAndMatching(unittest.TestCase):
    def test_suffix_variants_and_missing_suffix(self):
        # Missing suffix matches explicit suffix when city/coords/size confirm
        a = _rec('9465 Ellis', lat=33.7010, lon=-117.9550, sqft=1500, beds=3, source='redfin')
        b = _rec('9465 Ellis Ave', lat=33.7012, lon=-117.9551, sqft=1520, beds=3, source='rentcast')
        self.assertTrue(addresses_match(a, b))

        # Full words vs USPS abbreviations
        for s1, s2 in [
            ('100 Main Street', '100 Main St.'),
            ('200 Pine Circle', '200 Pine Cir'),
            ('300 Maple Road', '300 Maple Rd'),
            ('400 Cedar Drive', '400 Cedar Dr'),
            ('500 Birch Lane', '500 Birch Ln'),
            ('600 Palm Place', '600 Palm Pl'),
            ('700 Oak Court', '700 Oak Ct'),
            ('800 Brookhurst Boulevard', '800 Brookhurst Blvd'),
            ('900 Sun Way', '900 Sun Wy'),
            ('950 Hill Terrace', '950 Hill Ter'),
            ('960 Park Trail', '960 Park Trl'),
        ]:
            self.assertEqual(norm_addr(s1, 'Fountain Valley'), norm_addr(s2, 'Fountain Valley'))
            self.assertTrue(addresses_match(_rec(s1), _rec(s2)))

    def test_mt_mount_punctuation_and_capitalization(self):
        a = _rec('10150 Mt. Baldy Cir.', 'Fountain Valley')
        b = _rec('10150 MOUNT BALDY CIRCLE', 'fountain valley')
        self.assertEqual(norm_addr(a['addr'], a['city']), norm_addr(b['addr'], b['city']))
        self.assertTrue(addresses_match(a, b))

        # Saint / Fort / Directionals / Apostrophes
        self.assertEqual(
            norm_addr('100 St. James Pl', 'Westminster'),
            norm_addr('100 Saint James Place', 'Westminster'),
        )
        self.assertEqual(
            norm_addr('200 N. Main St', 'Garden Grove'),
            norm_addr('200 North Main Street', 'Garden Grove'),
        )
        self.assertEqual(
            norm_addr("300 O'Brien Way", 'Huntington Beach'),
            norm_addr('300 Obrien Way', 'Huntington Beach'),
        )

    def test_truncated_cutoff_street_names(self):
        a = _rec('9818 Red Riv', 'Fountain Valley', lat=33.7091, lon=-117.9582, sqft=1850, beds=4, source='rentcast')
        b = _rec('9818 Red River Cir', 'Fountain Valley', lat=33.7092, lon=-117.9583, sqft=1850, beds=4, source='redfin')
        self.assertTrue(addresses_match(a, b))

        # Truncated suffix also matches
        c = _rec('9818 Red River Ci', 'Fountain Valley', lat=33.7091, lon=-117.9582, sqft=1850, beds=4)
        self.assertTrue(addresses_match(c, b))

        # Very short prefix (< 5 chars) does NOT blindly match unrelated street
        short_a = _rec('100 Red', 'Fountain Valley', lat=33.7091, lon=-117.9582, sqft=1850, beds=4)
        self.assertFalse(addresses_match(short_a, _rec('100 Redwood Cir', 'Fountain Valley', lat=33.7091, lon=-117.9582, sqft=1850, beds=4)))

    def test_never_merges_different_street_suffixes(self):
        # Oak St vs Oak Ave with same house number — NEVER merge even if nearby & same size
        oak_st = _rec('1234 Oak St', 'Fountain Valley', lat=33.7000, lon=-117.9600, sqft=1600, beds=3)
        oak_ave = _rec('1234 Oak Ave', 'Fountain Valley', lat=33.7002, lon=-117.9601, sqft=1600, beds=3)
        self.assertFalse(addresses_match(oak_st, oak_ave))

        # Transitive trap: unsuffixed "1234 Oak" must NOT bridge "Oak St" and "Oak Ave"
        oak_bare = _rec('1234 Oak', 'Fountain Valley', lat=33.7001, lon=-117.9600, sqft=1600, beds=3)
        rows = [oak_st, oak_bare, oak_ave]
        assign_canonical_keys(rows)
        self.assertNotEqual(oak_st['addr_key'], oak_ave['addr_key'])

    def test_never_merges_different_units(self):
        pairs = [
            ('1234 Main St Unit A', '1234 Main St Unit B'),
            ('500 Elm St #1', '500 Elm St #2'),
            ('500 Elm St Apt 101', '500 Elm St Apt 102'),
            ('500 Elm St A', '500 Elm St B'),
            ('500 Elm St #1', '500 Elm St'),
            ('1234A Main St', '1234B Main St'),
        ]
        for a_str, b_str in pairs:
            self.assertFalse(
                addresses_match(_rec(a_str), _rec(b_str)),
                f'Should NOT merge distinct units: {a_str!r} vs {b_str!r}',
            )

        # Same unit formatted differently DOES match
        self.assertTrue(addresses_match(_rec('500 Elm St #2'), _rec('500 Elm Street Unit 2')))
        self.assertTrue(addresses_match(_rec('1234 Main St Apt A'), _rec('1234 Main St A')))

    def test_physical_confirmation_rejects_mismatched_city_coords_or_size(self):
        # Different city
        self.assertFalse(addresses_match(_rec('9465 Ellis', 'Fountain Valley'), _rec('9465 Ellis Ave', 'Westminster')))

        # Far apart coordinates (> 0.10 mi for fuzzy, > 0.20 mi for exact)
        self.assertFalse(
            addresses_match(
                _rec('9465 Ellis', lat=33.7000, lon=-117.9600),
                _rec('9465 Ellis Ave', lat=33.7050, lon=-117.9600),  # ~0.35 mi apart
            )
        )
        self.assertFalse(
            addresses_match(
                _rec('9465 Ellis Ave', lat=33.7000, lon=-117.9600),
                _rec('9465 Ellis Ave', lat=33.7060, lon=-117.9600),  # ~0.41 mi apart
            )
        )

        # Wildly different sqft on fuzzy/missing-suffix match (when coords are loose/missing)
        self.assertFalse(
            addresses_match(
                _rec('9465 Ellis', lat=None, lon=None, sqft=1200, beds=3),
                _rec('9465 Ellis Ave', lat=None, lon=None, sqft=2600, beds=3),
            )
        )

        # Wildly different beds on fuzzy/missing-suffix match (when coords are loose/missing)
        self.assertFalse(
            addresses_match(
                _rec('9465 Ellis', lat=None, lon=None, sqft=1600, beds=2),
                _rec('9465 Ellis Ave', lat=None, lon=None, sqft=1650, beds=5),
            )
        )

        # Tight same-parcel coordinates (<= 0.03 mi) confirm match even if MLS vs county sqft/beds differ
        self.assertTrue(
            addresses_match(
                _rec('17565 Santa Monica', lat=33.7000, lon=-117.9600, sqft=2402, beds=5),
                _rec('17565 Santa Monica Cir', lat=33.70001, lon=-117.96001, sqft=1448, beds=3),
            )
        )

    def test_real_oc_variants_and_distant_same_string_parcels(self):
        # Optional leading directional
        self.assertTrue(addresses_match(_rec('12571 W Hilton St'), _rec('12571 Hilton St')))
        # Conflicting explicit directionals NEVER match
        self.assertFalse(addresses_match(_rec('100 E Main St'), _rec('100 W Main St')))

        # Suffix-as-street-word ("Beach Ter" vs "Beach Terrace Dr") and "Bch" -> "Beach"
        self.assertTrue(addresses_match(_rec('13282 Beach Ter'), _rec('13282 Beach Terrace Dr')))
        self.assertTrue(addresses_match(_rec('8891 Pebble Bch'), _rec('8891 Pebble Beach Cir')))

        # Two distant parcels with the exact same truncated address ("7 Via" 2.2 mi apart)
        # MUST receive distinct addr_keys so they are never paired as a resale.
        p1 = _rec('7 Via', 'Rancho Santa Margarita', date(2026, 2, 9), 915_000, lat=33.649092, lon=-117.578355, sqft=993)
        p2 = _rec('7 Via', 'Rancho Santa Margarita', date(2026, 8, 20), 1_525_000, lat=33.646565, lon=-117.616611, sqft=3003)
        assign_canonical_keys([p1, p2])
        self.assertNotEqual(p1['addr_key'], p2['addr_key'])
        self.assertEqual(resales.pair_repeat_sales([p1, p2]), [])


class TestCrossSourceSaleDeduplication(unittest.TestCase):
    def test_same_home_recording_lag_merges_into_one_sale(self):
        # Redfin close date vs RentCast county recording date 18 days later, $3k diff, missing suffix
        redfin_row = _rec(
            '9465 Ellis',
            sold_date=date(2026, 8, 1),
            price=1_250_000,
            sqft=1620,
            beds=3,
            source='redfin',
        )
        rentcast_row = _rec(
            '9465 Ellis Ave',
            sold_date=date(2026, 8, 19),
            price=1_253_000,
            sqft=1620,
            beds=3,
            source='rentcast',
        )
        deduped = dedupe_sales([redfin_row, rentcast_row])
        self.assertEqual(len(deduped), 1)
        merged = deduped[0]
        self.assertEqual(merged['addr'], '9465 Ellis Ave')
        self.assertEqual(merged['source'], 'rentcast')
        self.assertEqual(merged['sources'], ['redfin', 'rentcast'])
        self.assertFalse(merged['redfin_only'])

    def test_genuine_resale_keeps_both_sales_toucan(self):
        # 9413 Toucan Ave: July 2026 ~$1.275M (RentCast) and October 2026 ~$1.55M (Redfin)
        jul_rc = _rec(
            '9413 Toucan Ave',
            sold_date=date(2026, 7, 22),
            price=1_275_000,
            lat=33.6945,
            lon=-117.9631,
            sqft=1522,
            beds=4,
            source='rentcast',
        )
        # Also include a Redfin duplicate of the July sale 5 days earlier with missing suffix
        jul_rf = _rec(
            '9413 Toucan',
            sold_date=date(2026, 7, 17),
            price=1_275_000,
            lat=33.6945,
            lon=-117.9631,
            sqft=1522,
            beds=4,
            source='redfin',
        )
        oct_rf = _rec(
            '9413 Toucan Ave',
            sold_date=date(2026, 10, 5),
            price=1_550_000,
            lat=33.6945,
            lon=-117.9631,
            sqft=1522,
            beds=4,
            source='redfin',
        )
        deduped = dedupe_sales([jul_rc, jul_rf, oct_rf])
        self.assertEqual(len(deduped), 2)
        self.assertEqual(deduped[0]['addr_key'], deduped[1]['addr_key'])
        self.assertEqual([r['price'] for r in deduped], [1_275_000, 1_550_000])
        self.assertFalse(deduped[0]['redfin_only'])
        self.assertTrue(deduped[1]['redfin_only'])

        # Resale pairing finds the Toucan resale, and marks it redfin_only=True
        pairs = resales.pair_repeat_sales(deduped)
        self.assertEqual(len(pairs), 1)
        self.assertTrue(pairs[0]['redfin_only'])
        self.assertEqual(pairs[0]['buy_price'], 1_275_000)
        self.assertEqual(pairs[0]['sell_price'], 1_550_000)

        # Public display strictly filters out Redfin-only resale pairs
        basswood = _rec('18337 Basswood St', sold_date=date(2026, 12, 23), price=1_350_000, lat=33.6962, lon=-117.9615)
        self.assertEqual(len(resales.find_nearby_resales(basswood, pairs, today=date(2026, 12, 23), public_only=False)), 1)
        self.assertEqual(len(resales.find_nearby_resales(basswood, pairs, today=date(2026, 12, 23), public_only=True)), 0)

    def test_suspicious_half_price_transfer_filtered_bestel(self):
        # 6541 Bestel Ave: $0.75M -> $1.485M (50.5% ratio = likely partial-interest/non-market transfer)
        sold = [
            _rec('6541 Bestel Ave', 'Westminster', date(2026, 2, 10), 750_000, lat=33.7450, lon=-118.0150),
            _rec('6541 Bestel Ave', 'Westminster', date(2026, 8, 20), 1_485_000, lat=33.7450, lon=-118.0150),
        ]
        pairs = resales.pair_repeat_sales(sold)
        self.assertEqual(pairs, [])

    def test_same_sale_helper_distinguishes_fast_flip(self):
        # 30 days apart with +20% jump is a genuine flip, NOT same sale
        a = _rec('100 Flip St', sold_date=date(2026, 5, 1), price=1_000_000, source='rentcast')
        b = _rec('100 Flip St', sold_date=date(2026, 5, 31), price=1_200_000, source='redfin')
        self.assertFalse(is_same_sale(a, b))


if __name__ == '__main__':
    unittest.main()
