import type { SalaryInfo, SalaryPeriod } from '@jobos/shared';

/** Hours/weeks/months per year used to normalise a period to an annual figure. */
const ANNUALIZE: Record<Exclude<SalaryPeriod, 'unknown'>, number> = {
  year: 1,
  month: 12,
  week: 52,
  day: 260,
  hour: 2080,
};

export function annualize(value: number, period: SalaryPeriod): number | null {
  if (period === 'unknown') return null;
  return Math.round(value * ANNUALIZE[period]);
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  $: 'USD',
  '£': 'GBP',
  '€': 'EUR',
  '₹': 'INR',
  C$: 'CAD',
  A$: 'AUD',
};

/**
 * Turn a raw number token into a value, expanding K/M suffixes.
 * "211.4K" → 211400, "1.2M" → 1200000, "120,000" → 120000.
 */
function parseAmount(raw: string): number | null {
  const cleaned = raw.replace(/[,\s]/g, '');
  const m = /^(\d+(?:\.\d+)?)\s*([kKmMbB])?$/.exec(cleaned);
  if (!m) return null;
  const base = Number.parseFloat(m[1]!);
  if (!Number.isFinite(base)) return null;
  const suffix = m[2]?.toLowerCase();
  if (suffix === 'k') return Math.round(base * 1000);
  if (suffix === 'm') return Math.round(base * 1_000_000);
  // Billions are never a salary; returning the real magnitude lets the
  // plausibility check reject it instead of silently dropping the suffix.
  if (suffix === 'b') return Math.round(base * 1_000_000_000);
  return Math.round(base);
}

function detectPeriod(context: string, values: number[]): SalaryPeriod {
  const lower = context.toLowerCase();
  if (/\b(?:per|an?|\/)\s*(?:hour|hr)\b|\bhourly\b|\/\s*hr\b|\bper hour\b/.test(lower))
    return 'hour';
  if (/\b(?:per|an?|\/)\s*(?:month|mo)\b|\bmonthly\b|\/\s*mo\b/.test(lower)) return 'month';
  if (/\b(?:per|an?|\/)\s*week\b|\bweekly\b|\/\s*wk\b/.test(lower)) return 'week';
  if (/\b(?:per|an?|\/)\s*day\b|\bdaily\b|\bper diem\b/.test(lower)) return 'day';
  if (
    /\b(?:per|an?|\/)\s*(?:year|annum|yr)\b|\bannual(?:ly|ized)?\b|\byearly\b|\bbase salary\b|\/\s*yr\b/.test(
      lower,
    )
  )
    return 'year';

  // No explicit period: infer from magnitude. Sub-$1000 figures in a comp
  // context are hourly rates; anything above is an annual salary.
  const max = Math.max(...values);
  if (max > 0 && max < 1000) return 'hour';
  if (max >= 1000) return 'year';
  return 'unknown';
}

/**
 * ISO codes worth recognising. An unrecognised foreign salary read as USD is
 * actively harmful — a 1,250,000 DKK range scored as $1.25M would rank a
 * Danish job above every US one.
 */
const ISO_CURRENCY =
  /\b(USD|CAD|EUR|GBP|AUD|NZD|INR|MXN|BRL|SGD|JPY|CHF|SEK|NOK|DKK|PLN|CZK|HUF|RON|ILS|ZAR|AED|HKD|CNY|KRW|TRY|THB|PHP|IDR|MYR|VND|CLP|COP|ARS|PEN|UAH)\b/i;

function detectCurrency(text: string): string {
  // An explicit ISO code beats a bare symbol: "DKK 750,000" has no symbol, and
  // "$" in a European posting often still means the local currency.
  const iso = ISO_CURRENCY.exec(text);
  if (iso) return iso[1]!.toUpperCase();

  if (/\bC\$/.test(text)) return 'CAD';
  if (/\bA\$/.test(text)) return 'AUD';
  for (const [symbol, code] of Object.entries(CURRENCY_SYMBOLS)) {
    if (symbol.length === 1 && text.includes(symbol)) return code;
  }
  return 'USD';
}

/** Figures this small or large are not salaries — they are dates, counts, or typos. */
const MIN_PLAUSIBLE_HOURLY = 7;
const MAX_PLAUSIBLE_HOURLY = 500;
const MIN_PLAUSIBLE_ANNUAL = 15_000;
const MAX_PLAUSIBLE_ANNUAL = 2_000_000;

function isPlausible(value: number, period: SalaryPeriod): boolean {
  const annual = annualize(value, period);
  if (annual === null) return false;
  if (period === 'hour') return value >= MIN_PLAUSIBLE_HOURLY && value <= MAX_PLAUSIBLE_HOURLY;
  return annual >= MIN_PLAUSIBLE_ANNUAL && annual <= MAX_PLAUSIBLE_ANNUAL;
}

const NUM = String.raw`\d[\d,\s]*(?:\.\d+)?\s*[kKmMbB]?`;
const CUR = String.raw`(?:\$|£|€|₹|C\$|A\$|USD|CAD|EUR|GBP|DKK|SEK|NOK|CHF|PLN|INR|AUD|NZD|SGD|JPY)`;

/** Ranges: "$120,000 - $150,000", "$120K–$150K", "120000 to 150000 USD". */
const RANGE_RE = new RegExp(
  String.raw`(${CUR})?\s*(${NUM})\s*(?:-|–|—|to|through|up to)\s*(${CUR})?\s*(${NUM})`,
  'gi',
);
/** Single figures: "$150,000 per year", "up to $85/hour", "$120K base". */
const SINGLE_RE = new RegExp(String.raw`(${CUR})\s*(${NUM})`, 'gi');

