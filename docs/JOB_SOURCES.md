# Job sources

JobOS reads job data that publishers make available for reuse: employers' own
ATS feeds, board APIs whose terms permit it, standard RSS/Atom feeds, and
schema.org `JobPosting` markup. Nothing is scraped from behind a login, no
private frontend API is reverse-engineered, and no paid API is used.

## Employers and sources are different things

The single most important idea in this layer. An Ashby board is one employer.
Remote OK is hundreds. Modelling both as a "company" made the second case
nonsense — every Remote OK posting would be filed under an employer named
"Remote OK", and the same job on the employer's own board would never
deduplicate against it.

So there are two tables:

- **`employers`** — who you would work for. Resolved by normalised name and
  domain, so `Acme Corp`, `Acme Corp, Inc.`, and `Acme Corporation` are one row.
- **`source_configs`** — where a posting was found. Carries the provider, the
  kind, the provenance priority, the attribution the publisher requires, and any
  rate-limit floor they state.

A job points at exactly one employer and has one **canonical** source, plus a
row in `job_source_occurrences` for every source that has ever reported it.

## Source kinds and provenance priority

| Kind            | Priority | What it is                                            |
| --------------- | -------- | ----------------------------------------------------- |
| `employer_ats`  | 100      | The employer's own ATS board                          |
| `aggregate_api` | 95\*     | USAJOBS — an official government API                  |
| `jsonld_page`   | 90       | The employer's own career page, read via JSON-LD      |
| `rss`           | 80\*     | A curated board's feed (We Work Remotely)             |
| `aggregate_api` | 70       | A board-wide aggregator (Remote OK, Remotive, Jobicy) |
| `manual_import` | 60       | A job URL the user pasted in                          |
| `discovery`     | 50       | A board JobOS will not fetch automatically            |

\* Priority is a property of the configured source, not only of its kind: the
starter registry pins USAJOBS to 95 and the We Work Remotely feeds to 80.

**Higher priority wins, and recency never overrides it.** When a source with a
higher priority reports a job that is already stored, it is _promoted_: its
description, salary, and — most importantly — its application URL take over the
canonical record. An aggregator crawling the job today does not make its copy
better than the employer's own posting from last week. Every earlier occurrence
is retained, and the source that found it first stays visible as `discoveredVia`.

A `discovery` source can never become canonical regardless of priority, because
it points at a posting rather than being one.

## The generic feed layer

Three readers sit beneath every source, so a new board usually needs a mapping
rather than a parser:

**`feeds/xml.ts`** — a minimal XML reader. JobOS ships no XML library on purpose:
feed documents are small and well-formed, and the alternative is a dependency
that parses arbitrary untrusted XML. DTDs, entity declarations, and external
entities are not supported, which is the point — a parser that cannot resolve
entities cannot be tricked into reading a local file. CDATA is lifted out before
tokenising and restored verbatim, delimited by NUL, which cannot legally appear
in an XML document and so cannot be forged by a feed.

**`feeds/rss.ts`** — RSS 2.0 and Atom, producing a common `FeedItem`. A
`FeedMapping` says where a given board puts the employer, location, and salary,
including a `titlePattern` for feeds like We Work Remotely that encode the
employer as an `Employer: Title` prefix. Fields the feed does not state come back
`null` rather than guessed; an invented employer name poisons deduplication
across every other source.

**`feeds/jsonld.ts`** — schema.org `JobPosting` extraction. Google requires this
markup for a page to appear in Google Jobs, so most large employers publish it —
including the banks, insurers, hospitals, and manufacturers whose ATS platforms
have no usable public API. Postings are found whether the page emits a bare
object, an array, or an `@graph`.

Where this does and does not reach, checked against live pages rather than
assumed:

| Page type                                        | Markup?                        |
| ------------------------------------------------ | ------------------------------ |
| Employer job **detail** page (Workday, iCIMS, …) | Usually yes                    |
| Employer **search / index** page                 | No — these are JavaScript apps |

