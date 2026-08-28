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
Nothing in the product requires signing in anywhere, and no account login is ever
automated.

One optional API key exists: USAJOBS, which is free and grants read-only access
to a public federal job feed. It is handled properly regardless, because "it's
only a job board key" is how credentials end up in git:

- written through Electron's `safeStorage`, so the ciphertext lives in the OS
  keychain (Keychain / DPAPI / libsecret);
- where the OS offers no keyring, stored in a `0600` file in the app's own data
  directory, and the Settings screen **says so plainly** rather than implying a
  protection that did not happen;
- never returned across IPC — the renderer learns only whether a key is
  configured, so a compromised renderer has nothing to read;
- excluded from the JSON export and from every log.

If browser automation is added later (Phase 5), it will drive a user-controlled
browser session rather than storing credentials. The default will remain
**fill and recommend → human review → human submit**, never blind submission.

## Reading third-party feeds safely

Every job feed is untrusted input from a third party, and is treated as such:

- **No XML library.** `feeds/xml.ts` is a minimal reader that does not support
  DTDs, entity declarations, or external entities. A parser that cannot resolve
  entities cannot be tricked into reading `file:///etc/passwd`, which is the
  classic XXE attack; both an external-entity DOCTYPE and a billion-laughs
  expansion are covered by tests.
- **CDATA is lifted out before tokenising** and restored verbatim, delimited by
  NUL — a character that cannot legally appear in an XML document, so a feed
  cannot forge a placeholder.
- **A canonical link is validated before use.** `javascript:` and `file:` URLs
  are rejected outright; that value is attacker-controlled text on a page JobOS
  did not write.
- **A URL is never invented.** When resolution finds no trustworthy signal, the
  original URL is kept and labelled low-confidence, rather than constructing a
  guess at where the employer's application form "probably" is.
- **Publisher limits are enforced in the source config**, not left to the scan
  schedule, so a manual scan cannot breach a stated rate limit either.

## Sources JobOS will not read

These are product constraints, enforced by there being no code to do otherwise:

- LinkedIn is never scraped. No automated login, search, Easy Apply, messaging,
  or connection requests, and no browser extension extracting LinkedIn data.
- Indeed HTML is never scraped.
- No private or authenticated frontend API is reverse-engineered.
- Boards whose `robots.txt` or terms exclude automated collection are configured
  as **discovery** sources, which are never fetched during a scan at all. The
  finding for each is recorded in [JOB_SOURCES.md](JOB_SOURCES.md).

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
