import { describe, expect, it } from 'vitest';
import { DEFAULT_METRO_AREAS } from '@jobos/shared';
import {
  describeLocation,
  formatLocationLabel,
  isUnitedStates,
  parseLocation,
  parseLocations,
  splitLocationString,
} from './location.js';

const metros = DEFAULT_METRO_AREAS;

describe('parseLocation', () => {
  it('parses "City, ST"', () => {
    const result = parseLocation('Columbus, OH', metros);
    expect(result.city).toBe('Columbus');
    expect(result.stateCode).toBe('OH');
    expect(result.country).toBe('US');
    expect(result.isRemote).toBe(false);
  });

  it('parses a spelled-out state name', () => {
    const result = parseLocation('Des Moines, Iowa', metros);
    expect(result.city).toBe('Des Moines');
    expect(result.stateCode).toBe('IA');
  });

  it('parses "City, ST, USA"', () => {
    const result = parseLocation('Raleigh, NC, USA', metros);
    expect(result.city).toBe('Raleigh');
    expect(result.stateCode).toBe('NC');
  });

  it('flags remote strings', () => {
    const result = parseLocation('Remote (US)', metros);
    expect(result.isRemote).toBe(true);
    expect(result.country).toBe('US');
  });

  it('flags remote without dropping a stated state', () => {
    const result = parseLocation('Remote - Columbus, OH', metros);
    expect(result.isRemote).toBe(true);
    expect(result.stateCode).toBe('OH');
  });

  it('marks non-US locations as foreign', () => {
    expect(parseLocation('Toronto, Canada', metros).country).toBe('non-US');
    expect(parseLocation('Remote (Canada)', metros).country).toBe('non-US');
    expect(parseLocation('Bengaluru, India', metros).country).toBe('non-US');
  });

  it('recognises the countries a live scan actually surfaced', () => {
    // Each of these appeared in a real scan; missing any one of them let a
    // job the candidate cannot take reach the top of the queue.
    for (const raw of [
      'Remote (Italy)',
      'Saudi Arabia',
      'Remote - LATAM',
      'Denmark',
      'Germany',
      'Remote (Poland)',
      'Tel Aviv',
      'Singapore',
      'Sydney, Australia',
      'Tokyo',
      'Mexico City',
      'São Paulo',
      'Amsterdam',
      'Zurich',
      'Seoul',
      'Dubai',
    ]) {
      expect(parseLocation(raw, metros).country, raw).toBe('non-US');
    }
  });

  it('flags bare region names that exclude the US', () => {
    for (const raw of ['Asia', 'EMEA', 'APAC', 'LATAM', 'Europe', 'Southeast Asia']) {
      expect(parseLocation(raw, metros).country, raw).toBe('non-US');
    }
  });

  it('does not flag regions that include the US', () => {
    // A job open to "Americas" or "North America" is available to the candidate.
    for (const raw of ['Americas', 'North America', 'Global', 'Worldwide']) {
      expect(parseLocation(raw, metros).country, raw).not.toBe('non-US');
    }
  });

  it('does not mistake a US location for a foreign one', () => {
    for (const raw of [
      'Columbus, OH',
      'Remote (US)',
      'Austin, TX',
      'New York, NY',
      'Kansas City, MO',
      'Phoenix, AZ',
      'Salt Lake City, UT',
    ]) {
      expect(parseLocation(raw, metros).country, raw).not.toBe('non-US');
    }
  });

  it('strips parenthetical noise from a city', () => {
    const result = parseLocation('New York (HQ), NY', metros);
    expect(result.city).toBe('New York');
  });

  it('does not invent a city from an unrecognised string', () => {
    const result = parseLocation('Multiple Locations', metros);
    expect(result.stateCode).toBeNull();
  });
});

describe('metro matching', () => {
  it('matches a metro by its own name', () => {
    expect(parseLocation('Columbus, OH', metros).metroId).toBe('columbus-oh');
  });

  it('matches suburbs to their metro — the case relocation search depends on', () => {
    expect(parseLocation('Dublin, OH', metros).metroId).toBe('columbus-oh');
    expect(parseLocation('Cary, NC', metros).metroId).toBe('raleigh-nc');
    expect(parseLocation('Overland Park, KS', metros).metroId).toBe('kansas-city-mo');
    expect(parseLocation('Bentonville, AR', metros).metroId).toBe('northwest-ar');
    expect(parseLocation('Ann Arbor, MI', metros).metroId).toBe('detroit-mi');
    expect(parseLocation('Oak Ridge, TN', metros).metroId).toBe('knoxville-tn');
  });

  it('matches a "Greater X Area" phrasing', () => {
    expect(parseLocation('Greater Columbus Area', metros).metroId).toBe('columbus-oh');
  });

  it('handles Saint/St. variants', () => {
    expect(parseLocation('Saint Paul, MN', metros).metroId).toBe('minneapolis-mn');
  });

  it('does not match a city outside the configured metros', () => {
    expect(parseLocation('San Francisco, CA', metros).metroId).toBeNull();
  });

  it('does not match a same-named city in the wrong state', () => {
    // Columbus, GA is not the Ohio metro.
    expect(parseLocation('Columbus, GA', metros).metroId).toBeNull();
  });
});

