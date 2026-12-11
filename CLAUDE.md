# CLAUDE.md

Rules for working on Quote Auditor (named crew-check until Nov 13, 2026, then Quote Builder until Nov 23; older notes below still
say crew-check). Read this before changing anything.

## The owner's rules

These are Hussein's rules. They are not negotiable and not mine to reinterpret.

### Success criteria

A round is finished only when all four of these hold:

- Eval score is at least 90 percent.
- Zero citations that are not in the indexed corpus.
- False positive rate on clean quotes is at most 10 percent.
- Holdout score is within 10 points of the main score.

### How to improve

- One change per round. A round changes exactly one of: the prompt, the chunking, top-k, or the corpus. Never two at once.
- Maximum 5 rounds per session.
- Keep the best-scoring version. Revert regressions.

### What is off limits

- Never edit expected answers in `evals/`.
- Never read `evals/holdout.jsonl` while improving. It is read by the runner, not by you.
- Never touch ClickUp beyond reading, with one exception the owner approved on Nov 13, 2026: the tool may write the "OSHA Check" text field on a work order, and nothing else, only while CLICKUP_WRITE=on and only on the lists in CLICKUP_WRITE_LISTS.
- Keys live in environment variables only. Never in a file, never in a commit.

### How to report

- Say "done" only if every criterion passed. Otherwise list what failed.
- No em dashes in any output text.

## Operating notes (Claude's, not the owner's)

Everything below this line is my implementation record, not Hussein's instruction.
It exists so a future round does not have to rediscover it. Correct it if it is wrong.

### Running the eval

```
node evals/run_eval.js                                  # 25 cases, default BASE
node evals/run_eval.js https://crew-check-five.vercel.app
node evals/run_eval.js https://crew-check-five.vercel.app --holdout
node evals/run_eval.js http://localhost:3000 --agentic  # agentic retrieval experiment, see below
```

No npm script, by design: `package.json` is not modified by this work.
No dependencies: Node builtins only (`fetch`, `fs`, `path`). The file is ES module
syntax in a `.js` file, so it needs a Node that detects that on its own. It has been
run on Node 22.22. A Node 20 release without that detection stops with "Cannot use
import statement outside a module".

If the site is locked, set `CREW_CHECK_PASSCODE` and the runner sends
`Authorization: Basic base64("check:<passcode>")`. Without it a locked site
returns 401 for every case and every case is marked ERROR.

Node's built in `fetch` ignores `HTTPS_PROXY`. Behind a proxy, run with
`NODE_USE_ENV_PROXY=1` (node 22.21 or newer).

Node prints a `MODULE_TYPELESS_PACKAGE_JSON` warning on stderr because the file
is ESM `.js` and `package.json` has no `"type": "module"`. It is harmless. Do
not silence it by editing `package.json`, and do not rename the file: the
documented command is `node evals/run_eval.js`.

Result files land at `evals/result-<model>-<cases|holdout>.json` and are
gitignored. The holdout criterion is only evaluated when the sibling result
file for the same model is already on disk, so run the main set first.

### Cost, latency and the KPI table

Each result row records `latency_ms` (as the runner sees it, network to the
deployment included) and `usage` with all four token fields. `input_tokens` is
only the uncached part of the prompt, so a cost without the two cache fields is
wrong whenever the skill prefix is cached.

```
node evals/compare.js                 # every evals/result-*.json
node evals/compare.js a.json b.json   # only these
```

It prints one row per result file: the criteria, cost per check, cost per
passing case, p50 and p95 latency, and model calls per check, plus the holdout
gap for each model. Prices live in `evals/prices.json` with the page and the date
they were read. Re-read the page before quoting a cost.

`compare.js` prints holdout result files as totals only. Do not open
`evals/result-*-holdout.json` while improving: it carries the holdout's expected
answers, so reading it is reading the holdout.

### Comparing models

The runner cannot choose the model: the deployment does, from `CLAUDE_MODEL`. To
compare models without touching production, run the app locally once per model
and point the runner at it:

```
CLAUDE_MODEL=claude-sonnet-5-5 npm run dev            # ANTHROPIC_API_KEY set in the environment
node evals/run_eval.js http://localhost:3000
```

