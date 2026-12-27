# Design: H (swipe, list and map)

The chosen look for the house grader, finalized 18 Dec 2026. The mock is board **"H. Swipe, list and map (E + D)"**
in the design canvas: https://claude.ai/artifact/GGKYQ7jZiYTyjhBa4AZvTh (private to the owner). The board beside it,
**"H. Score colours"**, shows how the colours were chosen and tested.

**New pages use only the variables in `page/h/tokens.css`** (no raw colours, sizes or radii). The reference copy of the board is `page/h/mock/ConceptH.html`; check a built page against it with `node page/h/compare.js <page>` (screenshots land in `out/compare/`).

It isn't built yet. The live pages (`page/index.html`, `page/v2/`) still use the older looks.

## The idea

One app, three tabs, same data:

| Tab | What it's for | Came from |
|---|---|---|
| **New for you** | Swipe through new listings one card at a time: save or skip. Quick and fun. | Concept E |
| **All homes** | A table of every graded home to sort, filter and compare; click a row for details. | Concept D |
| **Map** | The same homes on a map. Same frame as the list, so switching tabs only swaps the middle. | Concept A |

A **Saved** count sits top right on desktop; on the phone, Saved is the fourth tab.

## Layout

**Desktop (mocked at 1440 × 900)**
- Header: logo left, the three tabs as a segmented pill in the centre, "Saved 3" with a line heart icon right.
- **All homes:**
  - Filter row: tokens with ×, "+ Filter", sort, and "12 new today · swipe them →" on the right.
  - The table takes the left; a detail panel (428 px) sits on the right.
  - Table columns: score + grade word · address/city · asking · vs estimate · beds and size · free yard · save heart.
  - Footer line: "Showing 12 of 37 graded houses in Westminster, cheapest first".
- **Detail panel**, top to bottom:
  - Grade-tinted art with the big score and grade word, and a save heart.
  - Address, then a facts line: city · type · beds · baths · size · year built.
  - A one-sentence verdict ("Asking is 17% under what 8 nearby sales say it's worth").
  - Asking / Worth about / Offer about, as full prices.
  - Monthly cost line: "About $5,730/mo to own: 20% down, 6% loan over 30 years, tax and insurance".
  - Six check bars, tags, and a "Sold nearby" box with three sales.
  - Buttons: **Open on Redfin** (violet) and Compare (outline).
- **New for you:**
  - "Up next" queue on the left, the card stack in the centre.
  - Card header (46% height on desktop): bright, un-dimmed Google Street View front-of-house photo on the active top card (proxied server-side via `/api/streetview` at `640x420`, transient only) with no dark gradient scrim, a self-contained bottom-left corner score pill (grade-coloured score + grade word), and a bottom-right expand button (or tap anywhere on the photo) that opens a full-size lightbox reusing the same loaded image; falls back seamlessly to the grade-tinted road mini-map when imagery is unavailable (with a non-blocking alert pill when street photos are temporarily down).
  - Card body: address, facts line with year built, asking price + % vs estimate, a 2×2 key-numbers grid (Worth about, Offer about, Est. payment, Open yard), up to 3 tags, and the verdict or low-price warning box (the duplicate 7-check pills stay hidden on desktop since the full 7-check breakdown sits right beside the card).
  - Skip (x) / details (i) / save (heart) buttons, all line icons from one set, under the stack, followed by a direct **Open on Zillow** (or **Open on Redfin**) pill button alongside the keyboard hint (← skip · → save · ↑ details).
  - Right column: "Your shortlist" with "Compare these 3", and under it **"How it got <score> out of 100"**, the seven checks with their weights and a plain reason each.
- **Map:**
  - Price tags with a grade dot; saved homes show as violet tags with a heart.
  - The selected home has a ring and a tag ("93 · $968K · 17% under").
  - "64 homes in view · show as list", and zoom buttons.
  - A bottom bar with layers (Busy roads, Flood zones) and the grade legend.
  - The same detail panel on the right.

