# Architecture

JobOS is a local-first Electron desktop app. Everything — the database, the
resume, the scoring — lives on the user's machine. The only network traffic is
outbound HTTPS to public employer job boards.

## Shape

```
apps/desktop/
  electron/main/       Node: database, scanning, scoring, IPC handlers
  electron/preload/    The privileged bridge (allowlist only)
  renderer/            React UI — no Node access whatsoever

packages/
  shared/              Types, IPC contract, formatters, dedupe   (isomorphic*)
  database/            SQLite schema, migrations, repositories   (Node)
  job-sources/         ATS adapters + polite HTTP client         (Node)
  matching/            Parsers + deterministic scoring engine    (isomorphic)
  resume/              PDF text extraction + profile parsing     (Node)
  application-assistant/  Saved answers + application prep       (isomorphic)
  ui/                  Design tokens + React components          (browser)
```

\* `@jobos/shared` has two entry points. The default export is browser-safe and
is what the renderer imports. `@jobos/shared/node` adds hashing and the dedupe
helpers that depend on it. Splitting them is what lets main and renderer share
one set of types without dragging `node:crypto` into the browser bundle.

## Process model

```
┌─────────────── Electron main (Node) ────────────────┐
│  JobOsStore ──── better-sqlite3 ──── jobos.db       │
│      ▲                                              │
│  Scanner ──▶ adapters ──▶ HttpClient ──▶ ATS APIs   │
│      │                                              │
│  JobScorer ──▶ @jobos/matching                      │
│      │                                              │
│  IPC handlers (zod-validated, allowlisted)          │
└──────────────────────┬──────────────────────────────┘
                       │ contextBridge
┌──────────────────────▼──────────────────────────────┐
│  Renderer (Chromium, no Node)                       │
│  React screens ──▶ window.jobos.invoke(...)         │
└─────────────────────────────────────────────────────┘
```

The renderer never opens a socket, reads a file, or touches SQLite. It asks the
main process, and the main process decides. This matters because the renderer
displays job descriptions fetched from third parties.

## Key decisions

### SQLite via better-sqlite3, with two compiled binaries

better-sqlite3 is synchronous and fast, which suits a single-writer local store.
Its one cost is that it is a native addon: Node and Electron link against
different ABIs, so one compiled binary cannot serve both `pnpm test` and the app.

`scripts/build-native.mjs` builds both and stores them under `native/`;
`@jobos/database` picks the right one at runtime by checking
`process.versions.electron`. The script verifies each binary by actually opening
a database in the target runtime, and fails if the two are byte-identical —
`@electron/rebuild` exits successfully when it finds nothing to rebuild, and that
silent no-op was a real failure mode during development.

**Alternative considered:** `node:sqlite`, which has no native-module problem at
all. Rejected because it needs Node 22+, is still marked experimental, and the
installed Node here is 20.x — the tests would not run.

### Deterministic scoring, no LLM in the ranking path

Scoring is a weighted sum over ten named dimensions plus explicit penalties. The
same job and profile always produce the same number, and every point traces to a
dimension or a penalty with the sentence that triggered it.

An LLM ranking would be unexplainable, non-reproducible, slow across thousands of
jobs, and would require an API key the product promises not to need. Local AI
(Ollama) is supported as an optional enhancement and is never on the ranking
path. See [MATCHING.md](MATCHING.md).

### Scores are normalised over _applicable_ dimensions

A backend role with no AI content is not a worse job for lacking AI content. When
a posting gives a dimension nothing to measure, that dimension is marked
inapplicable and dropped from the denominator. Without this, a perfect backend
match was capped at 90.

### Hard gates are penalties, not dimension scores

A job requiring an active TS/SCI clearance is not "8% worse" — it is unavailable.
Weighted averages wash that out, so gates are subtracted from the normalised
score instead. This is also why a posting located entirely outside the US takes a
35-point penalty rather than just losing the 5-point location dimension; in a live
scan, overseas roles otherwise occupied the entire top of the queue.

### Adapters normalise; nothing else knows about providers