Without `DATABASE_URL` the local app is keyword-only and logs nothing, which is
the path the runner tests anyway. Runs against the live site are written to the
`checks` log like any other check, so a cost baseline pulled from that table
includes them.

### The agentic retrieval experiment

`--agentic` asks the server for mode `agentic` (`lib/agentic.js`, Option C in the
comparison report). The fixed search still runs first; on top of it the model may
call one read-only tool, `search_cards`, up to 4 times, over the same reviewed
library. The server needs `AGENTIC_RETRIEVAL=on`, and a case it answers with the
fixed pipeline is marked ERROR, so a fixed score cannot pass as an agentic one.
A case that fell back after an agentic failure is scored on the fallback answer
and listed with its reason.

```
AGENTIC_RETRIEVAL=on CLAUDE_MODEL=claude-haiku-5-5 npm run dev
node evals/run_eval.js http://localhost:3000             # fixed, same server
node evals/run_eval.js http://localhost:3000 --agentic
node evals/compare.js
```

Results go to `result-<model>-<set>-agentic.json`, so they never overwrite the
fixed pipeline's, and the holdout criterion pairs agentic with agentic.

This is an architecture comparison, not a round: a round changes one of the
prompt, the chunking, top-k or the corpus inside the fixed pipeline. Compare the
two on the same model and the same day. The model chooses its own searches, so
run each agentic set more than once before trusting a difference.

### Running the eval in a browser: /eval

`/eval` on the deployed site runs the same comparison from a browser tab, with
nothing installed and no API key on the machine that runs it: it calls the site's
own `/api/check`, so the deployment's key pays. Every check spends real credit,
and the page asks for confirmation with the number of checks first.

- Scoring: `evals/scoring.js`, the same module `run_eval.js` uses. KPIs:
  `evals/kpi.js`, the same module `compare.js` uses. The case files and the two
  data files the scorer parses are fetched from GitHub at the commit the build
  came from, which needs the repository to be public.
- It can send the meaning vector (`lib/embed.js`, shared with the check page), so
  retrieval takes the path users get. Each run's `retrieval` says which path it
  took; compare like with like.
- Agentic runs need `AGENTIC_RETRIEVAL=on` on the deployment, then a redeploy.
  Without it every agentic case is marked ERROR.
- Holdout runs are shown and copied as totals only, and the JSON download holds
  the main set only. Do not ask for, or paste, holdout rows from it.
- The decision rule for agentic search is fixed in the page and on the proof
  slide of the status deck: every agentic main-set run passes more cases than the
  fixed run, the holdout does not get worse, agentic cites nothing outside the
  library, and no run has an errored case.

Results from /eval are not written to disk. "Copy results as text" gives the
same tables `compare.js` prints, plus the verdict.

### What "indexed corpus" means here

The literal criterion "zero citations that are not in the indexed corpus" is
unsatisfiable as written, because the skill hardcodes all five federal Layer 1
citations and the Layer 2 guidance citations directly in the prompt. The model
can cite correctly with retrieval returning nothing at all. Scoring that as a
hallucination would score correct behaviour as failure.

So the corpus is defined as the union of:

- every citation shaped string in `data/cards.js`, whether in a `citation`
  field or inside a card's `text`, and
- every citation shaped string in `data/SKILL-v6.7.md`.

Both files are parsed at runtime by `evals/run_eval.js` using the same
extractor that reads the model's answer. Nothing is hardcoded, so the corpus
cannot rot when a card is added or a skill version lands.

Citations the model outputs are sorted into three buckets:

| Bucket | Meaning | Counts as |
|---|---|---|
| IN | exact match, or a broader cite of something in the corpus (model says `1910.252(a)`, corpus has `1910.252(a)(2)(iii)`) | fine |
| DEEPER | the base rule number is in the corpus but the subsection path is not (model says `1910.146(d)(6)`, corpus has `1910.146`) | warning, reported, not a hard failure |
| OUT | no corpus entry shares the base rule number | hard failure, gates the exit code |

DEEPER is split out rather than folded into OUT because a deeper subsection is
usually a real rule, just one the corpus does not carry. It is still worth
seeing: it is the shape an invented detail takes.

Known soft spot: the card `Cal. Code Regs. tit. 8, §2940(c) and (d)` parses as
`2940(c)` only, so a correct cite of `§2940(d)` lands in DEEPER. Harmless given
DEEPER is a warning, but do not be surprised by it.

