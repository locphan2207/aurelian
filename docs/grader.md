# How the grader works (`grader.py`)

**Estimate (what it's worth):** up to 8 nearest similar sales: same type (house or townhouse), sold before
the date being priced, within 1 mile and 365 days, size 0.7–1.4×, beds ±1, lot 0.6–1.6× for houses. Each sale
is moved to today with Zillow's ZIP home-value index, sized with (sqft ratio)^0.7, and lowered 2% if the
home is within 300 ft of a major road and the sale isn't (or raised, the other way round). Median of those.
Fewer than 3 sales → no estimate → **no score**.

**Six checks, each 0–100, weighted:** price 30, lot 20, age 15, hazards 10, road 10, resale 10. Missing checks
are left out and the rest re-weighted.
- Price: 60 at the estimate; +3 per % under (100 at ~13% under), −5 per % over.
- Lot: free yard = lot − 0.75 × house sq ft; 4,500+ → 100, 3,500 → 85, 2,500 → 65, 1,500 → 40, else 10.
  Townhouses and shared HOA lots (`#` in the address, or HOA with a lot over 15,000 sq ft) → 15.
- Age: 2000+ → 85, 1980+ → 75, 1960+ → 62, older 50; −8 if baths < beds/2. Pre-1978 notes lead/asbestos.
- Hazards: FEMA zone A/AE −50 (V −70), tsunami evacuation area −25, oil well ≤100 ft −50 (≤300 ft −15).
- Road: within 150 ft of a major road → 40, ≤300 ft → 70; freeway ≤500 ft → at most 50, ≤1,000 ft −10.
- Resale: house 80 / townhouse 55; 3–4 beds +10, ≤2 −10, 6+ −15; house with HOA ≥ $150 −10.

**Overrides:** asking > 15% over estimate → score capped at 39. Asking > 20% under → price check set to 60 and
a "too cheap to trust" warning. Labels: 85 Excellent, 70 Good, 55 Fair, 40 Weak, else Avoid (from the rounded score).
**Offer** = 2% under the lower of asking and estimate, 4% if listed over twice the city's median days.
Shown, not scored: monthly cost (6%, 20% down, 30 yr, 1.1% tax, $200 insurance, HOA), price per sq ft of
house and of lot against the city's typical listing.
