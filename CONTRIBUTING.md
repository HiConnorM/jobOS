# Working on JobOS

## Setup

```bash
pnpm install
pnpm rebuild:native   # compiles better-sqlite3 for Node and for Electron
pnpm dev
```

`pnpm rebuild:native` is required once after install and again whenever the
Electron or better-sqlite3 version changes. It builds two binaries because
`pnpm test` runs under Node and the app runs under Electron, and the two link
against different ABIs. The script verifies each binary by opening a database in
its target runtime, so a silent failure is not possible.

## Everyday commands

| Command                          | What it does                                         |
| -------------------------------- | ---------------------------------------------------- |
| `pnpm dev`                       | Run the app with hot reload                          |
| `pnpm check`                     | typecheck + lint + test — run this before committing |
| `pnpm test`                      | 327 tests, no network, ~2s                           |
| `pnpm test:watch`                | Vitest in watch mode                                 |
| `pnpm build`                     | Build all packages and the app                       |
| `pnpm format`                    | Prettier write                                       |
| `pnpm db:generate`               | Regenerate migrations after editing the schema       |
| `node scripts/verify-live.mjs 9` | Real scan against live employer boards               |

## Where things live

| I want to…                         | Go to                                                                            |
| ---------------------------------- | -------------------------------------------------------------------------------- |
| Add a job board                    | `packages/job-sources/src/adapters/` — see [JOB_SOURCES.md](docs/JOB_SOURCES.md) |
| Change how jobs are scored         | `packages/matching/src/score.ts` — see [MATCHING.md](docs/MATCHING.md)           |
| Teach it a new skill or role title | `packages/matching/src/taxonomy/`                                                |
| Add a metro area                   | `packages/shared/src/metros.ts` (or Settings at runtime)                         |
| Add a database column              | `packages/database/src/schema.ts`, then `pnpm db:generate`                       |
| Add an IPC channel                 | `packages/shared/src/ipc.ts` **and** `ipc-schemas.ts`, then a handler            |
| Change a screen                    | `apps/desktop/renderer/src/screens/`                                             |

## Conventions that matter

**The IPC contract is the security boundary.** A channel must be added to
`IPC_CHANNELS` and given a zod schema in `IPC_PARAM_SCHEMAS`. The preload builds
its allowlist from the former; main validates with the latter before any handler
runs. A channel not in the contract does not exist at runtime.

**The renderer gets no Node.** No `fs`, no `require`, no network. If a screen
needs something, it asks main. Job descriptions render as text, never HTML.

**Never claim something the resume does not support.** Coursework is not a
degree. "Exposure to X" is not X experience. Years of experience come from an
explicit claim, not arithmetic on dates. If you add a feature that asserts
anything about the candidate, it must trace to a verified fact — and the user
must be able to see and correct it first.

**No unit test touches the network.** Adapters test against fixtures in
`tests/fixtures/sources/`. `HttpClient` takes an injectable `fetchImpl` and
`clock`; `Scanner` takes both. Use the clock rather than sleeping.

**Adapters only normalise.** They do not touch the database, decide about
duplicates, or score. Route everything through `normalizeJob()`.

## Adding a job source

1. Implement `JobSourceAdapter` in `packages/job-sources/src/adapters/`.
2. Route through `normalizeJob()`.
3. Register in `registry.ts`; add the provider to `AtsProvider` in
   `packages/shared/src/types/job.ts`.
4. Capture a sanitised fixture and write tests against it.
5. Teach `parseBoardUrl()` the provider's careers URL, if it has a recognisable one.
6. Verify against the live API before adding anything to the starter registry.

## Before you commit

```bash
pnpm check
```

Everything must pass. Do not disable a lint rule to silence a problem, use `any`
to escape a type error, or delete a test to get a green build.
