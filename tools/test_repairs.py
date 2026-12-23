"""Unit tests for OC rough repair cost ranges and resale comparison copy."""

import unittest

import tools.repairs as repairs


class TestRepairConfigAndRanges(unittest.TestCase):
    def test_config_has_verified_sources_and_fields(self):
        cfg = repairs.load_repair_config()
        self.assertEqual(cfg['last_checked'], '2026-12-23')
        self.assertGreaterEqual(len(cfg['sources']), 4)
        self.assertEqual(
            cfg['disclaimer'],
            'Rough guess, not a quote. Hidden problems cost extra.',
        )
        for word in ('fixer', 'as-is', 'bring your contractor', 'completely remodeled'):
            self.assertIn(word, cfg['condition_clue_words'])
        self.assertEqual(cfg['jobs']['light_update']['per_sqft_low'], 60)
        self.assertEqual(cfg['jobs']['light_update']['per_sqft_high'], 120)
        self.assertEqual(cfg['jobs']['mid_range']['per_sqft_low'], 175)
        self.assertEqual(cfg['jobs']['mid_range']['per_sqft_high'], 300)

    def test_basswood_1638_sqft_ranges(self):
        est = repairs.estimate_repairs(1638, condition='unknown')
        self.assertIsNotNone(est)
        self.assertEqual(est['light_low'], 100_000)
        self.assertEqual(est['light_high'], 200_000)
        self.assertEqual(est['mid_low'], 290_000)
        self.assertEqual(est['mid_high'], 490_000)

    def test_fixer_shows_ranges_and_remodeled_omits_them(self):
        self.assertIsNotNone(repairs.estimate_repairs(1638, condition='fixer'))
        self.assertIsNone(repairs.estimate_repairs(1638, condition='remodeled'))
        self.assertIsNone(repairs.estimate_repairs(None, condition='unknown'))
        self.assertIsNone(repairs.estimate_repairs(0, condition='unknown'))

    def test_never_produces_single_exact_number_even_for_tiny_sqft(self):
        for sqft in (50, 100, 250, 600, 1200, 3500):
            est = repairs.estimate_repairs(sqft, condition='unknown')
            self.assertIsNotNone(est)
            self.assertGreater(est['light_high'], est['light_low'])
            self.assertGreater(est['mid_high'], est['mid_low'])


class TestResaleComparisonCopy(unittest.TestCase):
    def setUp(self):
        self.basswood = repairs.estimate_repairs(1638, condition='unknown')

    def test_empty_resales_returns_none(self):
        self.assertIsNone(repairs.compare_repairs_to_resales(self.basswood, []))
        self.assertIsNone(repairs.compare_repairs_to_resales(self.basswood, None))
        self.assertIsNone(
            repairs.compare_repairs_to_resales(None, [{'left_after_costs': 152_450}])
        )

    def test_basswood_with_toucan_resale(self):
        sentence = repairs.compare_repairs_to_resales(
            self.basswood,
            [{'left_after_costs': 152_450}],
        )
        self.assertIsNotNone(sentence)
        self.assertIn('$152,000', sentence)
        self.assertIn('light update', sentence)
        self.assertIn('mid-range remodel', sentence)
        self.assertNotIn('profit', sentence.lower())

    def test_all_comparison_regimes_never_mention_profit(self):
        cases = [
            ([-25_000], 'short'),
            ([0], 'broke even'),
            ([60_000], 'less than even a light update'),
            ([140_000, 160_000], 'roughly enough for a light update'),
            ([240_000], 'enough to cover a light update'),
            ([360_000], 'in the ballpark of a mid-range remodel'),
            ([550_000], 'above the rough range'),
        ]
        for vals, expected_phrase in cases:
            resales = [{'left_after_costs': v} for v in vals]
            sentence = repairs.compare_repairs_to_resales(self.basswood, resales)
            self.assertIsNotNone(sentence)
            self.assertIn(expected_phrase, sentence)
            self.assertNotIn('profit', sentence.lower())


if __name__ == '__main__':
    unittest.main()