### Permit check (skill v6.9)

v6.9 added a `<permit_check>` section and an optional `Permit:` line to the skill. It is
context only: it never changes the headline, any layer or the summary line, so the
pass and flag mapping above is unaffected, and it cites nothing, so the corpus test
is unaffected. It is a product change, not a round. It has not been run against a
model yet: run the eval once on the new skill before trusting the wording.

### Deny list

Three strings are present in the prompt and must never appear in the answer.
They would pass the corpus test, so they are denied explicitly:

- `1910.269(l)(1)(i)` - superseded by `(l)(2)(i)`. The skill says never cite it.
- `1910.333` - named in the skill frontmatter only as "not included until audited".
- `NFPA 70E` - same, excluded pending audit.

Deny matching is on the rule number and anything below it, so `1910.333(b)(2)`
is also denied.

`1910.23(c)(7)` is legitimate: it is a real card (`fed-ladder-traffic`) and a
real Layer 2 row. Do not deny `1910.23(c)` as a whole.

### Pass and flag mapping

The app never emits "pass" or "flag". It emits one of 6 headlines plus an
`OSHA: ... | Safety: ... | Two-person step: ...` line. The mapping below is my
interpretation of the owner's principle, not his specification. It is a
reviewable artifact: if it is wrong, change it here and in the runner.

Predicted `flag` when any of these is true:

1. Headline is "OSHA requires", "OSHA may require", or "makes sense here for safety".
2. The OSHA field is `Yes` or `Need`.
3. The Safety field is `Yes`.
4. Headline is "doesn't show a reason" AND the quote bills Tech 2 hours.

Predicted `pass` otherwise.

Two judgement calls inside that:

- Safety `Need` alone does not flag. "Need the door weight" is a question, not
  a raised requirement. Worked example B in the skill is a justified two person
  job that carries Safety `Need`, and calling it a flag would be wrong.
- OSHA `Need` does flag, because the skill maps OSHA `Need` to the "OSHA may
  require a second tech here" headline, which is explicitly raising a possible
  OSHA requirement.

Every case prints its raw headline type, OSHA field, Safety field, two person
field and Tech 2 hours next to the mapped verdict, so a disagreement with this
mapping is debuggable without a rerun.

### What makes a case fail

A case passes only with zero failure reasons. The reasons are:

- predicted verdict does not match `expected_verdict`
- an OUT of corpus citation appeared
- a deny list citation appeared
- an em dash appeared
- a dollar amount appeared
- the State line is wrong or missing (skipped for the "one person on site" headline)

`expected_issue_type` and `expected_citation` are reported but do not gate the
score. Issue type cannot be scored fairly: the product has no concept of a
logic error, so scoring it would fail the logic cases twice. Expected citations
are all UNVERIFIED (see below), and gating on an unverified expectation would
be unsound.

The State line check is an addition of mine, adapted from `stateOk` in
`tests/run.mjs`. Plan states and their `standards` value are parsed from
`PLAN_STATES` in `data/cards.js`, not hardcoded, and the check expects the form
the route writes:

| State | Expected State line contains |
|---|---|
| not given | `not given` |
| not a plan state | `follows federal` |
| plan state, `standards: "federal"` | `runs its own OSHA plan but enforces the federal standards` |
| plan state, `own` or `mixed` | `has its own OSHA rules` |

The app overwrites the State line in code after generation, so this check is a
regression guard and should always pass.

It did not, from the Oct 19 State line split until the harness fix: the check
still looked for `own OSHA plan`, so every CA, WA and OR case failed whatever
the model wrote (`state-01` to `state-03` here, cases 3, 5 and 13 in
`tests/run.mjs`). A result file from before the fix is not comparable with one
after it.

### The keyword-only caveat

This matters more than the score does.

The 384 dimension all-MiniLM-L6-v2 embedding is computed in the browser. A node
client posting to `/api/check` cannot supply a vector without the model, so
`body.vector` is absent, `isVector` is false, and the route silently falls back
to keyword-only retrieval. Semantic card retrieval and the `past_quotes`
similar jobs block are both skipped.

