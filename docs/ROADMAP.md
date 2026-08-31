# Roadmap

## Phase 0 — Engineering foundation ✅

pnpm monorepo, Electron + React + TypeScript + SQLite, migrations, secure IPC,
linting, formatting, tests, build scripts.

The one hard problem was `better-sqlite3` needing different binaries for Node and
Electron; `scripts/build-native.mjs` builds and verifies both.

## Phase 1 — Job discovery ✅

Six ATS adapters (Ashby, Lever, Greenhouse, SmartRecruiters, Workable, Recruitee)
plus a generic JSON-feed adapter. Company registry with test/scan/import/export,
102 verified starter companies, normalisation, layered deduplication, a polite
rate-limited HTTP client, and the scanner with per-source failure isolation.

Verified live: 4,263 real postings fetched from 9 boards, 844 deduplicated.

## Phase 2 — Candidate matching ✅

Self-contained PDF text extraction (no external binary), profile parsing that
refuses to overstate credentials, and the deterministic scoring engine —
10 dimensions, 14 penalty types, full explanations, hard-requirement detection,
salary and location parsing, resume-variant recommendation.

## Phase 3 — Job search UX ✅

Dashboard, Discover with filters/sorting/facets and a detail pane, keyboard
navigation (J/K/A/S/X/Enter), ⌘K command palette, Sources, Resumes, Settings,
Diagnostics, and a first-run flow with a profile review step.

## Phase 4 — Application tracking ✅

Twelve-stage pipeline with full transition history, notes, resume-used tracking,
and analytics: interview rate by role family, resume variant, salary band, and
work arrangement; missing-skill aggregation; metro opportunity analysis.

## Phase 5 — Application assistant 🔨 partial

**Done:** saved-answer store with question-key normalisation, a 20-question
catalogue, seeding from verified profile facts only, and `savedAnswers:prepare`
which assembles the recommended resume plus matched answers and explicitly flags
what it will not answer.

**Not done:** a dedicated Apply screen surfacing that prep next to the opened
posting, and optional local Playwright form-filling. The default will remain
fill → human review → human submit.

## Phase 6 — Intelligence 🔨 partial

**Done:** conversion analytics from real local history, missing-skill frequency
across good matches, metro opportunity with true median salary.

**Not done:** feeding outcomes back into scoring. The data model supports it —
`job_feedback.score_adjustment` already applies — but nothing learns from it yet.
This should wait until there is enough application history to be meaningful.

## Phase 7 — Source expansion and aggregator architecture ✅

Employer identity separated from source provenance: `employers` and
`source_configs` are distinct tables, and every source that reports a posting is
retained as an occurrence. One job is shown, promoted to the highest-provenance
source that has it — decided by priority, **never** by recency.

A generic feed layer landed before any bespoke adapter: an XXE-safe XML reader,
RSS 2.0 and Atom with per-source field mappings, and schema.org `JobPosting`
extraction. Five board-wide sources were implemented on top of it — Remote OK,
We Work Remotely, Remotive, Jobicy, and USAJOBS — each honouring the attribution
and rate limits its publisher states, with the USAJOBS key held in the OS
keychain.

Seven further boards were investigated against their live `robots.txt` and terms
before any code was written; all seven ship as discovery sources rather than
scrapers. The reasoning for each is recorded in
[JOB_SOURCES.md](JOB_SOURCES.md), including the ones where the answer was no.

Verified live: 3,867 postings from 14/14 sources in 22s, yielding 3,064 jobs
across **234 distinct employers** — up from 12 employers for 12 sources before
the split.

## Phase 8 — A real application ✅

`electron-builder` produces a signed-by-nobody `.dmg` you can drag to
Applications. Migrations and the Electron-ABI SQLite binary ship as extra
resources; `better-sqlite3` is unpacked from the asar. A pre-pack hook reads the
Mach-O header of the bundled addon and refuses to build a bundle it does not
match, because that mismatch installs cleanly and then dies on launch.

`pnpm smoke:packaged` drives the built app over the DevTools protocol and checks
thirteen properties of the bundle, including that data survives a restart.

## Phase 9 — Freshness and ghost detection ✅

A publisher's "posted 2 days ago" is a claim they control; JobOS's own record of
when it first saw a posting is evidence. Where the two disagree, both are shown.

Freshness confidence weighs repeated postings, description similarity, a regular
reposting cadence, closed-then-relisted history, and how long a listing has been
continuously open. Every deduction is named and explained, and a low score
carries a plain-language warning rather than a silent demotion — employers
repost for legitimate reasons, and filtering those out would hide real openings.

The mechanism had to follow the data model rather than the other way round. A
relisted role keeps its employer, title, and location, so it produces the same
dedupe key and _updates_ the original row — meaning `closed_at` is cleared and
the reappearance would vanish. The count is therefore incremented at the moment
of reactivation. Reposts that do create their own row are found separately, by
trigram similarity over the description.

## Known gaps

- **Renderer tests.** No component-level coverage.
- **SmartRecruiters / Workable.** Adapters are written and correct against their
  documented shapes, but neither returned data for any sampled company, so
  neither seeds starter entries. See [JOB_SOURCES.md](JOB_SOURCES.md).
- **Local AI.** The provider interface and availability check exist; no feature
  consumes it yet.
- **Enterprise ATS platforms.** Workday, iCIMS, Taleo, Oracle Cloud, and
  SuccessFactors are recognised by the canonical URL resolver, and their
  individual job pages are readable via JSON-LD — a pasted job URL works. What
  does not work is adding one as a _scannable_ source: their search pages are
  JavaScript apps carrying no markup, verified against live pages for Workday,
  iCIMS, Oracle Cloud, Cisco, and Lockheed Martin. Reaching them would need
  either a documented API (none is public) or driving a browser, which is a much
  larger commitment than it looks.
- **Sitemap discovery.** Not implemented; adding a JSON-LD source still means
  pasting the career-page URL. This is the most likely route to enterprise
  coverage — a sitemap of job detail URLs, each of which does carry markup.
- **Resume generation.** Variants reference manually supplied files. Generating
  them from verified facts is deliberately deferred — it is the feature most
  likely to fabricate something.

## Next, in order

1. The Apply screen — Phase 5's user-visible half.
2. Employer discovery at scale: career-page finding, ATS fingerprinting, slug
   discovery. Hundreds of employers to thousands.
3. Enterprise coverage via sitemap discovery, which reaches the job detail pages
   that do carry JSON-LD without needing browser automation.
4. JobSpy as an optional experimental source, measured against what the employer
   registry already finds before deciding whether it earns its maintenance.
5. Renderer tests for Discover filtering and the scoring breakdown.
