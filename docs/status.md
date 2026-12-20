# Status, results, and published pages

## Results on 13 Dec 2026

371 listings, 187 scored (17 Excellent, 85 Good). Top: 13631 Sutter Dr (Westminster),
10431 Kamuela (HB), 11922 Jacalene Ln (GG), 15914 Mount Jackson St (FV), 6202 Cornell (HB), 9171 Sherry (HB).

## Open items

1. **Huntington Beach sold file**: 160 of 192 HB listings have no score without it.
2. Sold files for **Oct 2026–now** for GG and Westminster (theirs stop at 9 Sep).
3. Schools, crime (only city-level is free), neighbourhood income (Census), airport noise, Mello-Roos.
4. Not gradable from data: a death in the house (CA sellers must disclose one within 3 years; ask in writing).
5. Ideas: test which area checks predict price growth with the 10 years of Zillow ZIP values; condition from photos.

## Published pages (claude.ai, private to the owner)

- House grader (the results): https://claude.ai/artifact/MvTCRyEG7SB3Mvhk65EL53 — a dashboard artifact; its
  datasets are JSON files uploaded as assets (`listings`, `sold_test`, `methods`); the page source is `page/index.html`.
- House grader, redesign (17 Dec 2026, map-first, plain page): https://claude.ai/artifact/KGWzs3DaGgcuzU389ztfGG —
  source `page/v2/index.html`; `python3 page/v2/build.py` (after `run_all.sh`) writes its `homes.json` and `roads.json`,
  published beside the page with publish_files. Not yet replacing the dashboard above.
- Design canvas (18 Dec 2026): https://claude.ai/artifact/GGKYQ7jZiYTyjhBa4AZvTh. The chosen look is board **H**
  (swipe, list and map); it's written up in `docs/design.md` (revised 19 Dec 2026: solid violet, neutral greys, line icons; accent colour still open). Build new pages to that doc. Not built yet.
  Guard rails in `page/h/`: `tokens.css` (every colour, font, size, radius, shadow and spacing step, named by role;
  new pages use only these), `mock/ConceptH.html` (the board as a standalone reference, all listing details made up;
  `?screen=list|swipe|map`), and `compare.js` (`node page/h/compare.js <page> [screen]` puts the page and the
  reference side by side at 1440×900 and 390×844 in `out/compare/`).
- Buyer's guide: https://claude.ai/artifact/QRfUx1LDhB8hMnWkCUiDeq
- Grader spec (first version, not updated with test results): https://claude.ai/artifact/STiEtoutDcS3yRKFEKcybP
- ZIP area backtest (superseded): https://claude.ai/artifact/8PCoSHU3qkBy22MnjdCcHu
