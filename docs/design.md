# Design: H (list and map)

The chosen look for the house grader, finalized 18 Dec 2026 from board **"H. Swipe, list and map (E + D)"**
in the design canvas: https://claude.ai/artifact/GGKYQ7jZiYTyjhBa4AZvTh (private to the owner). The board beside it,
**"H. Score colours"**, shows how the colours were chosen and tested. (The original "New for you" swipe tab was removed on 28 Dec 2026 so the app focuses on All homes, Map, and Saved.)

**New pages use only the variables in `page/h/tokens.css`** (no raw colours, sizes or radii). The reference copy of the board is `page/h/mock/ConceptH.html`; check a built page against it with `node page/h/compare.js <page>` (screenshots land in `out/compare/`).

## The idea

One app, two main browsing views plus Saved, same data:

| Tab | What it's for | Came from |
|---|---|---|
| **All homes** | A table of every graded home to sort, filter and compare; click a row for details. | Concept D |
| **Map** | The same homes on a map. Same frame as the list, so switching tabs only swaps the middle. | Concept A |

A **Saved** count sits top right on desktop; on the phone, Saved is the third tab in the bottom bar (`All`, `Map`, `Saved`).

## Layout

**Desktop (mocked at 1440 × 900)**
- Header: logo left, the two main tabs (`All homes`, `Map`) as a segmented pill in the centre, and actions (`How scores work`, `Check address`, `Saved N`, sign-in/user) on the right.
  - Brand mark (V1): bare 2-path A-frame (`--action` `#9e71fd`) with an arched doorway (`--grade-excellent` `#acffbd` on dark grounds; adaptive `--grade-excellent-deep` `#01d587` on light grounds in the favicon), backed by standalone vectors in `web/public/logo.svg` and `web/public/favicon.svg`.
- **All homes:**
  - Opens with the `80+` score filter active by default (removable in one tap via the `Score 80+ ×` token or Reset filters).
  - Filter row: tokens with ×, "+ Filter", sort, and "12 new today · newest first" on the right (switches sort to newest first).
  - The table takes the left; a detail panel (428 px) sits on the right.
  - Table columns: score + grade word · address (with city, beds, baths & year built below) · price (asking + vs-estimate pill stacked) · house area (with $/sq ft below) · lot area · on market (days listed) · save heart. Column headers are clickable to sort.
  - Footer line: "Showing 12 of 37 graded houses in Westminster, cheapest first".
- **Detail panel**, top to bottom:
  - Grade-tinted art with the big score and grade word, and a save heart.
  - Address, then a facts line: city · type · beds · baths · size · year built.
  - Google Street View exterior photo (16:9, tap/click to expand fullscreen; collapses silently if no Street View imagery exists, or shows a compact alert if the photo API fails).
  - A one-sentence verdict ("Asking is 17% under what 8 nearby sales say it's worth").
  - Asking / Worth about / Offer about, as full prices.
  - **Monthly cost & bargaining** card: Today vs. Low-rate pill toggle, At asking / At offer monthly tiles (with savings badge), compact loan assumptions line, a single-line bargaining strip, and scannable stacked rows with bold (700) figures for Realistic ask vs. Match low-rate payment, Seller rate help, Similar homes range, CA tax lock / Refi later, and If you rent it out (Main house, Backyard ADU, net cash flow, and breakeven rate).
  - Seven check cards, tags, and a "Sold nearby" box with recent sales.
  - Buttons: **Open on Redfin** / **Open on Zillow** (violet) and Compare (outline).
- **Map:**
  - Shares the same filter state as All homes, so it opens with the `80+` score pill active by default (removable in one tap via `All`, tapping `80+` again, or `Clear filters`).
  - Filter row: score pills (`All`, `55+`, `70+`, `80+`, `85+`), tokens with ×, "+ Filter", and "12 new today · see newest →" on the right (opens All homes sorted newest first).
  - Price tags with a grade dot; saved homes show as violet tags with a heart.
  - The selected home has a ring and a tag ("93 · $968K · 17% under").
  - "64 homes in view · show as list", and zoom buttons.
  - A bottom bar with layers (Busy roads, Flood zones) and the grade legend.
  - The same detail panel on the right, sized wider on the Map tab (`clamp(480px, 42vw, 840px)` on desktop ≥ 1101 px, scaling down to `clamp(400px, 44vw, 480px)` at 900–1100 px) while keeping the map spacious.

