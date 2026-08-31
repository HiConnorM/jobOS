# Matching

Scoring is deterministic and explainable. The same job and profile always produce
the same number, and every point traces to a named dimension or a named penalty
with the sentence that caused it. No LLM is involved.

## Pipeline

```
NormalizedJob
   ↓  analyzeJob()          — candidate-independent
JobAnalysis  { roleFamilies, seniority, years, degree, clearance,
               requiredSkills, preferredSkills, hardRequirements }
   ↓  scoreJob(job, analysis, context)
JobMatch     { score, dimensions[], penalties[], explanation, ... }
```

Analysis is candidate-independent so it can be cached with the job and reused
whenever the profile or weights change.

## Dimensions

| Dimension                     | Weight | What it measures                                      |
| ----------------------------- | -----: | ----------------------------------------------------- |
| Role / title similarity       |     15 | Title → role family, weighted by fit to the candidate |
| Required skill overlap        |     20 | Skills in a requirements section                      |
| Preferred skill overlap       |     10 | Skills under "nice to have"                           |
| Experience & responsibility   |     15 | Years asked vs held, plus seniority alignment         |
| Backend / system architecture |     10 | Coverage of the posting's backend signals             |
| AI / automation relevance     |     10 | Coverage of the posting's AI/automation signals       |
| Location & work arrangement   |      5 | Remote-US or a target metro                           |
| Compensation                  |      5 | Published range vs configured target                  |
| Recency                       |      5 | Days since posting                                    |
| Industry & context fit        |      5 | Ownership-heavy vs legacy signals, stack overlap      |

Weights are configurable in Settings and need not total 100.

### Applicable dimensions only

A posting with no AI content gives the AI dimension nothing to measure. Rather
than scoring it zero, the dimension is marked **inapplicable** and dropped from
the denominator. Without this a flawless backend match was capped at 90, because
10 points were unreachable. The UI shows these as "not applicable to this
posting" rather than a bar at zero.

### Graded skill credit

Skill matching is not binary:

| Evidence                                        | Credit |
| ----------------------------------------------- | -----: |
| Demonstrated on the resume                      |   100% |
| Familiar                                        |    85% |
| Satisfied by a related skill (NestJS → Node.js) |    70% |
| Exposure only                                   |    40% |

This is why the profile's `confidence` field matters: flat matching would treat
"listed AWS once" and "shipped production Node services" as identical.

A posting that names **no** required skills scores 0.5 — neutral. A vague posting
should neither gain nor lose against a specific one.

## Penalties

Penalties are subtracted from the normalised 0–100 score, so their magnitudes are
directly in points. They exist for gates a weighted average would wash out.

| Code                       |  Points | When                                          |
| -------------------------- | ------: | --------------------------------------------- |
| `clearance_required`       | 45 / 32 | Active TS·TS/SCI / lower clearance, not held  |
| `excluded_company`         |      40 | Company on the exclusion list                 |
| `outside_us`               |      35 | Every location is outside the US              |
| `advanced_degree_required` |      30 | Master's/PhD required and not held            |
| `experience_far_gap`       |      28 | 7+ years beyond the profile                   |
| `seniority_far_above`      |      25 | Principal or Director scope                   |
| `excluded_term`            |      25 | Search profile excludes a term in the posting |
| `onsite_outside_targets`   |      18 | Mandatory onsite outside every target metro   |
| `people_management`        |      15 | Primarily a people-management role            |
| `experience_gap`           |      14 | 4–6 years beyond the profile                  |
| `degree_required`          |      12 | Bachelor's required and not held              |
| `salary_far_below`         |      12 | Range tops out under 70% of the minimum       |
| `staff_scope`              |       8 | Staff-level scope                             |
| `clearance_obtainable`     |       6 | Clearance needed but sponsorship offered      |

Two of these came directly from a live scan. Before `outside_us` existed, roles in
Italy, LATAM, and Saudi Arabia held the top five slots — a 5-point location
dimension is nowhere near enough for a job the candidate cannot take.

## Hard requirement detection

The point is _distinguishing_, not rejecting.

**Degree** — five states, because they mean very different things to a candidate
without one:

| State                      | Example                                   | Penalty |
| -------------------------- | ----------------------------------------- | ------- |
| `none`                     | no mention                                | —       |
| `preferred`                | "Bachelor's preferred"                    | none    |
| `or_equivalent_experience` | "Bachelor's **or equivalent experience**" | none    |
| `required`                 | "Bachelor's degree is required"           | 12      |
| `advanced_required`        | "PhD required"                            | 30      |

When a posting says both, the softer reading wins — that is how a recruiter reads
it too. "No degree required" is recognised explicitly, even though it names no
credential.

**Clearance** — separates "must currently hold" from "able to obtain". A posting
that will sponsor is worth applying to; one demanding an active TS/SCI is not.
An explicit "must currently hold" anywhere overrides softer phrasing elsewhere.

