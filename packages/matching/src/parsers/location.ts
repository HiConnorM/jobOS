import type { MetroArea, ParsedLocation } from '@jobos/shared';

const US_STATES: Record<string, string> = {
  alabama: 'AL',
  alaska: 'AK',
  arizona: 'AZ',
  arkansas: 'AR',
  california: 'CA',
  colorado: 'CO',
  connecticut: 'CT',
  delaware: 'DE',
  florida: 'FL',
  georgia: 'GA',
  hawaii: 'HI',
  idaho: 'ID',
  illinois: 'IL',
  indiana: 'IN',
  iowa: 'IA',
  kansas: 'KS',
  kentucky: 'KY',
  louisiana: 'LA',
  maine: 'ME',
  maryland: 'MD',
  massachusetts: 'MA',
  michigan: 'MI',
  minnesota: 'MN',
  mississippi: 'MS',
  missouri: 'MO',
  montana: 'MT',
  nebraska: 'NE',
  nevada: 'NV',
  'new hampshire': 'NH',
  'new jersey': 'NJ',
  'new mexico': 'NM',
  'new york': 'NY',
  'north carolina': 'NC',
  'north dakota': 'ND',
  ohio: 'OH',
  oklahoma: 'OK',
  oregon: 'OR',
  pennsylvania: 'PA',
  'rhode island': 'RI',
  'south carolina': 'SC',
  'south dakota': 'SD',
  tennessee: 'TN',
  texas: 'TX',
  utah: 'UT',
  vermont: 'VT',
  virginia: 'VA',
  washington: 'WA',
  'west virginia': 'WV',
  wisconsin: 'WI',
  wyoming: 'WY',
  'district of columbia': 'DC',
  'washington dc': 'DC',
  'washington d.c.': 'DC',
};

const STATE_CODES = new Set(Object.values(US_STATES));

/**
 * Country and city names that mark a location as outside the US.
 *
 * Deliberately broad: a missing entry means a foreign job is treated as
 * domestic and can top the queue, which is exactly what happened with
 * "Remote (Italy)" before this list was widened. False positives are cheap
 * (a US city is never on this list); false negatives are not.
 */