**Phone (mocked at 390 × 844)**
- Bottom tab bar: New, All, Map, Saved.
- **All homes:** rows show chip · address with "Grade · beds" under it · short price and vs-estimate chip · 1-tap external-link icon button (44×44, opens Zillow/Redfin directly) · heart.
- **New for you:** one card at a time showing the bright 200 px (~16:9) tap-to-expand Street View photo with corner score pill (or street mini-map fallback), facts with year built, compact 4 key numbers, compact 7-check summary, tags/verdict, and a single thumb action row combining skip (✕), info (i), a compact **Zillow ↗** / **Redfin ↗** button, and save (♥) above the tab bar.
- **Map:** a search bar, filter tokens and a layer toggle on top; bottom sliding home cards show score, address, price, save heart, and a side-by-side **Details** + primary violet **Zillow ↗** / **Redfin ↗** action row.
- **Detail sheets:** icon-only External link (`↗`), Compare, Save (`♥`), and Close (`✕`) buttons sit in the top score header (44×44 tap targets on phone), with no pinned bottom action bar on phone (`DetailPanel` hides `.detail-actions` on phone; `SwipeDetailSheet` keeps only Skip home and View on map in its bottom row).

## Colours

Near-neutral dark grey base (changed 19 Dec 2026 from indigo: the colour belongs on grades and actions, not the background). **Each colour has one job**: grade colours show the score, red means a problem, violet means an action or something you saved.

| Role | Colour | Notes |
|---|---|---|
| Page | `#0f0f12` | |
| Card / panel | `#1c1c21` | Raised panels also use white at 4–8% opacity |
| Text | `#f4f4f5` | |
| Soft text | `#c8c8ce` | 10.2:1 on card |
| Muted text | `#909099` | 5.4:1 on card; labels and secondary lines |
| **Excellent** (85+) | `#acffbd` | Art gradient to `#01d587` |
| **Good** (70–84) | `#41dfcf` | Art gradient to `#08a7a5` |
| **Fair** (55–69) | `#80b1da` | Art gradient to `#4d7db4` |
| **Weak** (40–54) | `#82868e` | Art gradient to `#50586a` |
| **Avoid** (under 40) | `#e94646` | Map dot is a hollow red ring |
| Problem text | `#ff958e` | Red text on cards (8.3:1). `#e94646` is only 4.5:1 there, so keep it for fills. |
| Action / saved | `#9e71fd` | Buttons (solid, no gradient), saved hearts, saved map tags, selected rows |
| Light violet | `#c3affe`, `#dad0fc` | Active tab icon, "new today" pill text |

Rules:
- **Icons are line icons from one set** (1.8 stroke), never emoji or text symbols like ♡ ✕ ⚠ ⓘ.
- **Grades step in both colour and lightness** (green → teal → steel blue → grey, then red), so they stay apart in colour-blind vision too.
  - Tested: neighbouring grades at least 0.07 apart in colour space under normal, red-, green- and blue-blind vision.
  - Avoid at least 0.09 from every grade; violet at least 0.12 from red.
- Grade colours fill chips, bars, dots and the card art; **text on them is page-dark `#0f0f12`** (5.0:1 on Avoid, 16.5:1 on Excellent).
- Text stays in the text colours, never in a grade colour. The exceptions are big score numbers in the shortlist and "under estimate" figures.
- "% under" chips are green-tinted; "% over" chips are red-tinted.
- **Skip is neutral grey, not red.** Skipping is a choice, not a problem.
- No orange anywhere: it read as a warning even on high scores.

## Type

- **Bricolage Grotesque**: big score numbers (112 px on the swipe card, 96 px in the detail panel, 84 px on the phone), addresses (28–32 px), prices.
- **Figtree**: everything else, 14 px base.
- **Minimum 12 px** for any text (tab-bar labels, chips, keycaps); labels and secondary lines 13 px.
- Depth from lighter surfaces and a 1 px white-8% edge; shadows soft (black 50% at most).
- No uppercase labels: table header and "Sold nearby" are sentence case, 13 px, muted.

## Shapes and sizes

- **Corner radius:**
  - 32 px: cards and the detail panel.
  - 26–28 px: side panels, table and map frames.
  - 16 px: rows and boxes.
  - 12 px: score chips.
  - Pills are fully round.
- Score chip: 38 px (52 px on phone map cards).
- **Tap areas at least 44 px** (hearts, swipe buttons). The heart icon stays 17 px inside a 44 px area. Phone filter pills are 36 px tall.
- Swipe buttons: skip 68 px, info 48 px, save 84 px on desktop; 58 / 46 / 70 px on the phone.

