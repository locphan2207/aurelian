# Redfin download quirks

- One download holds at most ~350 rows, so split searches (by city, by houses vs townhouses).
- Sold files: date like `May-12-2026` (`%B-%d-%Y`); no asking price; some rows undated (skipped).
- The URL column is named `URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)`.
- For-sale files include "New Construction Plan" rows (not homes yet, skipped).
- Data in Drive, 13 Dec 2026: for sale in FV, HB, GG, Westminster; sold in FV (Dec 2025–Dec 2026),
  GG and Westminster (Apr–Sep 2026 only).
