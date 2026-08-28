# Testing

```bash
pnpm test          # 471 tests, ~2s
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
| `database`                      |    58 | Upsert/dedupe/promotion, queries, provenance, applications         |
| `database/migration`            |    10 | v0 → v1 data preservation across the employer/source split         |
| `job-sources/adapters`          |    32 | Ashby, Lever, Greenhouse, Workable, custom JSON                    |
| `job-sources/aggregators`       |    43 | Remote OK, WWR, Remotive, Jobicy, USAJOBS, JSON-LD, discovery      |
| `job-sources/feeds`             |    38 | XML/XXE safety, RSS, Atom, CDATA, schema.org JobPosting            |
| `job-sources/resolver`          |    23 | ATS recognition, canonical resolution, never inventing a URL       |
| `job-sources/http`              |    16 | Retry, backoff, `Retry-After`, ETag, throttling, cancellation      |
| `resume`                        |    30 | PDF extraction, profile parsing, degree honesty                    |
| `desktop/secrets`               |    10 | Keychain round-trip, plain-text fallback, corrupt-file recovery    |
| `tests/scan-pipeline`           |    17 | End-to-end scan, failure isolation, idempotency                    |
| `tests/canonical-promotion`     |    14 | Cross-source promotion by provenance, occurrence retention         |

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

| Test                                                                      | The bug                                                                                                                   |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| "ignores funding and valuation figures"                                   | *"our last valuation was $11B"* parsed as an $11/hr wage                                                                  |
| "does not treat a non-USD amount as dollars"                              | A DKK 750,000–1,250,000 range scored as $1.25M                                                                            |
| "penalises a non-US job hard enough to drop it out of the queue"          | Roles in Italy, LATAM, and Saudi Arabia held the entire top of the queue                                                  |
| "recognises the countries a live scan actually surfaced"                  | Italy was missing from the foreign-country list, so those jobs read as domestic                                           |
| "treats placeholder values as no location at all"                         | Greenhouse's `N/A` became a location called "N"                                                                           |
| "splits the country-prefixed comma lists Greenhouse publishes"            | `US-Remote, US-Chicago, …` collapsed into one location                                                                    |
| "decodes the double-encoded HTML Greenhouse serves"                       | A single decode pass left literal `<h2>` in the text                                                                      |
| "keeps an exposure list as exposure even when it wraps across lines"      | AWS was recorded as demonstrated experience                                                                               |
| "does not close a failing source's jobs"                                  | A 500 would have closed every job that company had supplied                                                               |
| "does not call a job remote because benefits boilerplate mentions remote" | A remote-work stipend made onsite roles look remote                                                                       |
| "budgets per host, so a different host is never made to wait"             | The throttle recursed unboundedly under a non-advancing clock                                                             |
| "counts an interview even after a later rejection"                        | Reading final status would erase the interview signal                                                                     |
| "cannot be tricked by a forged CDATA placeholder"                         | _(hardening)_ the placeholder delimiter had to be unforgeable by a feed                                                   |
| "reads a real We Work Remotely RSS feed"                                  | `<link>` was in the HTML void-element set, blanking every RSS item's URL                                                  |
| jsonLdPageAdapter / WWR fetch tests                                       | `fetchText` always JSON-parsed, so every RSS and JSON-LD source was broken                                                |
| "sends the required authentication headers"                               | A caller's `User-Agent` was appended to the default rather than replacing it, and USAJOBS rejects the comma-joined result |
| "reports provenance on list rows, not only in the detail view"            | `sourceCount` and both source names were absent from the list SELECT and defaulted to a plausible-looking 1               |
| "removes jobs that only the deleted source vouched for"                   | The old cascade went through `companies`; deleting a source now has to reason about occurrences                           |
| "discards implausible salary figures rather than scoring them"            | Remote OK publishes hourly rates and `0` on an annual field                                                               |
| "repairs mis-encoded characters in titles"                                | Remote OK's UTF-8 arrives Latin-1 round-tripped, corrupting titles and dedupe keys                                        |

## Live verification

`pnpm test` never touches the network. To verify against real employer boards:

```bash
node scripts/verify-live.mjs 9
```

This creates a temporary database, loads a spread of employer boards across three
ATS providers plus every keyless aggregator and feed source, runs a real scan,
and prints the scored queue with explanations. It exercises fetch → normalise →
resolve employer → deduplicate → promote → persist → score → reopen.

Latest run: **3,867 postings fetched from 14/14 sources in 22s, 3,064 stored
across 234 distinct employers, 763 deduplicated, 3,064 scored**, and persistence
confirmed by closing and reopening the database.

It also asserts four invariants directly in SQL rather than through the query
layer, so a bug in a query cannot make them look satisfied:

- every job has at least one occurrence;
- every job has exactly one canonical occurrence;
- no job's `apply_url` disagrees with its canonical occurrence;
- the occurrence-count distribution is reported, so cross-source overlap is
  visible rather than assumed.

That last check is what exposed the missing `sourceCount` in the list query: SQL
showed 457 jobs with multiple occurrences while the query layer reported none.
Both salary bugs and the non-US ranking problem above were found the same way —
by reading real output, not by writing tests in the abstract.

## What is not covered

- No renderer component tests. The UI is verified by running the app; adding
  jsdom coverage of screens is the obvious next step.
- No packaged-app test. `electron-builder` packaging is not yet configured.
- The SmartRecruiters and Recruitee adapters have no fixture tests, only the
  live probe, because no sampled board returned data to capture.
- Only `SecretStore` is covered in the main process. IPC handler wiring is
  exercised through the live script rather than unit-tested.
