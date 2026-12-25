import { describe, expect, it } from 'vitest';
import { formatBytes } from './format.js';
import { truncateText } from './text.js';

describe('truncateText', () => {
  it('скорочує довгий текст', () => {
    expect(truncateText('abcdefgh', 5)).toBe('abcde…');
  });

  it('порожній текст → em dash', () => {
    expect(truncateText('', 10)).toBe('—');
    expect(truncateText(null, 10)).toBe('—');
  });

  it('обробляє maxLength <= 0 та нерядкові значення', () => {
    expect(truncateText('hello', 0)).toBe('…');
    expect(truncateText(12345, 3)).toBe('123…');
  });
});

describe('formatBytes', () => {
  it('коректно форматує 0, числа та невалідні значення', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(-5)).toBe('—');
  });
});
