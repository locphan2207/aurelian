# What testing found

Test method: every sold home priced **only from sales before it**; report the median miss and % within 10%.

| Version | Data | Median miss | Within 10% |
|---|---|---|---|
| Zillow ZIP value | 117 sales from web search | 11.8% | — |
| Same-ZIP price per sq ft (the first spec) | same | 11.2% | — |
| + size adjustment / + nearby ZIPs | same | 8.3% / 9.0% | 55% |
| Same-ZIP price per sq ft | Redfin, 1,053 sales, 3 cities | 8.7% | 56% |
| **Nearest similar sales (now)** | Redfin, 795 priced | **6.7%** | **68%** |

- The **ZIP-level "area score" backtest** (in `archive/zip-backtest/`) was the wrong deliverable. The owner
  wants each *listing* graded, not each ZIP.
- **Confidence labels don't work**: high/medium/low estimates miss by 5.6/7.0/7.1%. Treat every estimate as ±7%.
- **Busy road is real**: homes within 300 ft of a major road sold ~2% under their neighbours (likely 0.6–3.9%).
  Adding it moved within-10% from 67% to 68%.
- **No measurable price effect**: freeway within 500 ft, FEMA flood zone A (if anything slightly higher).
  Oil wells: only 8 sold homes near one, too few. They're scored for living/insurance/ADU reasons, not price.
- 88% of homes are in a liquefaction zone, so it's noted, not scored. CAL FIRE has **no fire zones** in these cities.
- Listings ask a median ~2% over the estimate, so a listing showing "under estimate" isn't a built-in bias of the method.
- Bugs that testing caught: a fixed budget was invented (removed); price check saturated so 11 homes tied
  at 98; cheap listings scored Excellent on fake discounts; homes with no sales nearby scored Excellent on
  lot and age alone; shared HOA land counted as a yard; label and rounded score disagreed.
