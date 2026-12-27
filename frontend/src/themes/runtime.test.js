import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PRESET_ID,
  LIGHT_PRESET_VARS,
  THEME_STORAGE_KEY,
  THEME_VARS_CACHE_KEY,
  applyInitialTheme,
  applyThemeVars,
  computeOnPrimaryColor,
  loadCachedThemeVars,
  resolveRuntimeThemeVars,
} from './runtime.js';

describe('theme runtime', () => {
  const originalLocalStorage = globalThis.localStorage;
  const originalDocument = globalThis.document;

  beforeEach(() => {
    vi.restoreAllMocks();
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    };
    const styleProps = new Map();
    globalThis.document = {
      documentElement: {
        style: {
          setProperty: (k, v) => styleProps.set(k, v),
          getPropertyValue: (k) => styleProps.get(k) || '',
        },
      },
    };
  });

  afterEach(() => {
    globalThis.localStorage = originalLocalStorage;
    globalThis.document = originalDocument;
  });

  it('supports 3-digit hex in computeOnPrimaryColor', () => {
    expect(computeOnPrimaryColor('#fff')).toBe('#0f172a');
    expect(computeOnPrimaryColor('#000')).toBe('#ffffff');
  });

  it('ignores non-custom-property keys in applyThemeVars', () => {
    applyThemeVars({ '--color-primary': '#0D9E96', backgroundImage: 'evil' });
    expect(document.documentElement.style.getPropertyValue('--color-primary')).toBe('#0D9E96');
    expect(document.documentElement.style.getPropertyValue('backgroundImage')).toBe('');
  });

  it('rejects array-corrupted cache in loadCachedThemeVars and falls back cleanly', () => {
    localStorage.setItem(
      THEME_VARS_CACHE_KEY,
      JSON.stringify({ presetId: 'dark', vars: ['not-an-object'] }),
    );
    expect(loadCachedThemeVars('dark')).toBeNull();
    expect(resolveRuntimeThemeVars({ type: 'preset', presetId: DEFAULT_PRESET_ID })).toEqual(
      LIGHT_PRESET_VARS,
    );
  });

  it('applies fallback light vars on cold cache and returns applied=false', () => {
    localStorage.setItem(
      THEME_STORAGE_KEY,
      JSON.stringify({ type: 'preset', presetId: 'dark', custom: {} }),
    );
    const result = applyInitialTheme();
    expect(result.applied).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--color-bg')).toBe(
      LIGHT_PRESET_VARS['--color-bg'],
    );
  });
});
