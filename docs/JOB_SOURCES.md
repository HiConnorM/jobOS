# Job sources

JobOS reads **public** job-board APIs that employers publish for their own career
pages. No scraping of aggregators, no authentication, no paid API, no LinkedIn.

## Adapter contract

```ts
interface JobSourceAdapter {
  id: AtsProvider;
  label: string;
  identifierHint: string;
  canHandle(source: Pick<CompanySource, 'provider'>): boolean;
  endpointFor(identifier: string): string;
  fetchJobs(source: CompanySource, ctx: FetchContext): Promise<NormalizedJob[]>;
}
```

An adapter's only job is producing `NormalizedJob[]`. It does not touch the
database, decide about duplicates, or score anything. Every adapter routes
through the shared `normalizeJob()` so description cleaning, location parsing,
remote classification, and the salary fallback behave identically across
sources — divergence there is what makes a multi-source job store untrustworthy.

## Implemented adapters

| Provider            | Endpoint                                                                | Notes                                                                               |
| ------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Ashby**           | `api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true` | Richest feed: structured compensation, explicit workplace type, secondary locations |
| **Lever**           | `api.lever.co/v0/postings/{slug}?mode=json`                             | No structured pay; US ranges live in `additionalPlain` prose                        |
| **Greenhouse**      | `boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true`          | `content` is HTML-entity-encoded HTML inside JSON                                   |
| **SmartRecruiters** | `api.smartrecruiters.com/v1/companies/{id}/postings`                    | Paginated; needs a second request per posting for the body                          |
| **Workable**        | `apply.workable.com/api/v1/widget/accounts/{slug}?details=true`         | Single request, description inline                                                  |
| **Recruitee**       | `{slug}.recruitee.com/api/offers/`                                      | Per-customer subdomain                                                              |
| **Custom JSON**     | any URL                                                                 | Probes common field names for bespoke career-page feeds                             |

### Provider-specific handling worth knowing

**Ashby** — `compensation.summaryComponents` mixes equity, bonus, and salary.
Only the `Salary` component is a comparable number; equity percentages are
ignored rather than mistaken for pay. Unlisted postings (`isListed: false`) are
drafts and are skipped.

**Lever** — a posting is split across `description`, `lists`, and `additional`.
The `lists` blocks carry most of the requirement bullets and therefore most of
the skill signal, so all three are concatenated. `additionalPlain` is appended
specifically so the salary parser can find the pay range that lives there —
without it, most Lever jobs would read as "no published compensation" despite
stating a range.

**Greenhouse** — `content` arrives double-escaped (`&lt;p&gt;` inside a JSON
string), so entity decoding runs before HTML stripping. A single decode pass
leaves literal tags in the text. It also publishes multi-location roles as
`US-Remote, US-San Francisco, US-Chicago` and sometimes a literal `N/A`; both are
handled in the location parser.

**SmartRecruiters** — the list endpoint returns summaries only. Detail fetches
are capped at 120 per company and individual failures are tolerated: a posting
with a title and location but no body is still worth surfacing, and losing the
whole board would be far worse.

## Verification status

Every adapter is implemented against the documented public API shape and covered
by fixture tests. Their live availability differs, and this was checked directly
rather than assumed — 340 candidate slugs were probed against the real endpoints:

| Provider        | Live result                                                                       |
| --------------- | --------------------------------------------------------------------------------- |
| Ashby           | ✅ 46 of 93 slugs returned open positions                                         |
| Greenhouse      | ✅ 49 of 106                                                                      |
| Lever           | ✅ 7 of 79                                                                        |
| Recruitee       | ✅ 1 of 20                                                                        |
| SmartRecruiters | ⚠️ API responds with a valid envelope but `totalFound: 0` for every company tried |
| Workable        | ⚠️ Widget resolves the account name but returns an empty `jobs` array             |

The SmartRecruiters and Workable adapters ship because they are correct against
their documented shapes and may work for boards not sampled here — but they seed
**no** starter registry entries, because a registry full of dead slugs makes the
first scan look broken.

## Starter registry

`STARTER_COMPANY_REGISTRY` holds **102 companies**, every one verified to return
live postings at the time of writing. Across the sampled boards that is roughly
10,700 open positions. It is a starting point, not a curated ideal — the
Companies screen exists so the user can add their own targets and disable
anything irrelevant.

Adding a company accepts a pasted careers URL: `parseBoardUrl()` recognises
Ashby, Lever, Greenhouse, SmartRecruiters, Workable, and Recruitee URLs and
extracts the provider and slug, so the user never has to know what an ATS slug is.

Registries import and export as JSON or CSV. Import **skips** entries whose
`(provider, identifier)` already exists rather than overwriting, so loading the
starter registry on top of a customised one never discards the user's edits.

## Being a good citizen

- A descriptive user agent identifying JobOS and its purpose.
- A per-host token bucket, default 30 requests/minute, configurable. Per host
  rather than global, so scanning 200 companies across four providers is not four
  times slower than it needs to be while no single provider ever sees a burst.
- Exponential backoff with jitter, honouring `Retry-After` when the server sends
  one. `429` and `5xx` retry; `404` does not — a missing board is not transient.
- Conditional requests via `ETag` / `Last-Modified`, so an unchanged board costs
  almost nothing on a rescan.
- A 20-second request timeout, and cancellation that propagates through the whole
  scan.

## Adding a new adapter

1. Implement `JobSourceAdapter` in `packages/job-sources/src/adapters/`.
2. Route everything through `normalizeJob()`.
3. Register it in `registry.ts` and add the provider to `AtsProvider`.
4. Capture a sanitised fixture in `tests/fixtures/sources/` and write tests
   against it — no unit test may make a network request.
5. If the provider has a recognisable careers URL, teach `parseBoardUrl()`.

## Explicitly out of scope

LinkedIn is not scraped, and JobOS never automates LinkedIn login, Easy Apply,
messaging, or connection requests. Where a job is discovered elsewhere, JobOS
prefers the employer's own ATS application URL.
