# JobOS

A local-only desktop app that continuously discovers technology jobs, scores them
against your actual resume, removes duplicates, and gives you a ranked queue to
work through.

No account. No server. No telemetry. No subscription. **$0/month.**

## Install

Build a real Mac app you can keep in Applications:

```bash
pnpm install
pnpm rebuild:native   # compiles better-sqlite3 for Node and Electron
pnpm package          # writes release/JobOS-<version>.dmg
```

Open the DMG and drag JobOS to Applications.

The build is **unsigned** — code signing needs a paid Apple Developer account,
and the point of this project is that it costs nothing to run. macOS will refuse
the first launch. Right-click the app and choose _Open_, then _Open_ again, and
Gatekeeper remembers it. Or clear the quarantine flag:

```bash
xattr -dr com.apple.quarantine /Applications/JobOS.app
```

`pnpm package` builds for the machine you build on. Packaging is blocked if the
compiled SQLite binary does not match the target architecture, because such a
bundle installs cleanly and then dies on launch.

### Running from source

```bash
pnpm install
pnpm rebuild:native
pnpm dev
```

## What it does

- **Discovers** jobs from employers' own public job boards — Ashby, Lever,
  Greenhouse, SmartRecruiters, Workable, Recruitee, any JSON feed, or any career
  page publishing schema.org markup — plus board-wide sources whose terms permit
  it: Remote OK, We Work Remotely, Remotive, Jobicy, and USAJOBS.
- **Deduplicates** the same role posted to several boards onto one record, and
  shows it under the **best** source it has: when the employer's own posting
  turns up, that becomes the one you apply through, while the board that found it
  first stays credited.
- **Scores** each posting 0–100 against your resume across ten weighted
  dimensions, and **explains every score** — strengths, partial matches, and
  risks, each traceable to a sentence in the posting.
- **Detects hard requirements** and distinguishes the cases that matter: a degree
  _required_ vs _preferred_ vs _"or equivalent experience"_; a clearance you must
  already hold vs one the employer will sponsor.
- **Tracks applications** through a twelve-stage pipeline and tells you which
  role families, cities, salary bands, and resume variants actually produce
  interviews.
- **Gives you a daily queue** — Today's 20, ranked by fit, drawn from everything
  you have not seen rather than only from the last scan.
- **Tailors your resume per job** by selecting and reordering the bullets you
  already wrote. It never invents a claim, and it tells you what a posting asked
  for that your resume cannot evidence.

### It will not lie about you

This is enforced in code. Coursework is not a degree. "Exposure to AWS" is not
AWS experience. Years of experience come from an explicit claim on your resume,
never from arithmetic on your employment dates. Demographic questions are never
auto-answered. Everything the parser infers is shown to you for review before any
of it is used.

## Verified against real data

```
9/9 sources succeeded in 34.4s
  4,263 postings fetched
  3,419 stored  ·  844 deduplicated  ·  3,419 scored

  85  Platform Engineer - Commercial Services Tools
      Veeva Systems · Massachusetts - Boston · remote · $90K – $150K/yr
      + Matches platform engineer via "platform engineer"
      + LLM APIs  + PostgreSQL  + TypeScript
      ~ AWS (exposure only)  ~ AI Agents (via LLM APIs)
      − 2+ years preferred
      resume: software engineering
```

Reproduce it with `node scripts/verify-live.mjs 9`.

## Getting started

First launch walks you through it: import a resume, review what was parsed
(correct anything wrong — this drives your scores), pick target role families,
metros, and salary, load the starter registry, and run a first scan.

## Keyboard

| Key             | Action                    |
| --------------- | ------------------------- |
| `J` / `K`       | Next / previous job       |
| `A`             | Mark to apply             |
| `S`             | Save                      |
| `X`             | Skip                      |
| `Enter`         | Open the original posting |
| `⌘K` / `Ctrl K` | Command palette           |
| `⌘1`–`⌘7`       | Jump to a screen          |

## Commands

| Command                        | What it does                             |
| ------------------------------ | ---------------------------------------- |
| `pnpm dev`                     | Run the app with hot reload              |
| `pnpm build`                   | Build all packages and the app           |
| `pnpm test`                    | 322 tests, no network                    |
| `pnpm typecheck`               | `tsc -b` across the workspace            |
| `pnpm lint`                    | ESLint                                   |
| `pnpm check`                   | typecheck + lint + test                  |
| `pnpm rebuild:native`          | Rebuild and verify the SQLite binaries   |
| `node scripts/verify-live.mjs` | Live end-to-end scan against real boards |

## Layout

```
apps/desktop/     Electron main, preload bridge, React renderer
packages/
  shared/         Types, IPC contract, formatters, dedupe
  database/       SQLite schema, migrations, repositories
  job-sources/    ATS adapters + polite HTTP client
  matching/       Parsers + deterministic scoring engine
  resume/         PDF text extraction + profile parsing
  application-assistant/   Saved answers + application prep
  ui/             Design tokens + React components
docs/             Architecture, data model, matching, sources, security, testing
```

## Your data

One SQLite file in the OS application-data directory. Your resume is never
copied — JobOS stores its path and a hash. Back up or export from Settings
(SQLite, JSON, or CSV) at any time.

Optional local AI via Ollama is supported and off by default; the base URL is
validated to be loopback, and no remote AI provider is supported. Every feature
works without it.

## Documentation

- [ARCHITECTURE.md](docs/ARCHITECTURE.md) — process model and the decisions behind it
- [DATA_MODEL.md](docs/DATA_MODEL.md) — schema and why certain columns exist
- [MATCHING.md](docs/MATCHING.md) — how scores are computed and explained
- [JOB_SOURCES.md](docs/JOB_SOURCES.md) — adapters and their live verification status
- [SECURITY.md](docs/SECURITY.md) — the privacy boundary and Electron hardening
- [TESTING.md](docs/TESTING.md) — what is covered, and the bugs behind the tests
- [ROADMAP.md](docs/ROADMAP.md) — what is done, partial, and missing
- [CONTRIBUTING.md](CONTRIBUTING.md) — setup, conventions, and where things live
