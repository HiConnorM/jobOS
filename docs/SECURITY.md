# Security and privacy

JobOS is local-only. There is no account, no server, no telemetry, and no
analytics. The only outbound traffic is HTTPS to public employer job boards.

## What leaves the machine

| Data                                   | Leaves?                       |
| -------------------------------------- | ----------------------------- |
| Resume file or its contents            | Never                         |
| Candidate profile, skills, education   | Never                         |
| Saved application answers              | Never                         |
| Application history, notes, outcomes   | Never                         |
| Job descriptions, scores, the database | Never                         |
| Logs and diagnostics                   | Never                         |
| HTTP GETs to public job boards         | Yes — this is the whole point |

There is no code path that uploads anything. The renderer has no network access
at all: its Content-Security-Policy is `default-src 'none'` with `connect-src
'self'`, so even a compromised UI could not exfiltrate data. Every network call
happens in the main process.

## Electron hardening

```ts
contextIsolation: true,
nodeIntegration: false,
nodeIntegrationInWorker: false,
webviewTag: false,
webSecurity: true,
```

The renderer displays job-description text fetched from third parties, so it is
treated as the untrusted surface:

- **No Node in the renderer.** No `require`, no `fs`, no `ipcRenderer`.
- **A single allowlisted bridge.** The preload exposes only `invoke`, `on`,
  `platform`, and `appVersion`. Both allowlists come from the shared IPC
  contract, so a channel not in the reviewed contract does not exist at runtime.
  The raw `IpcRendererEvent` is never forwarded — listeners receive the payload
  only, with no handle back into the IPC machinery.
- **Every payload is validated.** Each channel has a zod schema, checked in main
  before any handler runs. TypeScript types are a development aid, not a runtime
  boundary.
- **Descriptions render as text, never HTML.** The job-detail pane sets
  `descriptionText` as a text node. Remote markup is never injected into the DOM.
  (`sanitizeDescriptionHtml` exists and strips scripts, event handlers, and
  `javascript:` URLs, but the UI does not currently rely on it.)
- **Navigation is pinned.** `will-navigate` is blocked away from the app shell
  and `setWindowOpenHandler` denies every popup; http(s) URLs go to the OS
  browser instead.
- **Permissions are denied by default.** `setPermissionRequestHandler` refuses
  everything — camera, location, notifications — so remote content cannot prompt.

## Opening external links

`jobs:openExternal` is the only channel that reaches the OS. Its schema requires
a valid `http(s)` URL, which blocks `file:`, `javascript:`, and custom schemes
before the handler is reached.

## SQL

Every query goes through Drizzle's tagged templates or its query builder, so all
values are bound parameters. The Discover search box — the one place free user
text reaches SQL — is a bound `LIKE` parameter. There is a test that searches for
`'; DROP TABLE jobs; --` and asserts the table survives.

## Logging

The logger redacts before any sink sees an entry, so a sink cannot accidentally
persist private data:

- values under keys matching `pass|secret|token|key|auth|cookie|session|credential|ssn|answer|resume|phone|email|address` are replaced wholesale;
- free-text values are scrubbed for email addresses and phone numbers;
- strings are truncated and object depth is bounded.

Logs are a rolling buffer of 5,000 rows in the local database, viewable on the
Diagnostics screen, and transmitted nowhere.

## Credentials

JobOS stores no passwords for job sites and implements no credential manager.
Nothing in the product requires signing in anywhere.

If browser automation is added later (Phase 5), it will drive a user-controlled
browser session rather than storing credentials. The default will remain
**fill and recommend → human review → human submit**, never blind submission.

## The honesty constraint

The app must not claim things about the candidate that are not true. This is
enforced in code, not convention:

- `candidate_education.completed` defaults to `false`; coursework, "expected
  2027", and a bare date range are not a degree.
- `has_completed_bachelors` is derived only from a verified credential, and is
  editable by the user on a review screen before any scoring uses it.
- Years of experience come from an explicit claim on the resume, never from
  arithmetic on employment dates.
- Skills listed under "exposure to" are stored as `exposure`, not experience.
- Saved answers are only pre-filled where a verified profile fact answers the
  question outright. Salary expectations, "why this company", and reason for
  leaving are deliberately left blank.
- Demographic and EEOC questions are **never** auto-answered. They are surfaced
  for review unless the user has explicitly configured a response.

## Optional local AI

The AI provider is optional and off by default; every feature works without it.
When enabled, the base URL is validated to be a loopback address
(`127.0.0.1`, `localhost`, `::1`) and a non-loopback URL is refused outright. No
remote AI provider is supported, and no private data is sent to one.

## What is in this repository

Nothing personal is committed. The resume itself is never added to git, and the
test fixtures use placeholder contact details (`candidate@example.com`,
`(555) 555-0100`). The optional real-resume tests read their path from
`JOBOS_TEST_RESUME` rather than hardcoding one.

`tests/fixtures/resume-two-column.txt` is a redacted capture of a real PDF
extraction, kept because it is the only permanent coverage of two-column
flattening and a wrapped "exposure to" list. Contact details are stripped; the
career history it contains is the kind normally shared with employers. Replace it
with any two-column resume extraction if you would rather it not be public.

## Native code

One native dependency: `better-sqlite3`. Binaries are compiled locally by
`scripts/build-native.mjs` and verified by opening a database in the target
runtime before being accepted.

## Threat model, honestly

JobOS assumes the machine and OS user account are trusted. The database is not
encrypted at rest — the user's own disk encryption is the right layer for that,
and a homemade key manager would be worse than none. The threats actually
defended against are hostile _content_: a malicious job description reaching the
renderer, a compromised job board returning malformed JSON, or a crafted URL
attempting to escape into the OS.
