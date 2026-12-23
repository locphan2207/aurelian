"""Unit tests for repeat-sale comp deduplication, 12-month resale pairing, and HUD SAFMR caching."""
import unittest
from datetime import date

import tools.resales as resales
import tools.run_job as run_job


def _sale(addr, city, sold_date, price, lat=33.6945, lon=-117.9631, sqft=1522, beds=4, baths=2, ptype='SFR'):
    return {
        'addr': addr,
        'city': city,
        'addr_key': resales.norm_addr(addr, city),
        'date': sold_date,
        'price': price,
        'lat': lat,
        'lon': lon,
        'sqft': sqft,
        'beds': beds,
        'baths': baths,
        'type': ptype,
    }


class TestRepeatSalePairing(unittest.TestCase):
    def test_toucan_pair_and_basswood_lookup(self):
        sold = [
            _sale('9413 Toucan Ave', 'Fountain Valley', date(2026, 7, 22), 1_270_000),
            _sale('9413 Toucan Ave', 'Fountain Valley', date(2026, 10, 5), 1_550_000),
        ]
        pairs = resales.pair_repeat_sales(sold)
        self.assertEqual(len(pairs), 1)
        p = pairs[0]
        self.assertEqual(p['address'], '9413 Toucan Ave')
        self.assertEqual(p['buy_date'], '2026-07-22')
        self.assertEqual(p['buy_price'], 1_270_000)
        self.assertEqual(p['sell_date'], '2026-10-05')
        self.assertEqual(p['sell_price'], 1_550_000)
        self.assertEqual(p['days_between'], 75)
        self.assertEqual(p['gap'], 280_000)
        # $1.55M * 0.93 - $1.27M * 1.015 = $1,441,500 - $1,289,050 = $152,450
        self.assertEqual(p['left_after_costs'], 152_450)

        basswood = _sale(
            '9540 Basswood Ave',
            'Fountain Valley',
            date(2026, 12, 23),
            1_350_000,
            lat=33.6962,
            lon=-117.9615,
        )
        nearby = resales.find_nearby_resales(basswood, pairs, today=date(2026, 12, 23))
        self.assertEqual(len(nearby), 1)
        item = nearby[0]
        self.assertEqual(item['address'], '9413 Toucan Ave')
        self.assertEqual(item['buy_price'], 1_270_000)
        self.assertEqual(item['sell_price'], 1_550_000)
        self.assertEqual(item['gap'], 280_000)
        self.assertEqual(item['left_after_costs'], 152_450)
        self.assertLess(item['dist_mi'], 0.25)

    def test_filters_out_non_market_and_invalid_pairs(self):
        sold = [
            # Recording-lag duplicate (5 days apart) -> exclude
            _sale('101 Lag St', 'Fountain Valley', date(2026, 5, 1), 1_000_000),
            _sale('101 Lag St', 'Fountain Valley', date(2026, 5, 6), 1_050_000),
            # Over 12 months apart (400 days) -> exclude
            _sale('102 Long St', 'Fountain Valley', date(2025, 1, 1), 1_000_000),
            _sale('102 Long St', 'Fountain Valley', date(2026, 2, 5), 1_250_000),
            # Below $200k price floor -> exclude
            _sale('103 Low St', 'Fountain Valley', date(2026, 1, 10), 150_000),
            _sale('103 Low St', 'Fountain Valley', date(2026, 6, 10), 1_200_000),
            # Identical price (trust / family transfer) -> exclude
            _sale('104 Same St', 'Fountain Valley', date(2026, 2, 1), 1_100_000),
            _sale('104 Same St', 'Fountain Valley', date(2026, 6, 1), 1_100_000),
            # Extreme jump: buy < 0.35 * sell -> exclude
            _sale('105 Jump St', 'Fountain Valley', date(2026, 2, 1), 300_000),
            _sale('105 Jump St', 'Fountain Valley', date(2026, 7, 1), 1_200_000),
            # Extreme drop: sell < 0.65 * buy -> exclude
            _sale('106 Drop St', 'Fountain Valley', date(2026, 2, 1), 1_200_000),
            _sale('106 Drop St', 'Fountain Valley', date(2026, 7, 1), 700_000),
            # Valid market resale -> keep
            _sale('107 Valid St', 'Fountain Valley', date(2026, 3, 1), 1_050_000),
            _sale('107 Valid St', 'Fountain Valley', date(2026, 8, 15), 1_320_000),
        ]
        pairs = resales.pair_repeat_sales(sold)
        self.assertEqual([p['address'] for p in pairs], ['107 Valid St'])

    def test_nearby_resales_excludes_self_old_far_and_caps_at_5(self):
        target = _sale('100 Home St', 'Fountain Valley', date(2026, 12, 1), 1_200_000, lat=33.7000, lon=-117.9600)
        sold = [
            # Self -> excluded
            _sale('100 Home St', 'Fountain Valley', date(2026, 2, 1), 1_000_000, lat=33.7000, lon=-117.9600),
            _sale('100 Home St', 'Fountain Valley', date(2026, 8, 1), 1_200_000, lat=33.7000, lon=-117.9600),
            # Too old (> 730 days before today) -> excluded
            _sale('200 Old St', 'Fountain Valley', date(2023, 6, 1), 950_000, lat=33.7010, lon=-117.9600),
            _sale('200 Old St', 'Fountain Valley', date(2024, 1, 1), 1_150_000, lat=33.7010, lon=-117.9600),
            # Too far (> 1.5 mi) -> excluded
            _sale('300 Far St', 'Fountain Valley', date(2026, 2, 1), 1_000_000, lat=33.7500, lon=-117.9600),
            _sale('300 Far St', 'Fountain Valley', date(2026, 8, 1), 1_250_000, lat=33.7500, lon=-117.9600),
        ]
        # Add 6 valid nearby resales at increasing distances
        for i in range(1, 7):
            lat = 33.7000 + i * 0.002
            sold.append(_sale(f'{i} Near St', 'Fountain Valley', date(2026, 2, 1), 1_000_000, lat=lat, lon=-117.9600))
            sold.append(_sale(f'{i} Near St', 'Fountain Valley', date(2026, 8, 1), 1_250_000, lat=lat, lon=-117.9600))

        pairs = resales.pair_repeat_sales(sold)
        nearby = resales.find_nearby_resales(target, pairs, today=date(2026, 12, 23))
        self.assertEqual([n['address'] for n in nearby], ['1 Near St', '2 Near St', '3 Near St', '4 Near St', '5 Near St'])