Every adapter's only job is producing `NormalizedJob[]`. They do not touch the
database, decide about duplicates, or score. Everything downstream reads the
normalised model, so adding a source cannot change how anything else behaves,
and each adapter is testable against a stored fixture with no network.

### Deduplication is layered

The same role is routinely posted to several boards with different ids. Matching
is tried strongest-first: provider + external id, then a content fingerprint,
then employer + normalised title + coarse location, then a normalised apply URL.

### Who a job belongs to, and where it was found, are different questions

An Ashby board is one employer; Remote OK is hundreds. `employers` and
`source_configs` are therefore separate tables, and every source that reports a
posting gets a row in `job_source_occurrences`.

One of those occurrences is canonical and supplies what the user sees — the
description, the salary, and the application URL. Which one wins is decided by
**provenance priority, never recency**: an aggregator listing a job today does
not outrank the employer's own posting from last week. When a higher-priority
source turns up, the record is promoted to it and the source that found it first
is kept as `discoveredVia`, so credit and history survive.

### Scanning tolerates broken sources

One board's 500 must not end the scan. Each source is fetched, normalised, and
persisted independently; a failure is recorded against that source and the run
continues. Postings are only closed for sources that actually answered — a source
that errored says nothing about whether its jobs are still open, and an
occurrence from any other source keeps a job alive.

## Data flow: a scan

1. `Scanner.run()` loads enabled sources and starts a `scan_runs` row. Discovery
   sources are skipped entirely, as are keyed sources with no credential, and any
   source still inside its publisher-stated minimum interval.
2. For each source: pick the adapter, fetch, normalise, resolve the employer,
   upsert with dedupe and canonical promotion.
3. Close postings not seen this run, from sources that answered.
4. `JobScorer.scoreAll()` re-scores every stored job.
5. Finish the run; emit `scan:finished` and `jobs:changed` to the renderer.

Scoring is a separate pass from fetching so it can be re-run for free whenever the
profile, weights, or search profile change.

## Build

`electron-vite` builds three bundles: main (CJS, `better-sqlite3` external),
preload (CJS so it loads regardless of `"type": "module"`), and renderer (ESM).
Workspace packages are aliased to **source**, not `dist`, so the app can never
run against a stale build of a package you just edited.

## Packaging

`electron-builder` produces a `.dmg` and a `.zip`. Three things have to leave
the asar archive, because each is read by path rather than imported:

| What                     | Where it lands              | Why                                                   |
| ------------------------ | --------------------------- | ----------------------------------------------------- |
| `migrations/*.sql`       | `Resources/migrations`      | read as text by the migration runner                  |
| `better_sqlite3.node`    | `Resources/native/electron` | `dlopen` needs a real filesystem path                 |
| `better-sqlite3` package | `app.asar.unpacked`         | its JS resolves its own addon relative to the package |

`packages/database/src/client.ts` already looks under `process.resourcesPath`
for the first two, ahead of its development fallbacks, so the same code works
packaged and from source.

The `@jobos/*` packages are **devDependencies** of the desktop app rather than
dependencies. They are compiled into the bundles by electron-vite, and listing
them as runtime dependencies makes electron-builder try to pack `packages/*/dist`
as well — files that live outside the app directory and are already inside the
bundle.

Two hazards are guarded rather than documented and hoped for:

- **ABI.** Node and Electron link against different ABIs.
  `scripts/build-native.mjs` compiles both and verifies the binaries differ.
- **Architecture.** `scripts/before-pack.cjs` reads the Mach-O header of the
  bundled addon and refuses to package a bundle whose architecture it does not
  match. That mismatch produces an app which installs cleanly and dies on
  launch, so it must not be possible to ship it by accident.

`pnpm smoke:packaged` then drives the built `.app` over the DevTools protocol in
a throwaway data directory: it boots, opens SQLite, runs migrations, loads the
starter registry, imports a PDF, writes rows, restarts, and confirms the data is
still there. `pnpm test` proves the source is correct; this proves the bundle
is, and the gap between those two claims is exactly where packaging bugs live.