**Phone (mocked at 390 × 844)**
- Bottom tab bar (3 evenly spaced tabs): All, Map, Saved.
- **All homes:** rows show chip · address with "Grade · beds" under it · short price and vs-estimate chip · 1-tap external-link icon button (44×44, opens Zillow/Redfin directly) · heart.
- **Map:** a search bar, filter tokens and a layer toggle on top; wide bottom sliding home cards (near full viewport width with a subtle peek of the next card, up to 560 px wide on tablets, matching the 560 px detail sheet cap) show score, address, price, save heart, and a side-by-side **Details** + primary violet **Zillow ↗** / **Redfin ↗** action row.
- **Detail sheets:** icon-only External link (`↗`), Compare, Save (`♥`), and Close (`✕`) buttons sit in the top score header (44×44 tap targets on phone), with no pinned bottom action bar on phone (`DetailPanel` hides `.detail-actions` on phone).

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
- **Scrollbars stay neutral graphite** (transparent track, slim pill thumb in translucent white that brightens on hover/drag; never violet or grade colours, and mobile horizontal pill/card strips keep scrollbars hidden).

## Type

- **Bricolage Grotesque**: big score numbers (96 px in the detail panel, 84 px on the phone), addresses (28–32 px), prices.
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
- **Tap areas at least 44 px** (hearts, header action buttons). The heart icon stays 17 px inside a 44 px area. Phone filter pills are 36 px tall.

## Content rules

- **Every score shows its grade word**: "80 Good" in the table, "Good · 2 bd" on the phone, a legend on the map. Colour alone never carries the grade.
- **Prices:**
  - Lists, map tags and phone rows use the short form: "$968K", "$1.05M".
  - The detail panel and compare view use full prices: "$968,000".
- **Built before 1978** gets the tag "Built 1961: test for lead" (lead paint, asbestos), the same on every screen.
- **"Free yard"** has an info-icon tooltip: "Lot left after the house, in sq ft. 2,500+ leaves room for an ADU (a small second home) or a big garden."
- **Low-price warnings** (two-level, price-aware `price_flag` from the grader):
  - **Level 1 — Priced low — ask why** (`price_flag = 'low'`, 22%+ and $260K+ below estimate, below Level 2):
    - Calm yellow (`#f7d469` text on dark surface with translucent yellow tint) with an info icon — no score penalty and stays visible when hiding extreme discounts.
    - The vs-estimate chip turns calm yellow with an info icon ("24% under").
    - On the compare view and detail panel, the price line reads "24% under · priced low" with an info icon.
    - On the detail panel, a calm yellow box explains: "Priced low — ask why. Could be priced low for a bidding war, a dated interior needing remodel work, or a catch — ask the agent."
  - **Level 2 — Too cheap to trust** (`price_flag = 'too_cheap'`, `too_cheap = True`, 30%+ and $400K+ below estimate):
    - Stronger red warning (`--problem`); price score tapers toward 55, and the "Hide too cheap to trust (30%+ & $400K+ under)" filter hides these homes.
    - The vs-estimate chip turns red with a warning icon ("34% under").
    - On the compare view and detail panel, the price line reads "34% under: too cheap?" after a warning icon.
    - On the detail panel, a red box replaces the reason line: "Too cheap to trust. Extreme discount — usually hides major damage, leased land, unpermitted work, or a title/tenant catch. Find out why before anything else."
- **"Why <score>?"** lists the six checks with their weight (Price 30%, Lot 20%, Age 15%, Hazards 10%, Road 10%, Resale 10%), a bar, the 0–100 value and one plain line each. Use plain words, not data-source names ("Low flood risk: flood insurance not required", not "FEMA zone X").
- **No made-up data.** Every number in the mock comes from the grader's output. There's no 3D view because footprints aren't good enough to draw one honestly.

## Accessibility (checked)

- **Contrast:** all text is at least 4.5:1. The lowest pairs:
  - Avoid red on a card: 4.4 (a fill only, never text).
  - Page-dark text on the violet button: 5.7.
  - Muted text on a card: 5.4.
- **Text size:** at least 12 px. **Tap areas:** at least 44 px.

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