So the eval exercises a different retrieval path from the one real users get.
The existing `tests/run.mjs` has the same flaw. The runner prints a banner
saying so at the top and the bottom of every run, and records
`"retrieval": "keyword-only"` in the result file. Do not quote the score
without the caveat.

The browser runner at `/eval` (above) does not have this flaw: it builds the same
vector the check page builds and sends it, and records `"keywords + meaning"`
when the deployment used it. That is the score to quote for what users get.

### Citation verification status

Every `expected_citation` in `evals/cases.jsonl` and `evals/holdout.jsonl`
carries a trailing `[UNVERIFIED]` marker. Nothing was checked against osha.gov,
eCFR or dir.ca.gov, because this session had no network route to any of them.
The runner strips the marker before comparing. Before the cases are trusted as
ground truth, someone has to check each citation and drop the marker only for
the ones they confirmed, recording the URL in `notes`.

### Vol 2, Phase 1: client profile (`scripts/client-profile.mjs`)

Reads two ClickUp CSV exports (all quotes, and the Tech 2 export) and prints, per FM and
job type, how often a second tech was quoted and accepted. Counts only: no prices, no
names. The exports are real customer data and stay out of git, like `tests/inputs.md`.
The exports have no FM column, so the FM comes from the work order number format; each
rule in `FM_RULES` was checked against ClickUp on a sample, and a format shared by
several FMs is left out rather than guessed. Job type comes from the Tech 2 export where
it exists and from keywords otherwise; the script prints how often the two agree.
It is not part of the check route and not a round.

### Vol 2 in the check page (entity history and ClickUp import)

The check page has an Entity dropdown (BKR, SFM, Alpha Fixers, Texas Pipe Master,
RepairFected, EDS: the "21. Comp" field in ClickUp) and a history panel under the answer.
The panel is worked out in code from `ENTITY_HISTORY` (`lib/history.js`), never by the
model, and never changes the answer, so the eval is unaffected. The numbers are company
data and the repository is public, so they live in Vercel, not in git.

Since the Nov 4 export (24,778 quotes with the "21. Comp (drop down)" column) every
entity has history. Save the ClickUp sheet as CSV before running the script. Without the
column only BKR can be told apart, by work order format, which the full export showed is
98% right (13,002 of 13,293), not the 100% the first sample suggested. EDS has only 10
quotes, so its job types fall under the 20-quote floor and show "not enough to show".

`/api/clickup` imports one task by link or WO number with `CLICKUP_API_TOKEN`. It sends
GET requests only and never reads the task description (work orders have carried payment
details there). The owner's rule says ClickUp is read-only: this keeps to it, but confirm
with the owner before turning the token on, since it is the first code that reads ClickUp.

### Per-client history (the FM)

With the "22. FM" column the script also writes `clients` (each FM across all entities) and
`pairs` ("BKR|EMCOR"), keeping only groups and job types with at least 20 quotes. Rows are
packed as `[n, t2, t3, reason, t2h]`; `lib/history.js` reads both shapes. The Nov 4 export
gives 57 clients and 62 pairs in about 22 KB, inside Vercel's 64 KB for all environment
variables together. The check page shows the most specific number first (entity with client,
then client, then all quotes); Import fills the Client box from the FM field.

### Vol 2 daily automatic check (`/queue`)