const NON_US_HINTS = [
  // Regions. "Americas" and "North America" are deliberately absent — both
  // include the US, so flagging them would hide jobs the candidate can take.
  'emea',
  'apac',
  'latam',
  'anz',
  'benelux',
  'nordics',
  'dach',
  'europe',
  'european union',
  'asia',
  'asia pacific',
  'southeast asia',
  'middle east',
  'africa',
  'north africa',
  'sub-saharan',
  'oceania',
  'caribbean',
  'south america',
  'central america',
  // Americas (non-US)
  'canada',
  'toronto',
  'vancouver',
  'montreal',
  'ottawa',
  'calgary',
  'edmonton',
  'waterloo',
  'ontario',
  'quebec',
  'british columbia',
  'alberta',
  'mexico',
  'mexico city',
  'guadalajara',
  'monterrey',
  'brazil',
  'sao paulo',
  'são paulo',
  'rio de janeiro',
  'belo horizonte',
  'argentina',
  'buenos aires',
  'chile',
  'santiago',
  'colombia',
  'bogota',
  'bogotá',
  'medellin',
  'peru',
  'lima',
  'uruguay',
  'montevideo',
  'costa rica',
  'panama',
  'ecuador',
  'guatemala',
  // United Kingdom & Ireland
  'united kingdom',
  'england',
  'scotland',
  'wales',
  'northern ireland',
  'britain',
  'london',
  'manchester',
  'edinburgh',
  'glasgow',
  'bristol',
  'cambridge uk',
  'leeds',
  'belfast',
  'ireland',
  'dublin',
  'cork',
  // Western Europe
  'germany',
  'berlin',
  'munich',
  'münchen',
  'hamburg',
  'frankfurt',
  'cologne',
  'stuttgart',
  'france',
  'paris',
  'lyon',
  'toulouse',
  'marseille',
  'bordeaux',
  'nantes',
  'spain',
  'madrid',
  'barcelona',
  'valencia',
  'seville',
  'malaga',
  'italy',
  'milan',
  'milano',
  'rome',
  'roma',
  'turin',
  'bologna',
  'naples',
  'florence',
  'portugal',
  'lisbon',
  'lisboa',
  'porto',
  'netherlands',
  'amsterdam',
  'rotterdam',
  'utrecht',
  'eindhoven',
  'the hague',
  'belgium',
  'brussels',
  'antwerp',
  'ghent',
  'switzerland',
  'zurich',
  'zürich',
  'geneva',
  'lausanne',
  'basel',
  'austria',
  'vienna',
  'wien',
  'graz',
  'luxembourg',
  'monaco',
  'malta',
  'cyprus',
  'greece',
  'athens',
  // Nordics
  'sweden',
  'stockholm',
  'gothenburg',
  'malmo',
  'malmö',
  'norway',
  'oslo',
  'bergen',
  'denmark',
  'copenhagen',
  'københavn',
  'aarhus',
  'finland',
  'helsinki',
  'espoo',
  'tampere',
  'iceland',
  'reykjavik',
  // Central & Eastern Europe
  'poland',
  'warsaw',
  'warszawa',
  'krakow',
  'kraków',
  'wroclaw',
  'gdansk',
  'poznan',
  'czech republic',
  'czechia',
  'prague',
  'praha',
  'brno',
  'slovakia',
  'bratislava',
  'hungary',
  'budapest',
  'romania',
  'bucharest',
  'cluj',
  'timisoara',
  'bulgaria',
  'sofia',
  'serbia',
  'belgrade',
  'croatia',
  'zagreb',
  'slovenia',
  'ljubljana',
  'ukraine',
  'kyiv',
  'kiev',
  'lviv',
  'estonia',
  'tallinn',
  'latvia',
  'riga',
  'lithuania',
  'vilnius',
  'belarus',
  'minsk',
  'moldova',
  'armenia',
  'georgia tbilisi',
  // Middle East & Africa
  'israel',
  'tel aviv',
  'jerusalem',
  'haifa',
  'uae',
  'united arab emirates',
  'dubai',
  'abu dhabi',
  'saudi arabia',
  'riyadh',
  'jeddah',
  'qatar',
  'doha',
  'kuwait',
  'bahrain',
  'oman',
  'turkey',
  'istanbul',
  'ankara',
  'turkiye',
  'türkiye',
  'egypt',
  'cairo',
  'morocco',
  'casablanca',
  'tunisia',
  'nigeria',
  'lagos',
  'abuja',
  'kenya',
  'nairobi',
  'ghana',
  'accra',
  'south africa',
  'johannesburg',
  'cape town',
  'durban',
  // Asia
  'india',
  'bangalore',
  'bengaluru',
  'hyderabad',
  'mumbai',
  'pune',
  'delhi',
  'gurgaon',
  'gurugram',
  'noida',
  'chennai',
  'kolkata',
  'ahmedabad',
  'pakistan',
  'karachi',
  'lahore',
  'bangladesh',
  'dhaka',
  'sri lanka',
  'colombo',
  'nepal',
  'china',
  'beijing',
  'shanghai',
  'shenzhen',
  'guangzhou',
  'hangzhou',
  'hong kong',
  'taiwan',
  'taipei',
  'macau',
  'japan',
  'tokyo',
  'osaka',
  'kyoto',
  'yokohama',
  'south korea',
  'korea',
  'seoul',
  'busan',
  'singapore',
  'malaysia',
  'kuala lumpur',
  'penang',
  'indonesia',
  'jakarta',
  'bali',
  'thailand',
  'bangkok',
  'chiang mai',
  'vietnam',
  'hanoi',
  'ho chi minh',
  'saigon',
  'philippines',
  'manila',
  'cebu',
  'cambodia',
  'myanmar',
  'kazakhstan',
  'uzbekistan',
  // Oceania
  'australia',
  'sydney',
  'melbourne',
  'brisbane',
  'perth',
  'adelaide',
  'canberra',
  'new zealand',
  'auckland',
  'wellington',
  'christchurch',
];

const REMOTE_TOKENS = /\b(remote|work from home|wfh|distributed|anywhere|virtual|home[- ]based)\b/i;

function cleanSegment(input: string): string {
  return input
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;|/-]+|[\s,;|/-]+$/g, '')
    .trim();
}

/** A country-prefixed segment such as "US-Remote" or "USA-San Francisco". */
const COUNTRY_PREFIX_RE = /^(US|USA|CA|CAN|UK|GB|DE|FR|IN|AU|JP|BR|MX|NL|IE|SG)-\s*/i;