class TestCompDeduplication(unittest.TestCase):
    def test_keeps_only_most_recent_sale_per_address_before_when(self):
        target_key = resales.norm_addr('9540 Basswood Ave', 'Fountain Valley')
        pool = [
            _sale('9413 Toucan Ave', 'Fountain Valley', date(2026, 7, 22), 1_270_000),
            _sale('9413 Toucan Ave', 'Fountain Valley', date(2026, 10, 5), 1_550_000),
            _sale('9540 Basswood Ave', 'Fountain Valley', date(2026, 9, 1), 1_300_000),
            _sale('100 Other St', 'Fountain Valley', date(2025, 1, 1), 1_100_000),  # > 365 days old
            _sale('200 Future St', 'Fountain Valley', date(2026, 12, 25), 1_400_000),  # after `when`
        ]
        # Active listing on Dec 23, 2026: only the Oct 5 Toucan sale should be kept
        deduped = resales.dedupe_latest_sales_before(pool, target_key, date(2026, 12, 23))
        self.assertEqual([(c['addr'], c['date'], c['price']) for c in deduped], [
            ('9413 Toucan Ave', date(2026, 10, 5), 1_550_000),
        ])

        # Backtest on Sep 1, 2026 (causal): only the Jul 22 Toucan sale is strictly prior
        deduped_sep = resales.dedupe_latest_sales_before(pool, target_key, date(2026, 9, 1))
        self.assertEqual([(c['addr'], c['date'], c['price']) for c in deduped_sep], [
            ('9413 Toucan Ave', date(2026, 7, 22), 1_270_000),
        ])


class TestRunJobHudSafmr(unittest.TestCase):
    def test_hud_safmr_in_market_files(self):
        self.assertIn('hud_safmr.json', run_job.MARKET_FILES)


if __name__ == '__main__':
    unittest.main()