So an enterprise employer's individual postings are readable by pasting a job
URL, and their search pages are not addable as a scannable source. The gap is
recorded in [ROADMAP.md](ROADMAP.md) rather than papered over.

The spec says `directApply` is a boolean, but real emitters write the string
`"True"` / `"False"` — Kaiser Permanente's pages do. Both are read; anything else
stays `null`, meaning unknown. Getting this wrong would let the URL resolver
follow a link a page has explicitly said does not take applications.

## Implemented adapters

### Employer ATS

| Provider            | Endpoint                                                                | Notes                                                       |
| ------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Ashby**           | `api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true` | Richest feed: structured compensation, explicit remote type |
| **Lever**           | `api.lever.co/v0/postings/{slug}?mode=json`                             | No structured pay; US ranges live in `additionalPlain`      |
| **Greenhouse**      | `boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true`          | `content` is HTML-entity-encoded HTML inside JSON           |
| **SmartRecruiters** | `api.smartrecruiters.com/v1/companies/{id}/postings`                    | Paginated; a second request per posting for the body        |
| **Workable**        | `apply.workable.com/api/v1/widget/accounts/{slug}?details=true`         | Single request, description inline                          |
| **Recruitee**       | `{slug}.recruitee.com/api/offers/`                                      | Per-customer subdomain                                      |
| **Custom JSON**     | any URL                                                                 | Probes common field names for bespoke feeds                 |
| **Generic JSON-LD** | any career page                                                         | Reads schema.org `JobPosting` markup                        |

### Board-wide sources

| Source               | Kind            | Their terms                                                       | How JobOS complies                                              |
| -------------------- | --------------- | ----------------------------------------------------------------- | --------------------------------------------------------------- |
| **Remote OK**        | `aggregate_api` | Link back to the Remote OK URL and name them as the source        | Attribution shown on every job; their URL kept as `applyUrl`    |
| **We Work Remotely** | `rss`           | Attribution requested                                             | Attribution shown; their listing URL kept                       |
| **Remotive**         | `aggregate_api` | Max ~4 requests/day; link back and credit; jobs delayed 24h       | `minScanIntervalMinutes: 360` enforced in the source config     |
| **Jobicy**           | `aggregate_api` | Credit with a direct link; application buttons must use their URL | Attribution shown; their URL is never replaced with a guess     |
| **USAJOBS**          | `aggregate_api` | Free API key, tied to a registered email                          | Key stored in the OS keychain; source disabled until one is set |

Remotive's 24-hour delay is by design on their side and worth knowing: a job that
appears there has been open at least a day, which is one reason the employer's
own board outranks it.

### Provider-specific handling worth knowing

**Ashby** — `compensation.summaryComponents` mixes equity, bonus, and salary.
Only the `Salary` component is a comparable number. Unlisted postings
(`isListed: false`) are drafts and are skipped.

**Lever** — a posting is split across `description`, `lists`, and `additional`.
The `lists` blocks carry most of the requirement bullets and therefore most of
the skill signal, so all three are concatenated. `additionalPlain` is appended
specifically so the salary parser can find the pay range that lives there.

**Greenhouse** — `content` arrives double-escaped (`&lt;p&gt;` inside a JSON
string), so entity decoding runs before HTML stripping. It also publishes
multi-location roles as `US-Remote, US-San Francisco, US-Chicago` and sometimes a
literal `N/A`; both are handled in the location parser.

**Remote OK** — serves UTF-8 that has been through a Latin-1 round trip, so an em
dash arrives as `â€”`. Left alone this corrupts both the displayed title and the
dedupe key, so it is repaired. Their `salary_min`/`salary_max` fields are
frequently `0`, or hourly figures on an annual field; the salary plausibility
check discards both rather than scoring a job as paying $30 a year.

**We Work Remotely** — the same posting appears in several category feeds with
different guids but a stable slug, so the slug is used as the external id and the
job resolves to one occurrence rather than four.

## Sources investigated and deliberately not automated

Each of these was checked against its live `robots.txt` and published terms
before any code was written. They ship as **discovery** sources: JobOS opens
their search in a browser, and a job URL pasted back is resolved to the
employer's own posting where possible.

