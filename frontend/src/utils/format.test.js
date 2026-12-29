import { describe, expect, it } from 'vitest';
import { formatBytes, formatScorePercent } from './format';

describe('formatBytes', () => {
  it('formats byte sizes and invalid inputs', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(-5)).toBe('—');
  });
});

describe('formatScorePercent', () => {
  it('normalizes fractional and integer scores and handles invalid values', () => {
    expect(formatScorePercent(0.856)).toBe('86%');
    expect(formatScorePercent(1)).toBe('100%');
    expect(formatScorePercent(85)).toBe('85%');
    expect(formatScorePercent(0)).toBe('0%');
    expect(formatScorePercent(null, '—')).toBe('—');
    expect(formatScorePercent(undefined, 'n/a')).toBe('n/a');
    expect(formatScorePercent('', '—')).toBe('—');
    expect(formatScorePercent(Number.NaN, '—')).toBe('—');
    expect(formatScorePercent(Number.POSITIVE_INFINITY, '—')).toBe('—');
  });
});