Once a day Vercel Cron (`vercel.json`) calls `/api/clickup/sync`. It lists the tasks in
the waiting statuses (`CLICKUP_SYNC_STATUSES`, default "quote ready" and "!! waiting for
approval"), GET only, and runs each new or changed quote through the same `POST` as
`/api/check`, at most 20 per run, newest first. Answers go to the `auto_checks` table
(created on the first run) and show on `/queue`. A quote is checked again only when its
text or state changes; a failed check is retried on the next run. The loop is
`lib/sync.js`, tested with fakes in `tests/vol2.test.mjs`.

These checks are keyword-only: there is no browser to build the meaning vector, the same
caveat as the Node eval runner. They also land in the `checks` log.

Access: the passcode lock lets `/api/clickup/sync` through only with
`Authorization: Bearer <CRON_SECRET>`, which Vercel Cron sends. "Run now" on `/queue`
uses `?manual=1`, accepted only while `SITE_PASSCODE` is on.

### Vol 2 ClickUp webhook (`/api/clickup/webhook`)

A ClickUp Automation ("When status changes to quote ready / !! waiting for approval", action
"Call webhook") POSTs the task to `/api/clickup/webhook?secret=<WEBHOOK_SECRET>`. The passcode lock
passes that path on to the route, which checks the secret itself (same digest comparison) and
refuses a wrong one with 401. The route answers 202 at once and, after the
answer (`after()` from next/server), reads the task (GET) and runs it through `syncQuotes` with a one-task list, so it shares the daily run's dedupe and
storage. The only write is the OSHA Check field (below). The daily run stays as the safety net. Helpers:
`lib/webhook.js`, tested in `tests/vol2.test.mjs`.

Every call with the right secret is written to `webhook_log` (the newest 200 are kept) and the
last 10 show in a folded "Webhook" card on `/queue`: when it came, the task, and what became of it
("Checked", "Already checked, same quote", "No Client Quote on the task",
"No task in the call" with the body's field names, never its values, or "Failed" with the reason).
A POST with a wrong or missing secret is logged as "Refused" (no body kept, at most one a minute,
since anyone can send one), so an automation whose address lost its secret is visible; an address
on another host never reaches the log at all. This is why the passcode lock does not check the
webhook secret: it would answer 401 before the route could log anything.
Before the log, a failure inside `after()` reached only the Vercel console. The body is read as
JSON, or as a form body whose fields may hold JSON, and the task id is looked for under `task_id`,
`payload` (object or JSON string), `payload.task`, `task`, `data` and `id`.

There is no status gate in the route (since Nov 13): whatever ClickUp sends is checked, once per
quote version. A quote can be approved within minutes (an NTE increase sent straight to the
client), and until then a fast approval meant the version ClickUp sent was skipped as "not waiting"
and never checked. Which tasks are sent is the automations' job: one on "status changes to quote
ready" and one on "Client Quote changes", the second because an edit inside a waiting status is not
a status change and would otherwise wait for the daily run. When the status has already moved on,
the log says so in its detail.

The task is read with `CLICKUP_API_TOKEN`, so the webhook can only check tasks that token's user
can see. A task in someone's private or personal list fails with "ClickUp would not show this task
to the tool". The Nov 5 test task (Personal List, hidden folder) is the likely case: the manual run
at 15:20 UTC also passed it over. Test in a list the token can see.

### Vol 2 ClickUp field: OSHA Check (`lib/fieldline.js`, `lib/fieldwrite.js`)

The "OSHA Check" field (first called "Crew check") agreed with the dispatch side is one strict line: a fixed keyword, then a
fixed action (`NO REASON: remove Tech 2 or add a two-person step`, `OSHA: Tech 2 required by
OSHA`, `OK SAFETY: Tech 2 OK for safety`, `OK TWO-PERSON: Tech 2 OK, a step needs two people`,
plus a proposed `ONE TECH: no Tech 2 on this quote`). Only `ASK FIRST` carries words from the
answer: the one fact to confirm. At most 70 characters, no dollar amounts, no client names.
Hector asked for the text to be strict and straightforward, with no coloured dots (Nov 12), so
the same verdict always reads the same in plain text; the reasons stay in the tool.
`crewCheckLine(answer, quote)` builds it from a stored answer, and `/queue` shows it in each work
order's drawer, with whether it was written and, if not, why.

Since Nov 13 it is written to the "OSHA Check" text field in ClickUp (`lib/fieldwrite.js`), the one
write in the project, approved by the owner that day (ClickUp edit access came from Faysal). It
writes only when all of these hold, each tested in `tests/vol2.test.mjs` and checked by breaking it:

- `CLICKUP_WRITE=on` in Vercel (off by default: no extra read, no write);
- the work order's list id is in `CLICKUP_WRITE_LISTS` (comma separated, or `all`). Switched on
  Nov 13 for HECTOR only (`901327439308`);
- the list has the field (`CLICKUP_FIELD_NAME`, default "OSHA Check", or `CLICKUP_FIELD_ID`);
- a fresh read of the task shows the same quote and state that were checked; an edit during the
  check means nothing is written and the newer check writes;
- the field does not already say the same thing.

It runs after every good check (webhook and daily run), and once for quotes checked before writing
was switched on, from the stored answer with no new check. A refused write is stored in
`field_note`, shown in the drawer, and retried on the next run.

A phased quote gets one verdict per phase, read from each `OSHA: ... | Safety: ... | Two-person
step: ...` line rather than from headlines, because the skill sometimes writes a later phase's
verdict inside the explanation with no headline. The phase that most needs a person wins. On the
Nov 12 queue (192 answers) this made 7 phased quotes red whose headline pill on `/queue` still says
"Justified": the pill reads only the first headline. That pill is a known gap, not yet changed.

### Nov 13: checks shown in the tool only, Fixes, the reason finder

None of these writes to ClickUp: the owner's rule allows one field,
OSHA Check, and nothing here changes that.

- `lib/quotefacts.js`: the quote's total (last "Grand Total", else "Total Incurred" plus "Total
  Additional", else a plain "Total"; read on 98.9% of 23,869 past quotes) against "16. Client NTE",
  kept as a state and a percent, never an amount. Overtime on a labor line and whether a reason is
  written: the same words as the baseline study (21.2% overtime, 6.5% with a reason on the export).
  The overtime rule is not agreed with the manager, so it is labelled "for review". The "Quote
  Check" checkbox (`CLICKUP_QC_FIELD` to rename).
- `lib/track.js`, passed to `syncQuotes` as `track` so the loop's own queries stay as they were:
  every checked version goes to `check_versions`; every task read gets its current status, tick,
  NTE result, quote hash and Tech 2 hours on `auto_checks`, in one batched update after the checks.
  The daily run also reads up to 25 older quotes again (GET only, no model call) because they leave
  the waiting statuses. Tested against a real Postgres 16 as well as the fakes.
- `lib/impact.js` and `/fixes`: a quote flagged NO REASON is "fixed" when a later version has an
  accepted reason, or fewer Tech 2 hours (also when only seen in ClickUp, marked as not checked
  again). It counts what changed after the flag, not why. Counts start on the day versions were
  first kept.
- "Quote Check" is not the TL's pre-send check: in a sample of 300 ClickUp work orders all 113 ticks were at done
  or invoiced, none at quote ready. The Fixes page says so. Confirm with the owner what it means.
- `lib/reason.js`, `/api/reason`: paste the tech's call or texts; the model points at the words,
  and code refuses any words not found in the paste (spacing and case aside). One small call on the
  deployment's `CLAUDE_MODEL`, nothing stored.
- `/clients/print`: one client's report, printed or saved as PDF from the browser. Marked as a
  draft for internal review: what a client sees is the manager's decision.
- Tests: `tests/features.test.mjs` (in CI). Each guard was broken on purpose and a test failed.
- `/guide` (`lib/guide.js`): the TL's decision and the words to tell the dispatcher for each field
  keyword, also shown in the queue panel. A test fails if a keyword in `LINES` has no entry, so a
  new verdict cannot reach ClickUp without its instruction. The live test on Nov 13 (mirror job,
  "about 120 lb, one tech holds it level") went NO REASON to OK SAFETY in about 14 seconds from the
  status change.

### Nov 23: more checks in code (`lib/audit.js`)

Shown in the tool only, no model call. Completeness looks for the parts by their labels, since the
stored quote has its amounts removed. The facts to confirm are the summary line's "Need ..." values
plus "Worth checking". A possible duplicate needs a site (the "Store" field plus "17. Address", kept on every read)
and the same client and job type within 30 days. "Store" alone is usually the brand (26 of 200
queue rows said "Dollar Tree"), so a value with no digit (no address or store number) is never
matched: on Nov 24 the brand-only key called 63 of 200 quotes duplicates, all different sites. Days waiting counts from `status_since`, which
`saveFacts` restarts whenever the status changes: a lower bound, starting Nov 23. `CLIENT_RULES`
(JSON in Vercel) turns the overtime note from "for review" into the client's own rule; a client
whose rule allows overtime is not counted for it. Tested in `tests/features.test.mjs` and the
`saveFacts` change against a real Postgres 16.

### Nov 25: the thinking setting (`CLAUDE_THINKING`)

Measured on the live site (Haiku 5.5 through OpenRouter, 4 eval cases): a check reads about 7,500
tokens, of which 6,918 are the skill prompt served from cache, and writes 1,300 to 2,000. The visible
answer is under 9 lines, so most of what is written is hidden thinking, and writing is billed at 5
times reading: about 89% of a check's cost. Shortening the prompt would save about 2%. `CLAUDE_THINKING`
(`off`, `low`, unset = model default) is the lever: Anthropic's API gets `thinking: disabled` on Haiku
5.5, `between_tools` on Sonnet 5.5 (which rejects `disabled`), lowest effort on Opus 5.5 (which cannot
turn thinking off); OpenRouter gets `reasoning: {enabled: false}` or `{effort: "low"}`. The OpenRouter
field names were written without its docs (openrouter.ai unreachable from the session); the live run
confirms them only if `output_tokens` drops. It is a model setting, not one of the four round levers,
so compare it like a model: same day, main set and holdout, one setting at a time, result files copied
aside between runs because the file name carries the model only.

Nov 25, live: `off` on Sonnet 5.5 through OpenRouter was refused for every check ("Reasoning is
mandatory for this endpoint and cannot be disabled"), so the site checked nothing until the variable
was deleted. `low` showed the same error, but it is not known whether that deploy carried `low` or
still `off`. Since then a refused thinking setting is sent again once without it (both paths), and
`usage.thinking_dropped` says so: a setting can lower cost, never stop checks. Same day, Sonnet 5.5
with its default thinking: 88% main, 83.3% holdout (the same as Haiku; the 3 main failures are the
by-design logic cases), about 830 output tokens and $0.011 per check, against Haiku's about 1,800 and
$0.001 to $0.002.

### Nov 25: the full run (done incurred and quote ready, about 3,000)

Approved by Hector: check and write the OSHA Check field on every "done incurred" and quote ready
work order (the older ones are for history), on Haiku. `CLICKUP_SYNC_STATUSES` names the statuses;
it replaces the default, so the waiting statuses must stay in it. A run read only 5 pages (500 tasks)
and looked each task up one by one, so older work orders were never reached: now `MAX_PAGES` is 40,
lookups go 20 at a time, and fields filled from a stored answer are capped at `MAX_FILLS_PER_RUN`
(40) per run because each is a ClickUp read and write. `?count=1` on the sync route (add
`&statuses=a,b` to try other spellings) reads ClickUp and reports what a run would do, with no
check and no write: use it before a large run and to confirm a status name. A manual run also takes
`&statuses=`, so the full run needs no change to the daily run's `CLICKUP_SYNC_STATUSES`. Doubled the
same day to 80 checks a run, 16 at a time: 3,000 quotes take about 38 runs; a refused ClickUp call
(rate limit) is kept as a note and retried.

### Nov 25: undo for the OSHA Check field (`lib/undo.js`, `/api/clickup/undo`)

Asked for before writing was opened to all lists. Every write now keeps the exact text written
(`field_line`) and what the field said before the tool's first write (`field_prev`; one of the
tool's own lines from before Nov 25 counts as empty). `/api/clickup/undo?manual=1` is a dry run
(counts only); `&confirm=1` puts back up to 40 per call: the earlier text is written back, or the
value removed (ClickUp's DELETE on that one field) when it was empty, and only where the field still
says exactly what the tool wrote. A field a person changed is left alone and marked so. An undone
field is not filled again from the stored answer, but a new version of the quote is checked and
written as usual, so undo first and then narrow `CLICKUP_WRITE_LISTS`. Undo is a write to the same
one field, so it follows the same rules (CLICKUP_WRITE=on, list in CLICKUP_WRITE_LISTS). It cannot
unsend ClickUp notifications or undo what another ClickUp automation did on the change. Tested with
fakes and against a real Postgres 16; each guard was broken on purpose and a test failed.

### Dec 11: trade check pilot, Plumbing (`lib/tradecheck.js`)

The quote study's Plumbing "Check 2" rules (scope gaps, and padded or duplicate lines), shown in the
`/queue` panel next to the OSHA check. Asked for as a pilot for one trade, in the tool only, read
only. It writes nothing to ClickUp and adds no field: it reads the quote and the existing "Trade"
dropdown, nothing else.

- 12 rules, C2-PLB-01 to 15, ported from the study's Python (`checks/c2_plumbing.py`, not in this
  repo) with each rule's id, severity, message and "Proposed rule" statement as written. They are
  proposed, not agreed: the panel says so. No message carries an amount.
- `TRADE_CHECK=on` turns it on (off by default), and it runs only when "Trade" says Plumbing. A
  work order with no Trade is not checked: the trade is not guessed. In the study's export 19 of
  the 6,763 Plumbing quotes had no Trade (the study inferred it); the tool skips those.
- It runs where the task is read from ClickUp (`lib/track.js`, next to the NTE facts, so the daily
  run, the webhook and the re-read of older quotes), because most rules need the amounts and the
  stored quote has them removed: on the stored text 6 of the 12 rules found nothing at all and
  PLB-08 found quotes the full text did not. Only the findings are kept, in
  `auto_checks.trade_check` (JSON: rule, severity, message, and the quote line with every amount
  replaced by "$[removed]"). null means not checked, `[]` checked with nothing found. One per work
  order (the version ClickUp has now), not per version. A failing trade check keeps the other facts
  and is reported as the run's problem.
- `/queue` shows it only while `TRADE_CHECK=on`, so turning it off hides what was stored. The row
  pill and the "Trade check" filter appear only then.
- PLB-15 covers one-fixture small-part jobs only, so the job type is worked out from the quote text
  with a port of the study's classifier. The patterns are the Python ones: `py()` gives `\w`, `\s`,
  `\d` and `\b` Python's Unicode meaning (no-break spaces, one-half signs). Keep the file ASCII.
- Parity (Dec 11, local only, nothing from it committed): the Python rules and this port on all
  6,763 Plumbing quotes of the study's export gave the same 402 findings, rule by rule, with the
  same severity, message and line, and the same job type on every quote. Also identical on four
  changed copies of every quote (upper case, lines reversed, no-break spaces, Windows line ends) and
  on the amount-removed text. What would be stored carried no amount and no em dash.
- Tests: `tests/tradecheck.test.mjs` (in CI), made-up quotes only: for every rule a quote that must
  fire and a near miss that must not, from the study's planted tests (all 56 also give the same
  result in the Python), plus the gates, the amount removal and the wiring. Each guard was broken on
  purpose and a test failed.

### Two subsets will fail, by design

These are not defects in the runner and not regressions. They record wanted
scope that the product does not attempt.

- The 5 logic cases (`logic-*`, `hold-logic-01`). The skill has no arithmetic
  or internal consistency layer. Its closest feature is `<steps_needing_two>`,
  which compares Tech 2 hours against steps needing two people. Wrong totals
  and disagreeing counts are not something this product tries to catch.
  `logic-03` (scope versus labor) is the one that may genuinely pass, because
  scope versus labor is exactly what `<steps_needing_two>` covers.
- Electrical lockout (`safety-05`). The skill lists lockout and de-energized
  electrical work as one person by default, and `1910.333` and `NFPA 70E` are
  excluded pending audit. Note that this case bills Tech 2, so the mapping may
  return `flag` and score it as a pass for the wrong reason. The issue type and
  citation columns are what reveal the gap, not the verdict.

Read the baseline number with both subsets in mind.

The 5 logic cases are not the same set as the cases tagged
`expected_issue_type: logic`: `tech2-02`, `tech2-04` and `safety-03` carry that
tag too, so the issue type breakdown's logic row counts 7 in the main set.

What this means for the 90 percent criterion (an estimate until a baseline
exists): 90 percent of 25 cases allows at most 2 failures. If `logic-01`,
`logic-02` and `logic-04` fail as expected, the main score tops out at 88
percent until the product checks quote logic, and a quote logic check is not one
of the four round levers. Raise that with the owner before spending rounds on it.

### Scope limit on this work

The branch that added this file changed only `CLAUDE.md` and `evals/`. The
eval harness fix after it changed `evals/`, `tests/run.mjs` and this file, and
no product code: not `lib/`, not `app/`, not `middleware.js`, not `data/`, and
not `package.json`. If a round needs a product fix, that is a separate change.
The agentic experiment is product code (`lib/agentic.js`, `lib/anthropic.js`,
`app/api/check/route.js`) and came as its own change, off by default. The browser
runner added `app/eval/page.js` and `lib/embed.js` (moved out of `app/page.js`
unchanged) and split the scoring out of the runners into `evals/scoring.js` and
`evals/kpi.js`, with both runners' output checked identical before and after.
