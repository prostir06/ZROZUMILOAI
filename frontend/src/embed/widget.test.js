// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WIDGET_SCRIPT_PATH = path.resolve(__dirname, '../../public/widget.js');
const WIDGET_CODE = fs.readFileSync(WIDGET_SCRIPT_PATH, 'utf-8');

function mountWidgetScript(attrs = {}) {
  const scriptEl = document.createElement('script');
  scriptEl.src = 'https://chat.example.com/widget.js';
  const defaults = {
    'data-widget-token': 'wt_test123',
    'data-title': 'Тест <script>',
    'data-color': '#123456',
    'data-position': 'left',
  };
  Object.entries({ ...defaults, ...attrs }).forEach(([key, value]) => {
    scriptEl.setAttribute(key, value);
  });

  Object.defineProperty(document, 'currentScript', {
    configurable: true,
    get: () => scriptEl,
  });

  new Function(WIDGET_CODE)();
}

describe('public/widget.js', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    delete document.currentScript;
    vi.restoreAllMocks();
  });

  it('mounts Shadow DOM launcher, lazy-loads iframe, and enforces scriptOrigin on postMessage', () => {
    mountWidgetScript();

    const host = document.getElementById('zrozumiloai-widget-root');
    expect(host).not.toBeNull();
    const shadow = host.shadowRoot;
    expect(shadow).not.toBeNull();

    const launcher = shadow.querySelector('.launcher');
    const panel = shadow.querySelector('.panel');
    expect(launcher).not.toBeNull();
    expect(panel).not.toBeNull();
    expect(launcher.getAttribute('aria-expanded')).toBe('false');
    expect(panel.getAttribute('src')).toBeNull();

    launcher.click();
    expect(launcher.getAttribute('aria-expanded')).toBe('true');
    expect(panel.getAttribute('src')).toBe('https://chat.example.com/embed.html');

    const postMessageSpy = vi.fn();
    Object.defineProperty(panel, 'contentWindow', {
      configurable: true,
      value: { postMessage: postMessageSpy },
    });

    // Untrusted origin must be ignored
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://evil.example',
      data: { type: 'zrozumiloai-ready' },
      source: panel.contentWindow,
    }));
    expect(postMessageSpy).not.toHaveBeenCalled();

    // Trusted scriptOrigin triggers sanitized config delivery
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://chat.example.com',
      data: { type: 'zrozumiloai-ready' },
      source: panel.contentWindow,
    }));
    expect(postMessageSpy).toHaveBeenCalledTimes(1);
    const [payload, targetOrigin] = postMessageSpy.mock.calls[0];
    expect(targetOrigin).toBe('https://chat.example.com');
    expect(payload.type).toBe('zrozumiloai-config');
    expect(payload.config).toMatchObject({
      widgetToken: 'wt_test123',
      title: 'Тест script',
      color: '#123456',
      position: 'left',
    });
  });

  it('rejects non-http/https data-embed-url and falls back to scriptOrigin', () => {
    mountWidgetScript({ 'data-embed-url': 'data:text/html,<h1>x</h1>' });

    const shadow = document.getElementById('zrozumiloai-widget-root').shadowRoot;
    const launcher = shadow.querySelector('.launcher');
    const panel = shadow.querySelector('.panel');

    launcher.click();
    expect(panel.getAttribute('src')).toBe('https://chat.example.com/embed.html');

    const postMessageSpy = vi.fn();
    Object.defineProperty(panel, 'contentWindow', {
      configurable: true,
      value: { postMessage: postMessageSpy },
    });

    window.dispatchEvent(new MessageEvent('message', {
      origin: 'null',
      data: { type: 'zrozumiloai-ready' },
      source: panel.contentWindow,
    }));
    expect(postMessageSpy).not.toHaveBeenCalled();

    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://chat.example.com',
      data: { type: 'zrozumiloai-ready' },
      source: panel.contentWindow,
    }));
    expect(postMessageSpy).toHaveBeenCalledTimes(1);
    expect(postMessageSpy.mock.calls[0][1]).toBe('https://chat.example.com');
  });

  it('uses dark contrast foreground for light launcher colors', () => {
    mountWidgetScript({ 'data-color': '#ffffff' });

    const shadow = document.getElementById('zrozumiloai-widget-root').shadowRoot;
    const styleText = shadow.querySelector('style').textContent;
    expect(styleText).toContain('background: #ffffff;');
    expect(styleText).toContain('color: #0f172a;');
    expect(styleText).toContain('100dvh');
    expect(styleText).toContain('prefers-reduced-motion: reduce');
  });

  it('updates openedxCourseId and resends config on zrozumiloai-course-change event', () => {
    mountWidgetScript({ 'data-openedx-course-id': 'course-v1:Old+1' });

    const shadow = document.getElementById('zrozumiloai-widget-root').shadowRoot;
    const launcher = shadow.querySelector('.launcher');
    const panel = shadow.querySelector('.panel');

    launcher.click();
    const postMessageSpy = vi.fn();
    Object.defineProperty(panel, 'contentWindow', {
      configurable: true,
      value: { postMessage: postMessageSpy },
    });

    window.dispatchEvent(
      new CustomEvent('zrozumiloai-course-change', {
        detail: { courseId: 'course-v1:New+2' },
      }),
    );

    expect(postMessageSpy).toHaveBeenCalledTimes(1);
    expect(postMessageSpy.mock.calls[0][0]).toMatchObject({
      type: 'zrozumiloai-config',
      config: expect.objectContaining({ openedxCourseId: 'course-v1:New+2' }),
    });

    // No-op when identical courseId arrives
    window.dispatchEvent(
      new CustomEvent('zrozumiloai-course-change', {
        detail: { courseId: 'course-v1:New+2' },
      }),
    );
    expect(postMessageSpy).toHaveBeenCalledTimes(1);

    // destroy() removes root and stops listeners
    window.ZrozumiloAIWidget.destroy();
    expect(document.getElementById('zrozumiloai-widget-root')).toBeNull();
    window.dispatchEvent(
      new CustomEvent('zrozumiloai-course-change', {
        detail: { courseId: 'course-v1:Another+3' },
      }),
    );
    expect(postMessageSpy).toHaveBeenCalledTimes(1);
  });

  it('uses light contrast foreground for dark launcher colors', () => {
    mountWidgetScript({ 'data-color': '#111' });
    const shadow = document.getElementById('zrozumiloai-widget-root').shadowRoot;
    const styleText = shadow.querySelector('style').textContent;
    expect(styleText).toContain('color: #fff;');
  });

  it('logs iframe load timeout only if zrozumiloai-ready was not received within 15s', () => {
    vi.useFakeTimers();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mountWidgetScript();
      const shadow = document.getElementById('zrozumiloai-widget-root').shadowRoot;
      const launcher = shadow.querySelector('.launcher');
      launcher.click();

      vi.advanceTimersByTime(15000);
      expect(errSpy).toHaveBeenCalledWith('[ZrozumiloAI] Таймаут завантаження iframe чату');
    } finally {
      errSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
