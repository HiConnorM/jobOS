import { describe, expect, it } from 'vitest';
import { DEFAULT_METRO_AREAS } from './metros.js';
import { contentHash, dedupeKey, findDuplicate, normalizeUrl, sourceKey } from './dedupe.js';
import { parseLocations } from '@jobos/matching';

const metros = DEFAULT_METRO_AREAS;

const base = {
  employerName: 'Example Corp',
  title: 'Senior Backend Engineer',
  descriptionText: 'We build distributed systems in TypeScript on Node.js with PostgreSQL.',
  locations: parseLocations('Columbus, OH', metros),
  remoteType: 'onsite' as const,
};

describe('dedupeKey', () => {
  it('is stable for identical postings', () => {
    expect(dedupeKey(base)).toBe(dedupeKey({ ...base }));
  });

  it('ignores level numerals and parenthetical noise in the title', () => {
    expect(dedupeKey({ ...base, title: 'Senior Backend Engineer II (Remote-Friendly)' })).toBe(
      dedupeKey({ ...base, title: 'Senior Backend Engineer' }),
    );
  });

  it('treats different companies as different jobs', () => {
    expect(dedupeKey({ ...base, employerName: 'Other Corp' })).not.toBe(dedupeKey(base));
  });

  it('treats the same title in a different city as a different job', () => {
    const austin = { ...base, locations: parseLocations('Austin, TX', metros) };
    expect(dedupeKey(austin)).not.toBe(dedupeKey(base));
  });

  it('collapses every remote posting to one location bucket', () => {
    const a = {
      ...base,
      remoteType: 'remote' as const,
      locations: parseLocations('Remote (US)', metros),
    };
    const b = {
      ...base,
      remoteType: 'remote' as const,
      locations: parseLocations('Remote - Anywhere', metros),
    };
    expect(dedupeKey(a)).toBe(dedupeKey(b));
  });

  it('distinguishes genuinely different roles at the same company', () => {
    expect(dedupeKey({ ...base, title: 'Frontend Engineer' })).not.toBe(dedupeKey(base));
  });
});

describe('contentHash', () => {
  it('matches for identical descriptions', () => {
    expect(contentHash(base)).toBe(contentHash({ ...base }));
  });

  it('ignores trailing boilerplate once past the fingerprint window', () => {
    // Only the leading substance of a description is hashed, so the EEO and
    // benefits text that differs between listings of the same role does not
    // split them into two jobs.
    const substantial = {
      ...base,
      descriptionText: 'You will design and operate our event pipeline. '.repeat(80),
    };
    const withEeo = {
      ...substantial,
      descriptionText: `${substantial.descriptionText}\n${'Equal opportunity boilerplate. '.repeat(200)}`,
    };
    expect(contentHash(withEeo)).toBe(contentHash(substantial));
  });

  it('differs when the substance of the posting differs', () => {
    expect(
      contentHash({ ...base, descriptionText: 'A completely different role in Python.' }),
    ).not.toBe(contentHash(base));
  });
});

describe('sourceKey', () => {
  it('combines provider and external id', () => {
    expect(sourceKey({ provider: 'ashby', externalId: 'abc-123' })).toBe('ashby:abc-123');
  });
});

describe('normalizeUrl', () => {
  it('strips tracking parameters', () => {
    expect(normalizeUrl('https://jobs.example.com/apply?utm_source=linkedin&gh_src=x')).toBe(
      'https://jobs.example.com/apply',
    );
  });

  it('keeps meaningful query parameters', () => {
    expect(normalizeUrl('https://example.com/jobs?gh_jid=123')).toContain('gh_jid=123');
  });

  it('drops the fragment and a trailing slash', () => {
    expect(normalizeUrl('https://example.com/jobs/#apply')).toBe('https://example.com/jobs');
  });

  it('falls back gracefully on an unparseable value', () => {
    expect(normalizeUrl('not a url/')).toBe('not a url');
  });
});

describe('findDuplicate', () => {
  const existing = [
    {
      id: 1,
      dedupeKey: 'key-a',
      contentHash: 'hash-a',
      applyUrl: 'https://jobs.ashbyhq.com/example/1/application',
      provider: 'ashby',
      externalId: 'ext-1',
    },
    {
      id: 2,
      dedupeKey: 'key-b',
      contentHash: 'hash-b',
      applyUrl: 'https://jobs.lever.co/example/2/apply',
      provider: 'lever',
      externalId: 'ext-2',
    },
  ];

  it('matches on provider and external id first', () => {
    const hit = findDuplicate(
      {
        dedupeKey: 'different',
        contentHash: 'different',
        applyUrl: 'https://x',
        provider: 'ashby',
        externalId: 'ext-1',
      },
      existing,
    );
    expect(hit?.id).toBe(1);
  });

  it('matches identical content across different providers', () => {
    const hit = findDuplicate(
      {
        dedupeKey: 'different',
        contentHash: 'hash-b',
        applyUrl: 'https://x',
        provider: 'greenhouse',
        externalId: 'gh-9',
      },
      existing,
    );
    expect(hit?.id).toBe(2);
  });

  it('matches on the company/title/location key', () => {
    const hit = findDuplicate(
      {
        dedupeKey: 'key-a',
        contentHash: 'other',
        applyUrl: 'https://x',
        provider: 'greenhouse',
        externalId: 'gh-9',
      },
      existing,
    );
    expect(hit?.id).toBe(1);
  });

  it('matches an identical apply URL carrying different tracking parameters', () => {
    const hit = findDuplicate(
      {
        dedupeKey: 'other',
        contentHash: 'other',
        applyUrl: 'https://jobs.lever.co/example/2/apply?utm_source=x',
        provider: 'custom_json',
        externalId: 'c-1',
      },
      existing,
    );
    expect(hit?.id).toBe(2);
  });

  it('returns null for a genuinely new job', () => {
    expect(
      findDuplicate(
        {
          dedupeKey: 'new',
          contentHash: 'new',
          applyUrl: 'https://new.example.com',
          provider: 'workable',
          externalId: 'w-1',
        },
        existing,
      ),
    ).toBeNull();
  });

  it('returns null against an empty set', () => {
    expect(
      findDuplicate(
        {
          dedupeKey: 'k',
          contentHash: 'h',
          applyUrl: 'https://x',
          provider: 'ashby',
          externalId: 'e',
        },
        [],
      ),
    ).toBeNull();
  });
});
