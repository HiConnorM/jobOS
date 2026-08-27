import { describe, expect, it } from 'vitest';
import {
  annualize,
  buildStructuredSalary,
  parseSalaryFromText,
  periodFromInterval,
} from './salary.js';

describe('parseSalaryFromText', () => {
  it('parses a comma-formatted annual range', () => {
    const result = parseSalaryFromText(
      'The salary range for this position is $120,000 - $150,000 per year.',
    );
    expect(result).not.toBeNull();
    expect(result!.min).toBe(120_000);
    expect(result!.max).toBe(150_000);
    expect(result!.period).toBe('year');
    expect(result!.annualMax).toBe(150_000);
    expect(result!.source).toBe('parsed_text');
  });

  it('expands K suffixes', () => {
    const result = parseSalaryFromText('Compensation: $130K – $165K');
    expect(result!.min).toBe(130_000);
    expect(result!.max).toBe(165_000);
  });

  it('handles decimal K values as seen on Ashby boards', () => {
    const result = parseSalaryFromText('Base salary range $211.4K - $290.6K');
    expect(result!.min).toBe(211_400);
    expect(result!.max).toBe(290_600);
  });

  it('parses the prose form Lever embeds in its additional text', () => {
    const result = parseSalaryFromText(
      'The United States base range for this position is $107,483 –$153,547 USD, plus equity.',
    );
    expect(result!.min).toBe(107_483);
    expect(result!.max).toBe(153_547);
    expect(result!.currency).toBe('USD');
  });

  it('detects hourly rates and normalises them to annual', () => {
    const result = parseSalaryFromText('This role pays $65 - $85 per hour.');
    expect(result!.period).toBe('hour');
    expect(result!.min).toBe(65);
    expect(result!.annualMin).toBe(65 * 2080);
  });

  it('infers hourly from magnitude when no period is stated', () => {
    const result = parseSalaryFromText('Pay rate: $55 - $70');
    expect(result!.period).toBe('hour');
  });

  it('normalises monthly pay to an annual figure', () => {
    const result = parseSalaryFromText('Salary: $9,000 per month');
    expect(result!.period).toBe('month');
    expect(result!.annualMin).toBe(108_000);
  });

  it('treats an "up to" figure as a ceiling, not a floor', () => {
    const result = parseSalaryFromText('Compensation of up to $180,000 annually');
    expect(result!.min).toBeNull();
    expect(result!.max).toBe(180_000);
  });

  it('recognises non-USD currencies', () => {
    const result = parseSalaryFromText('Salary: £70,000 - £90,000 per annum');
    expect(result!.currency).toBe('GBP');
  });

  it('ignores year ranges that are not compensation', () => {
    expect(parseSalaryFromText('We have been in business from 2010 - 2024.')).toBeNull();
  });

  it('ignores years-of-experience ranges', () => {
    expect(parseSalaryFromText('You have 5 - 7 years of experience building APIs.')).toBeNull();
  });

  it('rejects figures outside plausible salary bounds', () => {
    expect(parseSalaryFromText('The salary is $3 per year.')).toBeNull();
  });

  it('ignores funding and valuation figures', () => {
    // Seen live on an Ashby board: a $11B valuation was being read as $11/hr.
    expect(
      parseSalaryFromText(
        "We've raised $781M in funding and our last valuation was $11B - multiples of 11, always",
      ),
    ).toBeNull();
    expect(parseSalaryFromText('We process $200B in annual payment volume.')).toBeNull();
    expect(parseSalaryFromText('Our customers save $50M per year using our platform.')).toBeNull();
    expect(parseSalaryFromText('We hit $100M ARR last quarter.')).toBeNull();
  });

  it('requires real compensation language for a lone figure', () => {
    // A bare dollar amount in prose is not a salary.
    expect(parseSalaryFromText('Our seed round was $12 million.')).toBeNull();
    expect(parseSalaryFromText('The base salary for this role is $145,000.')).not.toBeNull();
  });

  it('does not treat a non-USD amount as dollars', () => {
    // Seen live: a Danish posting scored as if it paid $750K–$1.25M.
    const dkk = parseSalaryFromText('The salary range is DKK 750,000 - 1,250,000 per year.');
    expect(dkk).not.toBeNull();
    expect(dkk!.currency).toBe('DKK');

    const sek = parseSalaryFromText('Salary: 600 000 - 800 000 SEK annually');
    expect(sek?.currency).toBe('SEK');
  });

  it('returns null for text with no money at all', () => {
    expect(parseSalaryFromText('We are looking for a backend engineer.')).toBeNull();
  });

  it('prefers a sentence that explicitly discusses salary', () => {
    const text = [
      'Our customers process $40,000,000 in transactions.',
      'The base salary range is $140,000 - $170,000.',
    ].join('\n');
    const result = parseSalaryFromText(text);
    expect(result!.min).toBe(140_000);
  });

  it('keeps the source sentence for display', () => {
    const result = parseSalaryFromText('The salary range is $100,000 - $120,000.');
    expect(result!.raw).toContain('$100,000');
  });
});

describe('annualize', () => {
  it('converts each supported period', () => {
    expect(annualize(50, 'hour')).toBe(104_000);
    expect(annualize(1000, 'week')).toBe(52_000);
    expect(annualize(10_000, 'month')).toBe(120_000);
    expect(annualize(500, 'day')).toBe(130_000);
    expect(annualize(90_000, 'year')).toBe(90_000);
  });

  it('returns null for an unknown period', () => {
    expect(annualize(100, 'unknown')).toBeNull();
  });
});

describe('buildStructuredSalary', () => {
  it('builds from provider numbers and annualises', () => {
    const salary = buildStructuredSalary({
      min: 211_400,
      max: 290_600,
      period: 'year',
      currency: 'USD',
    });
    expect(salary!.source).toBe('structured');
    expect(salary!.annualMax).toBe(290_600);
  });

  it('rejects implausible provider values rather than trusting them', () => {
    expect(buildStructuredSalary({ min: 1, max: 5, period: 'year' })).toBeNull();
  });

  it('returns null when both bounds are absent', () => {
    expect(buildStructuredSalary({ min: null, max: null, period: 'year' })).toBeNull();
  });
});

describe('periodFromInterval', () => {
  it('maps provider interval strings', () => {
    expect(periodFromInterval('1 YEAR')).toBe('year');
    expect(periodFromInterval('HOURLY')).toBe('hour');
    expect(periodFromInterval('1 MONTH')).toBe('month');
    expect(periodFromInterval(null)).toBe('unknown');
    expect(periodFromInterval('NONE')).toBe('unknown');
  });
});
