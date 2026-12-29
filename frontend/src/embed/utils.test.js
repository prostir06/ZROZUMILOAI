import { describe, expect, it, vi } from 'vitest';

import {
  buildAuthHeader,
  EMBED_FAQ_QUESTIONS,
  escapeHtml,
  formatBoldTextHtml,
  formatMessageContent,
  getEmbedStatusText,
  getSessionStorageKey,
  isIso88591,
  loadPersistedMessages,
  MAX_PERSISTED_MESSAGES,
  readEmbedFeedbackClick,
  safeJson,
  sanitizeColor,
  savePersistedMessages,
  truncateText,
} from './utils.js';

describe('escapeHtml', () => {
  it('екранує спецсимволи HTML', () => {
    expect(escapeHtml('<script>&')).toBe('&lt;script&gt;&amp;');
  });

  it('повертає порожній рядок для null', () => {
    expect(escapeHtml(null)).toBe('');
  });
});

describe('formatBoldTextHtml', () => {
  it('перетворює **текст** на strong', () => {
    expect(formatBoldTextHtml('**Привіт**')).toBe('<strong>Привіт</strong>');
  });

  it('екранує HTML у bold-сегментах', () => {
    expect(formatBoldTextHtml('**<x>**')).toBe('<strong>&lt;x&gt;</strong>');
  });
});

describe('formatMessageContent', () => {
  it('assistant — з bold, кодом, безпечними посиланнями та списками', () => {
    expect(formatMessageContent('**Hi**', 'assistant')).toContain('<strong>');
    expect(formatMessageContent('Використайте `npm test`', 'assistant')).toContain(
      '<code class="embed__code">npm test</code>',
    );
    expect(formatMessageContent('[Docs](https://example.com)', 'assistant')).toContain(
      '<a class="embed__link" href="https://example.com" target="_blank" rel="noopener noreferrer">Docs</a>',
    );
    expect(formatMessageContent('[XSS](javascript:alert(1))', 'assistant')).not.toContain('<a ');
    expect(formatMessageContent('[XSS](data:text/html,1)', 'assistant')).not.toContain('<a ');
    expect(formatMessageContent('`**literal**`', 'assistant')).toContain(
      '<code class="embed__code">**literal**</code>',
    );
    expect(formatMessageContent('`**literal**`', 'assistant')).not.toContain('<strong>');
    expect(formatMessageContent('- Пункт 1', 'assistant')).toContain(
      '<span class="embed__bullet">• Пункт 1</span>',
    );
  });

  it('user — лише escape', () => {
    expect(formatMessageContent('<b>', 'user')).toBe('&lt;b&gt;');
  });
});

describe('truncateText', () => {
  it('скорочує довгий текст', () => {
    expect(truncateText('abcdefgh', 5)).toBe('abcde…');
  });

  it('повертає — для порожнього', () => {
    expect(truncateText('', 10)).toBe('—');
  });
});

describe('isIso88591', () => {
  it('повертає true для ASCII рядків', () => {
    expect(isIso88591('wt_abc-123_XYZ')).toBe(true);
    expect(isIso88591('Authorization: Bearer token')).toBe(true);
  });

  it('повертає false для кирилиці та символів > 255', () => {
    expect(isIso88591('wt_ВАШ_TOKEN')).toBe(false);
    expect(isIso88591('Підтримка')).toBe(false);
    expect(isIso88591('👋')).toBe(false);
  });
});

describe('buildAuthHeader', () => {
  it('widget token', () => {
    expect(buildAuthHeader({ widgetToken: 'wt_abc' })).toBe('Widget-Token wt_abc');
  });

  it('ігнорує apiKey (підтримується лише widgetToken)', () => {
    expect(buildAuthHeader({ apiKey: 'zai_key' })).toBe('');
  });

  it('без config — порожній рядок', () => {
    expect(buildAuthHeader(null)).toBe('');
  });

  it('відхиляє не-ISO-8859-1 токени (наприклад кириличні плейсхолдери)', () => {
    expect(buildAuthHeader({ widgetToken: 'wt_ВАШ_TOKEN' })).toBe('');
  });
});