**Years** — the _lowest_ credible minimum wins. Postings list "5+ years
engineering" alongside "3+ years with Kubernetes"; the headline requirement that
actually gates an application is the smaller, broader one. Sentences about
vacation, tenure, or company age are excluded.

**Seniority** — title first, corroborated by years and leadership language. A
"Senior" title asking 3 years is really mid-level; a level-less title asking 10
years and org-wide influence is really staff. Senior roles are _not_ discarded.

## Requirement sections

Descriptions are split into required / preferred / other by heading, so
"Kubernetes" under **Bonus points** is not scored as a hard gap. Inline
"X is a plus" bullets move to preferred even inside a requirements block, which
is how most postings are actually written. Benefits and EEO sections are excluded
so a stray "AWS credits" perk never registers as a requirement.

## Explanations

A score is never shown without its reasons:

```
FIT: 85/100   Strong Match
Platform Engineer · Senior level · 2+ yrs asked

Strong matches
+ Matches platform engineer via "platform engineer"
+ LLM APIs  + PostgreSQL  + TypeScript  + US-remote, matching the remote target

Partial matches
~ AWS (exposure only)
~ AI Agents (via LLM APIs)
~ Kubernetes not demonstrated

Risks
− 2+ years preferred
```

## Salary parsing

Most providers publish no structured compensation — Lever buries the US range in
prose — so text parsing recovers a large share of figures. Everything is
bounds-checked, and the source sentence is kept so a wrong parse is visible.

Three guards, all added after real mis-parses in a live scan:

- **Company-scale money is excluded.** "Our last valuation was $11B" was being
  read as an $11/hr wage. Sentences about funding, valuation, ARR, revenue,
  payment volume, or customer savings are discarded.
- **A lone figure needs real pay language.** A single dollar amount is only
  trusted in a sentence that unambiguously discusses pay.
- **Foreign currency is not dollars.** A DKK 750,000–1,250,000 range was scoring
  as $1.25M. Non-USD figures are still displayed as published, but are scored as
  if unknown rather than compared to a USD target.

## Role families

29 families with phrase patterns and exclusions. Longer, more specific phrases
win, so "Backend Software Engineer" resolves to `backend_engineer`. Where one
family's matched phrase contains another's, the more specific survives — "ERP
Implementation Consultant" is an ERP role, not a generic implementation one.
Ranking then uses `strength × affinity`, so an exact "QA Engineer" hit does not
outrank a slightly weaker "Backend Engineer" hit on the same title.

A disqualification list (recruiter, nurse, account executive, mechanical
engineer, intern, …) forces `other` and a zero role score, which keeps
non-technical postings from broad company boards out of the queue.

## Locations and metros

Metros carry a suburb list because employers post onsite roles as "Dublin, OH" or
"Cary, NC", never as the metro name — those are exactly the postings a relocation
search must not miss. Same-named cities in the wrong state do not match
(Columbus, GA is not the Ohio metro).

Two parsing details earned their tests from live data: Greenhouse publishes
multi-location roles as `US-Remote, US-San Francisco, US-Chicago`, where commas
delimit rather than separate city from state; and it serves `N/A`, which a naive
slash-split turns into a location called "N".

## Remote classification

Priority: the provider's own field, then location strings, then the description —
and only its first 4,000 characters. Job ads mention "remote" in benefits
boilerplate constantly, and trusting that floods a remote filter with onsite
roles.

## Tiers

| Tier          | Score |
| ------------- | ----- |
| Excellent     | 85+   |
| Strong        | 70–84 |
| Possible      | 55–69 |
| Deprioritized | < 55  |

## Posting freshness

Separate from fit, and deliberately not folded into the score.

A job board's posting date is a claim the publisher controls. JobOS records when
_it_ first saw each posting, which lets it say something the publisher's date
cannot: how long the role has actually been on the market.

`assessFreshness` starts at full confidence and deducts for each observation
that contradicts it:

| Signal                     | Deduction   | What it means                                       |
| -------------------------- | ----------- | --------------------------------------------------- |
| Reposted                   | 12, +7 each | The same role has appeared before                   |
| Description unchanged      | 10          | ≥92% identical to the previous posting              |
| Regular cadence            | 16          | Reposted on a rhythm — a standing listing           |
| Closed then relisted       | 8           | The earlier close was not a hire                    |
| Continuously open          | 20          | Listed 150+ days without closing                    |
| Claimed date is optimistic | 14          | The stated date is 21+ days newer than the evidence |

Similarity is Jaccard overlap of word **trigrams**, not single words. Two
different roles at one company share most of their vocabulary — the benefits,
the company blurb, the equal-opportunity paragraph — and look near-identical on
a bag-of-words measure. Word order is what separates a genuine repost from a
similar-but-different role.

Thresholds are deliberately conservative in one direction: wrongly telling
someone a real opening is a ghost listing could cost them a job, while missing
one repost costs an hour. So a repost is only called when the observed history
genuinely contradicts the claim, and the result is always a labelled signal with
its reasoning attached — never a filter.