## Content rules

- **Every score shows its grade word**: "80 Good" in the table, "Good · 2 bd" on the phone, a legend on the map. Colour alone never carries the grade.
- **Prices:**
  - Lists, queues, map tags and phone rows use the short form: "$968K", "$1.05M".
  - The detail panel and the swipe card use full prices: "$968,000".
- **Built before 1978** gets the tag "Built 1961: test for lead" (lead paint, asbestos), the same on every screen.
- **"Free yard"** has an info-icon tooltip: "Lot left after the house, in sq ft. 2,500+ leaves room for an ADU (a small second home) or a big garden."
- **Low-price warnings** (two-level, price-aware `price_flag` from the grader):
  - **Level 1 — Priced low — ask why** (`price_flag = 'low'`, 22%+ and $260K+ below estimate, below Level 2):
    - Calm yellow (`#f7d469` text on dark surface with translucent yellow tint) with an info icon — no score penalty and stays visible when hiding extreme discounts.
    - The vs-estimate chip turns calm yellow with an info icon ("24% under").
    - On the swipe card, compare view, and detail panel, the price line reads "24% under · priced low" with an info icon.
    - On the card and detail panel, a calm yellow box explains: "Priced low — ask why. Could be priced low for a bidding war, a dated interior needing remodel work, or a catch — ask the agent."
  - **Level 2 — Too cheap to trust** (`price_flag = 'too_cheap'`, `too_cheap = True`, 30%+ and $400K+ below estimate):
    - Stronger red warning (`--problem`); price score tapers toward 55, and the "Hide too cheap to trust (30%+ & $400K+ under)" filter hides these homes.
    - The vs-estimate chip turns red with a warning icon ("34% under").
    - On the card, compare view, and detail panel, the price line reads "34% under: too cheap?" after a warning icon.
    - On the card and detail panel, a red box replaces the reason line: "Too cheap to trust. Extreme discount — usually hides major damage, leased land, unpermitted work, or a title/tenant catch. Find out why before anything else."
- **"Why <score>?"** lists the six checks with their weight (Price 30%, Lot 20%, Age 15%, Hazards 10%, Road 10%, Resale 10%), a bar, the 0–100 value and one plain line each. Use plain words, not data-source names ("Low flood risk: flood insurance not required", not "FEMA zone X").
- **No made-up data.** Every number in the mock comes from the grader's output. There's no 3D view because footprints aren't good enough to draw one honestly.

## Accessibility (checked)

- **Contrast:** all text is at least 4.5:1. The lowest pairs:
  - Avoid red on a card: 4.4 (a fill only, never text).
  - Page-dark text on the violet button: 5.7.
  - Muted text on a card: 5.4.
- **Text size:** at least 12 px. **Tap areas:** at least 44 px.
- **Keyboard:** swipe works with the arrow keys (shown under the stack).

## Changes after review (19 Dec 2026)

Reviewed with the unslop and design-taste-frontend skills; board H in the canvas was updated to match.

- Main button: solid violet, no violet → blue gradient.
- Surfaces: near-neutral greys instead of indigo; colour is kept for grades, problems and actions.
- Icons: line icons from one set; the skip ✕ and info "i" glyphs were replaced.
- Labels: sentence case, 13 px, no uppercase tracking.
- Shadows: soft, with a faint light edge, instead of heavy black.
- **Decided (26 Dec 2026):** kept the solid violet accent (`#9e71fd`), removed `--page-glow` radial blobs and colored neon button/tag shadows, fixed the 1440 px desktop header overlap (`auto minmax(0, 1fr) auto`), quieted top-bar chrome to 8 px controls, capped weights at `600`, enabled `tabular-nums` globally, fixed the uppercase `Condition & repairs` label, and unified transitions to `cubic-bezier(0.22, 1, 0.36, 1)`.
- Not yet updated: the "H. Score colours" board still shows the old indigo.

## Not designed yet

- Empty states: no listings, no saved homes, filters that match nothing.
- Homes with no score (fewer than 3 nearby sales). They need a "Not enough nearby sales to grade" card.
- The Compare view, and the Saved tab on the phone.
- A light mode (not planned; the owner prefers dark).