| Source                 | Finding                                                                                                                    | Decision                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **NoDesk**             | `robots.txt` has `ClaudeBot: Disallow: /` and a broad AI blocklist, plus `ai-train=no`. Every RSS path returns 404         | Discovery only                                                         |
| **Remote100K**         | `robots.txt` disallows `/api/`; the sitemap contains no job URLs                                                           | Discovery only                                                         |
| **HiringCafe**         | Disallows `/viewjob/`, `/company/`, `/org/`, and search-state URLs; job data only via an undocumented private frontend API | Discovery only                                                         |
| **Arc**                | `Allow: /` with a ClaudeBot crawl-delay of 10, but no documented API or feed                                               | Discovery only                                                         |
| **Wellfound**          | Many disallow rules, no public API                                                                                         | Discovery only                                                         |
| **Contra**             | `Content-Signal: ai-train=no, search=yes`; freelance projects rather than employment                                       | Discovery only                                                         |
| **Rat Race Rebellion** | Permissive robots, but the listings are their own editorial summaries                                                      | Discovery only — their summaries are never stored as a job description |

### Never, under any circumstances

- **LinkedIn** is not scraped. JobOS does not automate LinkedIn login, search,
  Easy Apply, messaging, or connection requests, and uses no browser extension to
  extract LinkedIn data. It appears in the Sources list as a manual-only entry so
  a job URL can be pasted in — nothing more.
- **Indeed HTML** is not scraped.
- No private authenticated endpoint is reverse-engineered, and no account login
  is automated anywhere.
- FlexJobs, ZipRecruiter, and Dice are out of scope (paid or terms-incompatible).

## Canonical URL resolution

`resolveCanonicalUrl()` turns an aggregator or discovery URL into the employer's
own posting where it can. The rule it enforces is that **a URL is never
invented**. Every result traces to something actually observed:

1. The URL is already a recognised ATS host → `high` confidence, no request made.
2. The page's `JobPosting` markup names an application URL → `high` if that URL
   is itself an ATS, `medium` if it is a bare employer domain.
3. The page's own `<link rel="canonical">` → `high` if it is an ATS, else `low`.
4. Nothing usable → the input URL is returned with confidence `none` and a note
   saying so.

A `javascript:` or `file:` canonical link is rejected, since that value is
attacker-controlled text on an untrusted page. Sending someone to a guessed
application form is worse than sending them to the listing they already had, so
low-confidence resolutions keep the aggregator URL.

## Being a good citizen

- A descriptive user agent identifying JobOS and its purpose.
- A per-host token bucket, default 30 requests/minute, configurable. Per host
  rather than global, so scanning 200 employers across four providers is not four
  times slower than it needs to be while no single provider sees a burst.
- Publisher-stated limits are enforced in the source config via
  `minScanIntervalMinutes`, so a manual scan cannot breach them either.
- Exponential backoff with jitter, honouring `Retry-After`. `429` and `5xx`
  retry; `404` does not — a missing board is not transient.
- Conditional requests via `ETag` / `Last-Modified`.
- A 20-second timeout, and cancellation that propagates through the whole scan.
- Discovery sources are never fetched during a scan at all.

## Adding a new adapter

1. Check the publisher's `robots.txt` and terms **first**, and record the finding
   in the table above whichever way it goes.
2. Prefer, in order: a documented API → a public feed → JSON-LD on the page.
   Do not reach for a private frontend API.
3. Implement `JobSourceAdapter` in `packages/job-sources/src/adapters/`, or just
   add a `FeedMapping` if it is an ordinary RSS feed.
4. Route everything through `normalizeJob()`.
5. Set an honest `priority` and any `attribution` or `minScanIntervalMinutes`
   the publisher requires.
6. Capture a sanitised fixture in `tests/fixtures/sources/` and write tests
   against it — no unit test may make a network request.
7. If the provider has a recognisable careers URL, teach `parseBoardUrl()` and
   `identifyAts()`.
