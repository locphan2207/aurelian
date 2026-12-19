# Prompts to reuse

## 1. Download from Redfin (paste into Claude in Chrome)

The cloud session can't drive a browser, so the downloads are done by Claude in Chrome, in your own
logged-in browser. Edit the city list and the "sold in" window, then paste:

```
Download Redfin search results as CSV files for me. Use only Redfin's own "Download All" link under
the list of results. Don't copy data off pages any other way, and don't use Zillow or Realtor.com.

Cities: Fountain Valley, Huntington Beach, Garden Grove, Westminster (all in Orange County, CA).

For each city, make these downloads:
1. For sale: filters Home type = House and Townhouse; status = For sale (include Coming soon).
2. Sold: same home types; "Sold in last" = 1 year (use 3 months if this is a weekly update).

Rules:
- One download holds at most about 350 homes. If a search shows more than 330 results, split it
  by price before downloading (for example under $900K, $900K–$1.3M, over $1.3M) so no part is cut off.
- Don't change any other filter (beds, baths, size). I want everything.
- If Redfin asks me to sign in, or shows a captcha or an error, stop and tell me. Don't work around it.
- Name each file redfin_<YYYY-MM-DD>_<for-sale|sold>_<city>[_<price part>].csv, lowercase with dashes,
  e.g. redfin_2026-12-20_sold_huntington-beach_under-900k.csv

When done, upload the files to my Google Drive folder "OC house grader data", then give me a table:
file name, city, for sale or sold, number of homes, and the search's result count on Redfin (they
should match; if not, say which).
```

## 2. Regrade (paste into a cloud session on the aurelian repo, "OC house deals" environment)

```
New Redfin files are in my Google Drive folder "OC house grader data" (the ones dated <DATE>).
Put every Redfin file from that folder into data/redfin/, run tools/fetch_public_data.sh and
tools/run_all.sh, and tell me briefly: how the test numbers changed, how many listings are now
scored, the top 10, and anything new that's flagged. Then update the results page and commit
any code changes. Keep the answer short.
```

## 3. Lock the build to design H (paste into a cloud session on the aurelian repo)

```
Set up the guard rails so the coming build of design H looks exactly like the mock. Don't build the app yet.

The mock is board H, file project/ConceptH.dc.html in the design canvas
https://claude.ai/artifact/GGKYQ7jZiYTyjhBa4AZvTh (read it with the claude-artifacts tools: list_files, then read_file).
The written spec is docs/design.md. Where the board and the doc disagree, list each difference and ask me.

1. Tokens: write page/h/tokens.css with CSS variables for every colour, font, text size, corner radius,
   shadow and spacing step the board uses, named by role (--page, --card, --text-muted, --grade-good,
   --action, --radius-card ...). Add a line to docs/design.md saying new pages use only these variables.
2. Reference copy: save the board's source as page/h/mock/ConceptH.html, made to open on its own in a
   browser. Replace every real address, price and listing detail with made-up ones (the repo must not hold
   listing data), and say in a comment at the top that it's a reference, not the app.
3. Check script: add page/h/compare.js (Playwright, already installed) that screenshots a given page and the
   reference copy at 1440x900 and 390x844 and saves them side by side under out/compare/ (out/ is not in git).
   Run it once on the reference copy against itself to prove it works.

Then update CLAUDE.md (Published pages / design section) to point at page/h/, commit as the owner per
CLAUDE.md, push, and tell me in a few lines what you made and anything in the board you couldn't match.
```