describe('splitLocationString', () => {
  it('splits multi-location strings', () => {
    expect(splitLocationString('Columbus, OH; Remote (US)')).toEqual([
      'Columbus, OH',
      'Remote (US)',
    ]);
    expect(splitLocationString('Austin, TX | Denver, CO')).toEqual(['Austin, TX', 'Denver, CO']);
  });

  it('does not split a state abbreviation joined by a slash', () => {
    expect(splitLocationString('Kansas City, MO/KS')).toEqual(['Kansas City, MO/KS']);
  });

  it('keeps "City, ST" as a single location', () => {
    expect(splitLocationString('Columbus, OH')).toEqual(['Columbus, OH']);
    expect(splitLocationString('Des Moines, Iowa')).toEqual(['Des Moines, Iowa']);
  });

  it('splits the country-prefixed comma lists Greenhouse publishes', () => {
    expect(splitLocationString('US-Remote, US-San Francisco, US-Chicago, US-Columbus')).toEqual([
      'US-Remote',
      'US-San Francisco',
      'US-Chicago',
      'US-Columbus',
    ]);
  });

  it('applies strong separators before considering commas', () => {
    expect(splitLocationString('Columbus, OH; Austin, TX')).toEqual(['Columbus, OH', 'Austin, TX']);
  });
});

describe('country-prefixed locations', () => {
  it('resolves a prefixed city to its metro', () => {
    const parsed = parseLocation('US-Columbus', metros);
    expect(parsed.city).toBe('Columbus');
    expect(parsed.country).toBe('US');
    expect(parsed.metroId).toBe('columbus-oh');
  });

  it('reads a prefixed remote marker as US remote', () => {
    const parsed = parseLocation('US-Remote', metros);
    expect(parsed.isRemote).toBe(true);
    expect(parsed.country).toBe('US');
  });

  it('preserves the original string for display', () => {
    expect(parseLocation('US-Chicago', metros).raw).toBe('US-Chicago');
  });
});

describe('parseLocations', () => {
  it('parses and de-duplicates multiple segments', () => {
    const results = parseLocations('Columbus, OH; Columbus, OH; Remote (US)', metros);
    expect(results).toHaveLength(2);
  });

  it('returns an empty array for null input', () => {
    expect(parseLocations(null, metros)).toEqual([]);
  });

  it('treats placeholder values as no location at all', () => {
    // Greenhouse serves "N/A", which the slash-splitter turned into a
    // location called "N".
    for (const raw of [
      'N/A',
      'n/a',
      'TBD',
      '-',
      '--',
      'Various',
      'Multiple Locations',
      'Unspecified',
      'Anywhere',
    ]) {
      expect(parseLocations(raw, metros), raw).toEqual([]);
    }
  });

  it('still parses a real location that merely contains a slash', () => {
    expect(parseLocations('Kansas City, MO/KS', metros)).toHaveLength(1);
  });
});

describe('formatting', () => {
  it('describes concrete and remote locations', () => {
    expect(describeLocation(parseLocation('Columbus, OH', metros))).toBe('Columbus, OH');
    expect(describeLocation(parseLocation('Remote (US)', metros))).toBe('Remote (US)');
  });

  it('summarises multiple locations with a count', () => {
    const locations = parseLocations('Columbus, OH; Austin, TX; Denver, CO', metros);
    expect(formatLocationLabel(locations)).toBe('Columbus, OH +2');
  });

  it('renders an em dash when there is nothing to show', () => {
    expect(formatLocationLabel([])).toBe('—');
  });
});

describe('isUnitedStates', () => {
  it('accepts US locations and rejects foreign ones', () => {
    expect(isUnitedStates(parseLocation('Columbus, OH', metros))).toBe(true);
    expect(isUnitedStates(parseLocation('Remote (US)', metros))).toBe(true);
    expect(isUnitedStates(parseLocation('London, United Kingdom', metros))).toBe(false);
  });
});
