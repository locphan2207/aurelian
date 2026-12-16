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