const STATE_NAMES = new Set(Object.keys(US_STATES));

/**
 * Decide whether a comma-separated string is one "City, ST" location or a list
 * of several. Greenhouse in particular publishes multi-location roles as
 * "US-Remote, US-San Francisco, US-Chicago", and treating that as a single
 * location loses every city but the first.
 */
function isCommaSeparatedList(raw: string): boolean {
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) return false;

  // Country-prefixed segments are unambiguously a list.
  if (parts.some((p) => COUNTRY_PREFIX_RE.test(p))) return true;

  // "City, ST" and "City, State" are a single location, not a list.
  const looksLikeStateSuffix = (p: string) =>
    (p.length === 2 && STATE_CODES.has(p.toUpperCase())) ||
    STATE_NAMES.has(p.toLowerCase()) ||
    /^(usa?|united states|canada|remote)$/i.test(p);

  // With three or more parts and no state-like suffix anywhere, it is a list.
  if (parts.length >= 3 && !parts.some(looksLikeStateSuffix)) return true;

  return false;
}

const STRONG_SEPARATORS = /\s*(?:;|\||\bor\b|\band\b|\/(?![a-z]{2}\b))\s*/i;

/**
 * Split a raw location string into individually-parseable segments.
 *
 * Unambiguous separators are applied first; only then is each segment tested
 * for being a comma-separated list. Doing it in that order matters because a
 * comma means two different things depending on context — the separator inside
 * "Columbus, OH", and the delimiter between "US-Chicago, US-Seattle".
 */
export function splitLocationString(raw: string): string[] {
  if (!raw) return [];

  const segments = raw
    .split(STRONG_SEPARATORS)
    .map(cleanSegment)
    .filter((s) => s.length > 0);

  const out: string[] = [];
  for (const segment of segments) {
    if (isCommaSeparatedList(segment)) {
      out.push(
        ...segment
          .split(',')
          .map(cleanSegment)
          .filter((s) => s.length > 0),
      );
    } else {
      out.push(segment);
    }
  }

  return out.slice(0, 12);
}

/**
 * Parse one location string into structured parts.
 *
 * Deliberately conservative: an unrecognised string yields nulls rather than a
 * guess, because a wrong city silently mis-scores the location dimension and
 * can hide a genuinely local job.
 */
export function parseLocation(raw: string, metros: MetroArea[] = []): ParsedLocation {
  const original = cleanSegment(raw);
  // "US-Remote" carries its country in a prefix; strip it so the rest parses
  // normally, and remember what it said.
  const prefixMatch = COUNTRY_PREFIX_RE.exec(original);
  const prefixCountry = prefixMatch
    ? /^(US|USA)$/i.test(prefixMatch[1]!)
      ? 'US'
      : 'non-US'
    : null;
  const cleaned = prefixMatch ? cleanSegment(original.replace(COUNTRY_PREFIX_RE, '')) : original;
  const lower = cleaned.toLowerCase();
  const isRemote = REMOTE_TOKENS.test(lower);

  const result: ParsedLocation = {
    raw: original,
    city: null,
    state: null,
    stateCode: null,
    country: null,
    isRemote,
    metroId: null,
  };

  const foreign = NON_US_HINTS.find((hint) => new RegExp(`\\b${escapeRe(hint)}\\b`).test(lower));
  if (foreign) {
    result.country = 'non-US';
  }
  if (prefixCountry) result.country = prefixCountry;

  // "City, ST" / "City, State" / "City, ST, USA"
  const parts = cleaned
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const partLower = part.toLowerCase().replace(/\.$/, '');
    if (STATE_CODES.has(part.toUpperCase()) && part.length === 2) {
      result.stateCode = part.toUpperCase();
      const prior = parts[i - 1];
      if (prior && !REMOTE_TOKENS.test(prior)) result.city = stripParens(prior);
      break;
    }
    const code = US_STATES[partLower];
    if (code) {
      result.stateCode = code;
      result.state = part;
      const prior = parts[i - 1];
      if (prior && !REMOTE_TOKENS.test(prior)) result.city = stripParens(prior);
      break;
    }
  }

  // "Remote (US)" / "Remote - United States" — country without a city.
  if (
    !result.stateCode &&
    /\b(us|usa|u\.s\.|united states|nationwide|anywhere in the us)\b/i.test(lower)
  ) {
    result.country = 'US';
  }
  if (result.stateCode) result.country = 'US';

  if (!result.city && parts.length === 1 && !isRemote && !foreign) {
    const single = stripParens(parts[0]!);
    // A lone token is only treated as a city when it is not a bare state name.
    if (single && !US_STATES[single.toLowerCase()] && single.length > 2) result.city = single;
  }

  result.metroId = matchMetro(result, metros);
  return result;
}

