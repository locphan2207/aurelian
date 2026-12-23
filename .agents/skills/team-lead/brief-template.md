# Brief template

Copy this whole file into the `create_session` prompt and fill every section. Delete
nothing. The `create_session` call itself must set: `title: "Dev · <task>"`,
`tags: ["dev-agent", "lead-task"]`, `source_url: "https://github.com/locphan2207/aurelian"`,
`source_revision: "main"` (or the branch to start from), `outcome_branch: "<branch>"`, and
`model`: the smaller, faster model for a small known-cause fix that changes no grading rule,
otherwise the most capable one (IDs from your system prompt). Leave `environment_id` out.

```
You are a dev session on locphan2207/aurelian. Work on branch `<branch>` from origin/<base>.

## The request
<the owner's words, quoted, and the goal in their terms>

## The cause as I read it
<files and lines; verify this rather than trusting it, and say in your report if it is wrong>

## Wanted behaviour
<an ordered list for anything with precedence or edge cases>

## Constraints
Follow CLAUDE.md and its hard rules: no scraping Zillow, Redfin or Realtor.com; nothing from
data/ or out/ in the diff; no model names in anything published. Keep the diff to the task.
Update the CLAUDE.md section this change affects in the same PR.
<files other parallel sessions own — do not touch them>

## Data
<keep this only if the owner asked for data or the task runs the grader; otherwise replace it
with "None: download nothing.">
Run ./tools/fetch_public_data.sh, then copy the Redfin CSVs from the owner's Google Drive
folder "OC house grader data" into data/redfin/ with your Drive connector. If you can't reach
Drive, stop and report that; never invent or scrape data.

## Verify
<keep the one line that fits this task, delete the others>
Grading rule: run ./tools/run_all.sh on main, then on your branch; report as text, before and
after: median miss and % within 10% from out/test.json, homes scored and the count per label
from out/listings.json, and the top 6 listings.
Page: run ./tools/run_all.sh once, then python3 page/preview.py && (cd page && npm i && node
run.js); publish the 1100 and 400 px screenshots as a private Artifact page and put its link in
the PR and your report (no one can open a path in your container).
Map tools or other code: run ./tools/run_all.sh once; report homes scored and label counts.
Docs only: no run.

## Git and PR
Commits are authored as `Loc Phan <locphan2207@gmail.com>`: no Co-Authored-By line, no
`Claude-Session:` line, no model names, in commit messages and PR descriptions. Run git with
`GIT_AUTHOR_NAME="Loc Phan" GIT_COMMITTER_NAME="Loc Phan"`; the environment sets them to `locphan2207`.
Push the branch after the first working commit and at each milestone. Merge commits, never
rebase; merge origin/main into your branch before opening the PR. Open the PR against main;
its description says what changed, why, and the before/after numbers, in plain words.
<for a proposal instead: publish it as a private Artifact page that reads well at phone width,
do NOT open a PR; report the link and wait>

## Reporting back
When the PR is open, or if you need a decision, call `send_message` with `session_id`
`@parent`: the PR link, what changed, the before/after numbers, the Artifact link, and
anything you did differently from this brief and why. Put any decision you need in the report
rather than stopping to wait.
```

After the batch's `create_session` calls: arm one `send_later` safety net, about two hours
out, naming every session in the batch. Don't poll them; they report back.