describe('getEmbedStatusText', () => {
  it('немає workspace з widget token', () => {
    const text = getEmbedStatusText({ widgetToken: 'wt_x' }, null, '');
    expect(text).toContain('Widget token');
  });

  it('є model', () => {
    expect(getEmbedStatusText({}, { name: 'ws' }, 'llama3')).toBe('Модель: llama3');
  });

  it('екранує HTML у model', () => {
    expect(getEmbedStatusText({}, { name: 'ws' }, '<img src=x>')).toBe(
      'Модель: &lt;img src=x&gt;',
    );
  });

  it('initError має пріоритет', () => {
    expect(getEmbedStatusText({}, null, '', 'Custom error')).toBe('Custom error');
  });

  it('екранує HTML у initError', () => {
    expect(getEmbedStatusText({}, null, '', '<b>"fail\'s"</b>')).toBe(
      '&lt;b&gt;&quot;fail&#39;s&quot;&lt;/b&gt;',
    );
  });
});

describe('sanitizeColor', () => {
  it('приймає валідний hex', () => {
    expect(sanitizeColor('#0D9E96')).toBe('#0D9E96');
  });

  it('відхиляє небезпечні значення', () => {
    expect(sanitizeColor('red; background:url(x)')).toBe('#0D9E96');
  });
});

describe('safeJson', () => {
  it('логує попередження та повертає fallback для зіпсованого JSON', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = {
      json: async () => {
        throw new Error('bad json');
      },
    };

    await expect(safeJson(response, { error: 'fallback' })).resolves.toEqual({
      error: 'fallback',
    });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});

describe('readEmbedFeedbackClick', () => {
  function button(attrs) {
    return {
      hasAttribute: (name) => Object.prototype.hasOwnProperty.call(attrs, name),
      getAttribute: (name) => attrs[name] ?? null,
      closest: () => button(attrs),
    };
  }

  function block(logId, feedbackToken = '') {
    return {
      getAttribute: (attr) => {
        if (attr === 'data-log-id') return logId;
        if (attr === 'data-feedback-token') return feedbackToken;
        return null;
      },
      dataset: { feedbackToken },
    };
  }

  it('читає оцінку вниз', () => {
    expect(readEmbedFeedbackClick(button({ 'data-feedback': 'down' }), block('12', 'tok-12')))
      .toEqual({ logId: 12, payload: { feedback: 'down' }, feedbackToken: 'tok-12' });
  });

  it('читає запит людини', () => {
    expect(readEmbedFeedbackClick(button({ 'data-handoff': '1' }), block('4', 'tok-4')))
      .toEqual({ logId: 4, payload: { needs_handoff: true }, feedbackToken: 'tok-4' });
  });

  it('ігнорує клік без log id', () => {
    expect(readEmbedFeedbackClick(button({ 'data-feedback': 'up' }), block(''))).toBeNull();
  });
});

describe('EMBED_FAQ_QUESTIONS', () => {
  it('містить три часті запитання', () => {
    expect(EMBED_FAQ_QUESTIONS).toHaveLength(3);
    expect(EMBED_FAQ_QUESTIONS[0]).toBe('Як зареєструватися?');
  });
});

describe('sessionStorage history helpers', () => {
  it('формує ключ із widgetToken та openedxCourseId', () => {
    expect(getSessionStorageKey({ widgetToken: 'wt_1', openedxCourseId: 'course-1' })).toBe(
      'zrozumiloai_embed_history:wt_1:course-1',
    );
    expect(getSessionStorageKey({ widgetToken: '' })).toBe('');
  });

  it('зберігає та завантажує історію з обмеженням у 40 повідомлень', () => {
    const store = new Map();
    const mockStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    };
    const config = { widgetToken: 'wt_1', openedxCourseId: 'c1' };
    const many = Array.from({ length: MAX_PERSISTED_MESSAGES + 5 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `msg-${i}`,
    }));
    many.push({ role: 'assistant', content: '   ' });

    savePersistedMessages(config, many, mockStorage);
    const loaded = loadPersistedMessages(config, mockStorage);
    expect(loaded).toHaveLength(MAX_PERSISTED_MESSAGES);
    expect(loaded[0].content).toBe('msg-5');
  });

  it('логує console.warn при битому JSON або помилці sessionStorage', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const config = { widgetToken: 'wt_2' };

    expect(loadPersistedMessages(config, { getItem: () => '{bad json' })).toEqual([]);
    expect(
      loadPersistedMessages(config, {
        getItem: () => {
          throw new Error('SecurityError');
        },
      }),
    ).toEqual([]);
    savePersistedMessages(
      config,
      [{ role: 'user', content: 'hi' }],
      {
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      },
    );

    expect(warnSpy).toHaveBeenCalledTimes(3);
    warnSpy.mockRestore();
  });
});
