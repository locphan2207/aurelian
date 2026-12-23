"""Unit tests for size-adjusted house rent estimation (Issue #64)."""
import os
import sys
import unittest

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from tools.rent import (
    RENT_REF_SQFT_BY_BEDS,
    RENT_SIZE_MAX_MULT,
    RENT_SIZE_MIN_MULT,
    estimate_hud_house_rent,
    ref_sqft_for_beds,
    rent_size_multiplier,
)


class TestRentSizeAdjustment(unittest.TestCase):
    def test_bedroom_reference_lookup_and_bounds(self):
        self.assertEqual(ref_sqft_for_beds(0), 550)
        self.assertEqual(ref_sqft_for_beds(1), 700)
        self.assertEqual(ref_sqft_for_beds(2), 1150)
        self.assertEqual(ref_sqft_for_beds(3), 1400)
        self.assertEqual(ref_sqft_for_beds(4), 1900)
        self.assertEqual(ref_sqft_for_beds(5), 2400)
        self.assertEqual(ref_sqft_for_beds(6), 2800)
        # 7+ beds capped at 6BR reference; negative beds clamped to 0BR; missing defaults to 3BR
        self.assertEqual(ref_sqft_for_beds(8), 2800)
        self.assertEqual(ref_sqft_for_beds(-1), 550)
        self.assertEqual(ref_sqft_for_beds(None), 1400)
        # All expected bedroom keys present
        for br in range(0, 7):
            self.assertIn(br, RENT_REF_SQFT_BY_BEDS)

    def test_missing_or_zero_sqft_returns_neutral_multiplier(self):
        self.assertEqual(rent_size_multiplier(None, 4), 1.0)
        self.assertEqual(rent_size_multiplier(0, 4), 1.0)
        self.assertEqual(rent_size_multiplier(-500, 3), 1.0)
        self.assertEqual(rent_size_multiplier('bad', 3), 1.0)

    def test_multiplier_at_reference_and_clamping(self):
        # At exact reference sqft -> 1.0
        self.assertAlmostEqual(rent_size_multiplier(1900, 4), 1.0, places=6)
        self.assertAlmostEqual(rent_size_multiplier(1400, 3), 1.0, places=6)
        # Tiny home -> clamped to RENT_SIZE_MIN_MULT (0.80)
        self.assertEqual(rent_size_multiplier(800, 4), RENT_SIZE_MIN_MULT)
        # Huge mansion -> clamped to RENT_SIZE_MAX_MULT (1.25)
        self.assertEqual(rent_size_multiplier(5000, 4), RENT_SIZE_MAX_MULT)

    def test_basswood_4br_1638_sqft_and_range(self):
        # 18337 Basswood St: 4BR, 1,638 sqft, 92708 HUD SAFMR $5,580
        rent, lo, hi, mult = estimate_hud_house_rent(5580, 'SFR', 1638, 4)
        self.assertAlmostEqual(mult, (1638 / 1900) ** 0.5, places=6)
        self.assertEqual(rent, 5200)
        self.assertEqual(lo, 4550)
        self.assertEqual(hi, 5800)
        self.assertLess(lo, rent)
        self.assertGreater(hi, rent)

    def test_same_zip_same_beds_different_sizes_diverge(self):
        # Two 4BR houses in 92708 (HUD $5,580): 1,426 sqft vs 2,562 sqft
        small_rent, _, _, _ = estimate_hud_house_rent(5580, 'SFR', 1426, 4)
        large_rent, _, _, _ = estimate_hud_house_rent(5580, 'SFR', 2562, 4)
        self.assertEqual(small_rent, 4850)
        self.assertEqual(large_rent, 6500)
        self.assertLess(small_rent, large_rent)

    def test_townhouse_keeps_092_scale_with_size_adjustment(self):
        # 3165 College Ave: 3BR TH, 1,240 sqft, 92626 HUD $4,900
        rent, lo, hi, _ = estimate_hud_house_rent(4900, 'TH', 1240, 3)
        sfr_rent, _, _, _ = estimate_hud_house_rent(4900, 'SFR', 1240, 3)
        self.assertLess(rent, sfr_rent)
        self.assertEqual(rent, 4250)
        self.assertEqual(lo, 3750)
        self.assertEqual(hi, 4750)

    def test_adu_rent_and_breakeven_recalculation_consistency(self):
        # ADU rent stays 90% of HUD 1BR SAFMR regardless of main house sqft
        adu_1br_92708 = 2940
        rent_adu = round((adu_1br_92708 * 0.90) / 50.0) * 50
        self.assertEqual(rent_adu, 2650)

        # Lower main house rent increases net_monthly_with_adu (more out of pocket)
        # and lowers total rent available for breakeven calculation.
        old_house_rent = round(5580 / 50.0) * 50  # 5600
        new_house_rent, _, _, _ = estimate_hud_house_rent(5580, 'SFR', 1638, 4)  # 5200
        ref_monthly = 7590
        adu_loan_monthly = 1690
        old_net = round(ref_monthly + adu_loan_monthly - old_house_rent - rent_adu)
        new_net = round(ref_monthly + adu_loan_monthly - new_house_rent - rent_adu)
        self.assertEqual(new_net - old_net, old_house_rent - new_house_rent)
        self.assertEqual(new_net - old_net, 400)


if __name__ == '__main__':
    unittest.main()