export interface SalaryParseOptions {
  /** Restrict parsing to text near comp keywords. Off for short, targeted strings. */
  requireSalaryContext?: boolean;
}

/**
 * Extract a salary from free text.
 *
 * Many ATS providers do not expose structured compensation (Lever buries the
 * US pay range in a prose paragraph), so text parsing is the only way to get a
 * figure for a large share of postings. Everything found is bounds-checked, and
 * the surrounding sentence is kept as `raw` so a wrong parse is visible rather
 * than silently mis-ranking a job.
 */
export function parseSalaryFromText(
  text: string,
  options: SalaryParseOptions = {},
): SalaryInfo | null {
  if (!text) return null;
  const { requireSalaryContext = true } = options;

  const candidates = requireSalaryContext ? extractSalaryContexts(text) : [text];
  for (const context of candidates) {
    const parsed = parseOneContext(context);
    if (parsed) return parsed;
  }
  return null;
}

const SALARY_CONTEXT_RE =
  /(salary|compensation|pay range|pay rate|base pay|base salary|annual|hourly|per hour|per year|remuneration|total cash|target cash|wage|\$\s*\d)/i;

/** Unambiguous compensation language, as opposed to any mention of money. */
const STRONG_SALARY_RE =
  /(salary|compensation|pay range|pay rate|base pay|hourly rate|remuneration|total cash|target cash|wage|\bpays?\b|\bcompensated\b|\bOTE\b)/i;

/**
 * Money that describes the company, not the job. Job ads are full of it —
 * funding rounds, valuations, ARR, payment volume, customer savings — and a
 * single one of these read as a salary poisons the ranking.
 */
const COMPANY_SCALE_RE =
  /\b(raised|funding|valuation|valued at|series\s+[a-z]\b|seed round|ARR|revenue|market cap|payment volume|transactions?|process(?:ed|ing)?|assets under management|AUM|GMV|savings?|saved?|spend|budget|contract value|grant|donat|invested|investment|portfolio|acquisition|acquired)\b/i;

/** Pull out the sentences that plausibly discuss pay, in priority order. */
function extractSalaryContexts(text: string): string[] {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const strong: string[] = [];
  const weak: string[] = [];

  for (const sentence of sentences) {
    if (!SALARY_CONTEXT_RE.test(sentence)) continue;
    const isStrong = STRONG_SALARY_RE.test(sentence);
    // Company-scale money is discarded outright unless the sentence also
    // unambiguously discusses pay (e.g. "we raised $50M; salary is $150K").
    if (COMPANY_SCALE_RE.test(sentence) && !isStrong) continue;
    if (isStrong) strong.push(sentence);
    else weak.push(sentence);
  }

  return [...strong, ...weak];
}

function parseOneContext(context: string): SalaryInfo | null {
  RANGE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = RANGE_RE.exec(context)) !== null) {
    const minRaw = match[2]!;
    const maxRaw = match[4]!;
    const hasCurrency = Boolean(match[1] || match[3]);
    const min = parseAmount(minRaw);
    const max = parseAmount(maxRaw);
    if (min === null || max === null || max < min) continue;
    // Without a currency marker, only trust figures that look like real money;
    // otherwise "2020 - 2024" or "5 to 7 years" would parse as a salary range.
    if (!hasCurrency && min < 1000) continue;
    const period = detectPeriod(context, [min, max]);
    if (!isPlausible(min, period) || !isPlausible(max, period)) continue;
    return build(min, max, period, context);
  }

  // A single figure is much weaker evidence than a range, so it is only
  // trusted in a sentence that unambiguously talks about pay.
  if (!STRONG_SALARY_RE.test(context)) return null;

  SINGLE_RE.lastIndex = 0;
  while ((match = SINGLE_RE.exec(context)) !== null) {
    const value = parseAmount(match[2]!);
    if (value === null) continue;
    const period = detectPeriod(context, [value]);
    if (!isPlausible(value, period)) continue;
    const isCeiling = /\bup to\b|\bmaximum\b|\bnot to exceed\b/i.test(context);
    return isCeiling ? build(null, value, period, context) : build(value, null, period, context);
  }
  return null;
}

function build(
  min: number | null,
  max: number | null,
  period: SalaryPeriod,
  context: string,
): SalaryInfo {
  return {
    min,
    max,
    currency: detectCurrency(context),
    period,
    annualMin: min === null ? null : annualize(min, period),
    annualMax: max === null ? null : annualize(max, period),
    raw: context.trim().slice(0, 300),
    source: 'parsed_text',
  };
}

/** Build a SalaryInfo from provider-supplied structured numbers. */
export function buildStructuredSalary(input: {
  min: number | null;
  max: number | null;
  currency?: string | null;
  period: SalaryPeriod;
  raw?: string | null;
}): SalaryInfo | null {
  const { min, max, period } = input;
  if (min === null && max === null) return null;
  if (min !== null && !isPlausible(min, period)) return null;
  if (max !== null && !isPlausible(max, period)) return null;
  return {
    min,
    max,
    currency: input.currency ?? 'USD',
    period,
    annualMin: min === null ? null : annualize(min, period),
    annualMax: max === null ? null : annualize(max, period),
    raw: input.raw ?? null,
    source: 'structured',
  };
}

/** Map a provider's interval string ("1 YEAR", "HOURLY") to a SalaryPeriod. */
export function periodFromInterval(interval: string | null | undefined): SalaryPeriod {
  if (!interval) return 'unknown';
  const v = interval.toLowerCase();
  if (v.includes('hour')) return 'hour';
  if (v.includes('day')) return 'day';
  if (v.includes('week')) return 'week';
  if (v.includes('month')) return 'month';
  if (v.includes('year') || v.includes('annual')) return 'year';
  return 'unknown';
}