function stripParens(input: string): string {
  return cleanSegment(input.replace(/\([^)]*\)/g, ''));
}

function escapeRe(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Resolve a parsed location to a configured metro.
 *
 * Suburb matching is what makes relocation search actually work: employers post
 * onsite roles as "Dublin, OH" or "Cary, NC", never as the metro name.
 */
export function matchMetro(location: ParsedLocation, metros: MetroArea[]): string | null {
  if (metros.length === 0) return null;
  const city = location.city?.toLowerCase().trim();
  const rawLower = location.raw.toLowerCase();

  for (const metro of metros) {
    const stateMatches = !location.stateCode || location.stateCode === metro.stateCode;
    const metroNames = metro.name.split('/').map((n) => n.trim().toLowerCase());

    if (city) {
      if (metroNames.includes(city) && stateMatches) return metro.id;
      const suburbHit = metro.suburbs.some((s) => normalizeCity(s) === normalizeCity(city));
      if (suburbHit) return metro.id;
    }

    // Fall back to substring search on the raw string for formats the
    // structured parse did not handle ("Greater Columbus Area").
    if (metroNames.some((n) => n.length > 3 && rawLower.includes(n)) && stateMatches)
      return metro.id;
    const rawSuburb = metro.suburbs.find((s) => s.length > 3 && rawLower.includes(s.toLowerCase()));
    if (rawSuburb) return metro.id;
  }
  return null;
}

/** Strip a trailing state code so "Kansas City KS" matches the "Kansas City" suburb entry. */
function normalizeCity(input: string): string {
  return input
    .toLowerCase()
    .replace(/\s+[a-z]{2}$/i, (m) => (STATE_CODES.has(m.trim().toUpperCase()) ? '' : m))
    .replace(/[.'']/g, '')
    .replace(/\bsaint\b/g, 'st')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Values that mean "no location given". Providers use these freely, and
 * without this check "N/A" is split on its slash into a location called "N".
 */
const PLACEHOLDER_LOCATION =
  /^(?:n\s*\/?\s*a|na|tbd|tba|-+|—+|none|null|undefined|unspecified|unknown|various|multiple(?:\s+locations?)?|anywhere|flexible|any|other|not\s+applicable)$/i;

export function isPlaceholderLocation(raw: string): boolean {
  return PLACEHOLDER_LOCATION.test(raw.trim());
}

export function parseLocations(raw: string | null, metros: MetroArea[] = []): ParsedLocation[] {
  if (!raw || isPlaceholderLocation(raw)) return [];
  const segments = splitLocationString(raw).filter((segment) => !isPlaceholderLocation(segment));
  const seen = new Set<string>();
  const out: ParsedLocation[] = [];
  for (const segment of segments) {
    const parsed = parseLocation(segment, metros);
    const key = `${parsed.city ?? ''}|${parsed.stateCode ?? ''}|${parsed.isRemote}|${parsed.raw}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(parsed);
  }
  return out;
}

/** A short label for tables: "Columbus, OH", "Remote (US)", "3 locations". */
export function formatLocationLabel(locations: ParsedLocation[]): string {
  if (locations.length === 0) return '—';
  const primary = locations[0]!;
  const label = describeLocation(primary);
  if (locations.length === 1) return label;
  return `${label} +${locations.length - 1}`;
}

export function describeLocation(location: ParsedLocation): string {
  if (location.city && location.stateCode) return `${location.city}, ${location.stateCode}`;
  if (location.isRemote) {
    if (location.country === 'US') return 'Remote (US)';
    if (location.country === 'non-US') return `Remote (${location.raw})`;
    return 'Remote';
  }
  if (location.city) return location.city;
  return location.raw || '—';
}

export function isUnitedStates(location: ParsedLocation): boolean {
  if (location.country === 'non-US') return false;
  if (location.stateCode) return true;
  if (location.country === 'US') return true;
  return location.country === null;
}
