# Testing

```bash
pnpm test          # 322 tests, ~1.6s
pnpm typecheck     # tsc -b across every package
pnpm lint          # eslint
pnpm check         # all three
```

Vitest resolves workspace packages to **source**, so no build step is needed and
tests can never run against a stale `dist`.

## Rules

**No unit test makes a network request.** Adapters are tested against sanitised
fixtures captured from the real APIs and stored in `tests/fixtures/sources/`. The
`HttpClient` takes an injectable `fetchImpl`, and the `Scanner` takes both
`fetchImpl` and a `clock`.

**Time is injected, never slept through.** Retry-backoff and rate-limit tests
supply a fake clock whose `sleep` advances a counter instead of waiting. Those
tests once took 20 seconds; they now take 43 milliseconds and assert the actual
delay values rather than merely that something happened.

**Tests assert behaviour, not implementation.** They are named for the property
they protect, and non-obvious cases carry a comment explaining _why_ the case
matters — usually because it was a real bug.

## Coverage

| Suite                           | Tests | Focus                                                              |
| ------------------------------- | ----: | ------------------------------------------------------------------ |
| `matching/parsers/salary`       |    24 | Ranges, K/M suffixes, hourly, currencies, funding-figure rejection |
| `matching/parsers/location`     |    32 | City/state, metros, suburbs, foreign countries, placeholders       |
| `matching/parsers/requirements` |    38 | Remote, degree, clearance, years, seniority, sections              |
| `matching/parsers/skills`       |    25 | Extraction, aliases, role families                                 |
| `matching/score`                |    39 | Dimensions, penalties, explanations, determinism                   |
| `shared/dedupe`                 |    20 | Keys, hashes, cross-provider duplicates, URL normalisation         |
| `database`                      |    54 | Migrations, upsert/dedupe, queries, applications, persistence      |
| `job-sources/adapters`          |    32 | Ashby, Lever, Greenhouse, Workable, custom JSON                    |
| `job-sources/http`              |    16 | Retry, backoff, `Retry-After`, ETag, throttling, cancellation      |
| `resume`                        |    30 | PDF extraction, profile parsing, degree honesty                    |
| `tests/scan-pipeline`           |    17 | End-to-end scan, failure isolation, idempotency                    |

3 resume tests are opt-in. Point them at a real PDF to run them:

```bash
JOBOS_TEST_RESUME=/path/to/your-resume.pdf pnpm test
```

No resume path or contact detail is committed. They skip when the variable is
unset or the file cannot be read, and they assert that extraction _worked_
rather than what any particular resume says.

A **redacted** capture of a real two-column extraction is committed instead, so
the two hardest real-world cases stay covered everywhere: two-column flattening
that puts a section heading before the name, and an "exposure to" list that wraps
across an unrelated interleaved line.

## Cases that exist because something broke

Most of the sharper tests are regressions from real failures found during
development or in a live scan:

| Test                                                                      | The bug                                                                         |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| "ignores funding and valuation figures"                                   | *"our last valuation was $11B"* parsed as an $11/hr wage                        |
| "does not treat a non-USD amount as dollars"                              | A DKK 750,000–1,250,000 range scored as $1.25M                                  |
| "penalises a non-US job hard enough to drop it out of the queue"          | Roles in Italy, LATAM, and Saudi Arabia held the entire top of the queue        |
| "recognises the countries a live scan actually surfaced"                  | Italy was missing from the foreign-country list, so those jobs read as domestic |
| "treats placeholder values as no location at all"                         | Greenhouse's `N/A` became a location called "N"                                 |
| "splits the country-prefixed comma lists Greenhouse publishes"            | `US-Remote, US-Chicago, …` collapsed into one location                          |
| "decodes the double-encoded HTML Greenhouse serves"                       | A single decode pass left literal `<h2>` in the text                            |
| "keeps an exposure list as exposure even when it wraps across lines"      | AWS was recorded as demonstrated experience                                     |
| "does not close a failing source's jobs"                                  | A 500 would have closed every job that company had supplied                     |
| "does not call a job remote because benefits boilerplate mentions remote" | A remote-work stipend made onsite roles look remote                             |
| "budgets per host, so a different host is never made to wait"             | The throttle recursed unboundedly under a non-advancing clock                   |
| "counts an interview even after a later rejection"                        | Reading final status would erase the interview signal                           |

## Live verification

`pnpm test` never touches the network. To verify against real employer boards:

```bash
node scripts/verify-live.mjs 9
```

This creates a temporary database, loads a spread of companies across three
providers, runs a real scan, and prints the scored queue with explanations. It
exercises fetch → normalise → deduplicate → persist → score → reopen.

Latest run: **4,263 postings fetched from 9/9 sources in 34s, 3,419 stored,
844 deduplicated, 3,419 scored** — and persistence confirmed by closing and
reopening the database.

Both salary bugs and the non-US ranking problem above were found by reading that
output, not by writing tests in the abstract.

## What is not covered

- No renderer component tests. The UI is verified by running the app; adding
  jsdom coverage of screens is the obvious next step.
- No packaged-app test. `electron-builder` packaging is not yet configured.
- The SmartRecruiters and Recruitee adapters have no fixture tests, only the
  live probe, because no sampled board returned data to capture.
