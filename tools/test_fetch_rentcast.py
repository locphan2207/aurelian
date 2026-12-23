"""Unit tests for RentCast sale-history extraction and monthly call-budget guards."""
import csv
import os
import tempfile
import unittest
from datetime import date

import tools.fetch_rentcast as fetch_rentcast
import tools.run_job as run_job


def _toucan_record():
    return {
        'id': '9413-Toucan-Ave,-Fountain-Valley,-CA-92708',
        'addressLine1': '9413 Toucan Ave',
        'city': 'Fountain Valley',
        'state': 'CA',
        'zipCode': '92708',
        'county': 'Orange',
        'countyFips': '059',
        'latitude': 33.6945,
        'longitude': -117.9631,
        'propertyType': 'Single Family',
        'bedrooms': 4,
        'bathrooms': 2,
        'squareFootage': 1522,
        'lotSize': 7200,
        'yearBuilt': 1971,
        'lastSaleDate': '2026-10-05T00:00:00.000Z',
        'lastSalePrice': 1550000,
        'features': {'pool': True},
        'history': {
            '2026-07-22': {
                'event': 'Sale',
                'date': '2026-07-22T00:00:00.000Z',
                'price': 1275000,
            },
            '2026-10-05': {
                'event': 'Sale',
                'date': '2026-10-05T00:00:00.000Z',
                'price': 1550000,
            },
        },
    }


class TestSoldToRows(unittest.TestCase):
    def test_extracts_both_sales_and_deduplicates_last_sale(self):
        rows = fetch_rentcast.sold_to_rows(_toucan_record())
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]['ADDRESS'], '9413 Toucan Ave')
        self.assertEqual(rows[0]['SOLD DATE'], 'July-22-2026')
        self.assertEqual(rows[0]['PRICE'], 1275000)
        self.assertEqual(rows[0]['LAST_SALE_DATE'], '2026-07-22')
        self.assertEqual(rows[0]['HAS_POOL'], '1')

        self.assertEqual(rows[1]['SOLD DATE'], 'October-05-2026')
        self.assertEqual(rows[1]['PRICE'], 1550000)
        self.assertEqual(rows[1]['LAST_SALE_DATE'], '2026-10-05')

    def test_skips_non_sale_zero_price_and_invalid_dates(self):
        rec = _toucan_record()
        rec['history'] = {
            '2026-06-01': {'event': 'Sale Listing', 'date': '2026-06-01', 'price': 1300000},
            '2026-06-15': {'event': 'Sale', 'date': '2026-06-15', 'price': 0},
            '2026-06-20': {'event': 'Sale', 'date': '2026-06-20', 'price': -50000},
            '2026-06-25': {'event': 'Sale', 'date': '2026-06-25', 'price': None},
            'bad-date': {'event': 'Sale', 'date': 'not-a-date', 'price': 1100000},
            '2026-07-22': {'event': 'Sale', 'date': '2026-07-22T00:00:00.000Z', 'price': 1275000},
        }
        rows = fetch_rentcast.sold_to_rows(rec)
        self.assertEqual(
            [(r['LAST_SALE_DATE'], r['PRICE']) for r in rows],
            [('2026-07-22', 1275000), ('2026-10-05', 1550000)],
        )

    def test_supports_list_history_and_missing_history(self):
        rec = _toucan_record()
        rec['history'] = [
            {'event': 'Sale', 'date': '2025-11-10', 'price': 1150000},
            {'event': 'Rental Listing', 'date': '2026-01-01', 'price': 4500},
        ]
        rows = fetch_rentcast.sold_to_rows(rec)
        self.assertEqual(
            [(r['LAST_SALE_DATE'], r['PRICE']) for r in rows],
            [('2025-11-10', 1150000), ('2026-10-05', 1550000)],
        )

        rec_no_hist = _toucan_record()
        rec_no_hist.pop('history')
        rows_no_hist = fetch_rentcast.sold_to_rows(rec_no_hist)
        self.assertEqual(
            [(r['LAST_SALE_DATE'], r['PRICE']) for r in rows_no_hist],
            [('2026-10-05', 1550000)],
        )

    def test_sold_to_row_wrapper_keeps_last_sale(self):
        row = fetch_rentcast.sold_to_row(_toucan_record())
        self.assertEqual(row['SOLD DATE'], 'October-05-2026')
        self.assertEqual(row['PRICE'], 1550000)


class TestMergeSoldHistory(unittest.TestCase):
    def test_keeps_both_sales_dedupes_date_padding_and_applies_keep_days(self):
        today = date(2026, 12, 23)
        rec = _toucan_record()
        rec['history']['2024-01-10'] = {
            'event': 'Sale',
            'date': '2024-01-10T00:00:00.000Z',
            'price': 990000,
        }
        rows = fetch_rentcast.sold_to_rows(rec)
        # Also include an unpadded Redfin-style duplicate for Oct 5, 2026 and a $0 row.
        dup_unpadded = dict(rows[-1], **{'SOLD DATE': 'October-5-2026'})
        zero_row = dict(rows[-1], **{'SOLD DATE': 'November-01-2026', 'PRICE': 0})

        with tempfile.TemporaryDirectory() as tmp:
            csv_path = os.path.join(tmp, 'sold_history.csv')
            total, added = fetch_rentcast.merge_sold_history(
                csv_path, rows + [dup_unpadded, zero_row], today=today
            )
            self.assertEqual(total, 2)
            self.assertEqual(added, 2)

            with open(csv_path, newline='') as f:
                saved = list(csv.DictReader(f))
            self.assertEqual(len(saved), 2)
            self.assertEqual(
                [(r['ADDRESS'], r['LAST_SALE_DATE'], r['PRICE']) for r in saved],
                [
                    ('9413 Toucan Ave', '2026-07-22', '1275000'),
                    ('9413 Toucan Ave', '2026-10-05', '1550000'),
                ],
            )

            # Re-merging the same rows adds 0 duplicates.
            total2, added2 = fetch_rentcast.merge_sold_history(csv_path, rows, today=today)
            self.assertEqual(total2, 2)
            self.assertEqual(added2, 0)


class TestMonthlyCallBudget(unittest.TestCase):
    def test_resolve_effective_max_calls(self):
        self.assertEqual(run_job.resolve_effective_max_calls(20, 0, monthly_cap=50), 20)
        self.assertEqual(run_job.resolve_effective_max_calls(40, 35, monthly_cap=50), 15)
        self.assertEqual(run_job.resolve_effective_max_calls(20, 50, monthly_cap=50), 0)
        self.assertEqual(run_job.resolve_effective_max_calls(20, 59, monthly_cap=50), 0)
        self.assertEqual(run_job.resolve_effective_max_calls(None, 45, monthly_cap=50), 5)


if __name__ == '__main__':
    unittest.main()
