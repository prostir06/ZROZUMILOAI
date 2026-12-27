export const THEME_STORAGE_KEY = 'zrozumiloai-theme';
export const THEME_VARS_CACHE_KEY = 'zrozumiloai-theme-vars';

export const DEFAULT_PRESET_ID = 'light';

export const DEFAULT_CUSTOM_COLORS = {
  background: '#EBF4F3',
  primary: '#0D9E96',
  surface: '#ffffff',
  text: '#1C3D3A',
  textMuted: '#5E7A78',
  accent1: '#4ECDC4',
  accent2: '#A7F3F0',
};

export const LIGHT_BODY_BACKGROUND = 'radial-gradient(circle 962px at -450px 46px, rgba(26, 203, 195, 0.4) 0%, rgba(26, 203, 195, 0) 100%), radial-gradient(circle 962px at 985px 1205px, rgba(26, 203, 195, 0.4) 0%, rgba(26, 203, 195, 0) 100%), radial-gradient(circle 962px at -450px 2279px, rgba(26, 203, 195, 0.4) 0%, rgba(26, 203, 195, 0) 100%), #EBF4F3';

export const baseStructure = {
  '--radius': '10px',
  '--radius-lg': '16px',
  '--glass-blur': 'blur(18px)',
  '--color-danger': '#ef4444',
  '--color-success': '#16a34a',
  '--color-warning': '#d97706',
};

export const LIGHT_PRESET_VARS = {
  ...baseStructure,
  '--color-bg': '#EBF4F3',
  '--color-surface': 'rgba(255, 255, 255, 0.55)',
  '--color-surface-solid': 'rgba(255, 255, 255, 0.84)',
  '--color-surface-hover': 'rgba(255, 255, 255, 0.74)',
  '--color-border': 'rgba(255, 255, 255, 0.68)',
  '--color-border-subtle': 'rgba(13, 158, 150, 0.14)',
  '--color-text': '#1C3D3A',
  '--color-text-muted': '#5E7A78',
  '--color-primary': '#0D9E96',
  '--color-primary-hover': '#0B857E',
  '--color-primary-soft': 'rgba(26, 203, 195, 0.14)',
  '--shadow': '0 8px 32px rgba(26, 203, 195, 0.1)',
  '--shadow-soft': '0 2px 16px rgba(20, 80, 75, 0.06)',
  '--gradient-spot-1': 'rgba(26, 203, 195, 0.35)',
  '--gradient-spot-2': 'rgba(78, 205, 196, 0.28)',
  '--gradient-spot-3': 'rgba(167, 243, 239, 0.32)',
  '--gradient-linear-start': '#F4FBFA',
  '--gradient-linear-mid': '#EBF4F3',
  '--gradient-linear-end': '#E0F5F3',
  '--input-bg': 'rgba(255, 255, 255, 0.58)',
  '--input-bg-focus': 'rgba(255, 255, 255, 0.88)',
  '--btn-ghost-bg': 'rgba(255, 255, 255, 0.48)',
  '--btn-ghost-hover': 'rgba(255, 255, 255, 0.78)',
  '--chat-assistant-bg': 'rgba(255, 255, 255, 0.64)',
  '--chat-user-start': 'rgba(78, 205, 196, 0.95)',
  '--chat-user-end': 'rgba(13, 158, 150, 0.95)',
  '--body-background': LIGHT_BODY_BACKGROUND,
};

export function buildEllipseBodyBackground(vars) {
  return `radial-gradient(ellipse 80% 60% at 10% 0%, ${vars['--gradient-spot-1']}, transparent), radial-gradient(ellipse 70% 50% at 90% 10%, ${vars['--gradient-spot-2']}, transparent), radial-gradient(ellipse 60% 40% at 50% 100%, ${vars['--gradient-spot-3']}, transparent), linear-gradient(160deg, ${vars['--gradient-linear-start']} 0%, ${vars['--gradient-linear-mid']} 45%, ${vars['--gradient-linear-end']} 100%)`;
}

export function hexToRgba(hex, alpha = 1) {
  if (!hex || typeof hex !== 'string') {
    return `rgba(0, 0, 0, ${alpha})`;
  }

  const normalized = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(normalized)) {
    return `rgba(0, 0, 0, ${alpha})`;
  }

  const full = normalized.length === 3
    ? normalized.split('').map((c) => c + c).join('')
    : normalized;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function buildCustomVars(colors) {
  const bg = colors.background || '#EBF4F3';
  const primary = colors.primary || '#0D9E96';
  const surface = colors.surface || '#ffffff';
  const text = colors.text || '#1C3D3A';
  const textMuted = colors.textMuted || '#5E7A78';
  const accent1 = colors.accent1 || '#4ECDC4';
  const accent2 = colors.accent2 || '#A7F3F0';

  const vars = {
    ...LIGHT_PRESET_VARS,
    '--color-bg': bg,
    '--color-surface': hexToRgba(surface, 0.52),
    '--color-surface-solid': hexToRgba(surface, 0.82),
    '--color-surface-hover': hexToRgba(surface, 0.72),
    '--color-border': hexToRgba(surface, 0.65),
    '--color-border-subtle': hexToRgba(primary, 0.22),
    '--color-text': text,
    '--color-text-muted': textMuted,
    '--color-primary': primary,
    '--color-primary-hover': primary,
    '--color-primary-soft': hexToRgba(primary, 0.12),
    '--shadow': `0 8px 32px ${hexToRgba(primary, 0.12)}`,
    '--shadow-soft': `0 2px 16px ${hexToRgba(text, 0.06)}`,
    '--gradient-spot-1': hexToRgba(accent1, 0.45),
    '--gradient-spot-2': hexToRgba(accent2, 0.4),
    '--gradient-spot-3': hexToRgba(primary, 0.2),
    '--gradient-linear-start': bg,
    '--gradient-linear-mid': hexToRgba(accent1, 0.35),
    '--gradient-linear-end': hexToRgba(accent2, 0.25),
    '--input-bg': hexToRgba(surface, 0.55),
    '--input-bg-focus': hexToRgba(surface, 0.85),
    '--btn-ghost-bg': hexToRgba(surface, 0.45),
    '--btn-ghost-hover': hexToRgba(surface, 0.75),
    '--chat-assistant-bg': hexToRgba(surface, 0.62),
    '--chat-user-start': hexToRgba(primary, 0.92),
    '--chat-user-end': hexToRgba(primary, 0.88),
  };

  return {
    ...vars,
    '--body-background': buildEllipseBodyBackground(vars),
  };
}

export function computeOnPrimaryColor(hex) {
  if (typeof hex !== 'string') {
    return '#ffffff';
  }
  const trimmed = hex.trim();
  const match = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(trimmed);
  if (!match) {
    return '#ffffff';
  }
  const clean = match[1].length === 3
    ? match[1].split('').map((c) => c + c).join('')
    : match[1];
  const channels = [0, 2, 4].map((idx) => {
    const srgb = parseInt(clean.slice(idx, idx + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  return luminance > 0.35 ? '#0f172a' : '#ffffff';
}

export function applyThemeVars(vars) {
  const root = document.documentElement;
  const resolved = { ...vars };
  if (!resolved['--color-on-primary'] && resolved['--color-primary']) {
    resolved['--color-on-primary'] = computeOnPrimaryColor(resolved['--color-primary']);
  }
  Object.entries(resolved).forEach(([key, value]) => {
    if (key.startsWith('--')) {
      root.style.setProperty(key, value);
    }
  });
}

export function loadThemeState() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) {
      return { type: 'preset', presetId: DEFAULT_PRESET_ID, custom: {} };
    }
    const parsed = JSON.parse(raw);
    const custom = parsed?.custom && typeof parsed.custom === 'object' && !Array.isArray(parsed.custom)
      ? parsed.custom
      : {};
    return {
      type: parsed?.type === 'custom' ? 'custom' : 'preset',
      presetId: parsed?.presetId || DEFAULT_PRESET_ID,
      custom,
    };
  } catch (err) {
    console.warn('Failed to load theme state from localStorage:', err);
    return { type: 'preset', presetId: DEFAULT_PRESET_ID, custom: {} };
  }
}

export function loadCachedThemeVars(presetId) {
  try {
    const raw = localStorage.getItem(THEME_VARS_CACHE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (
      parsed?.presetId === presetId
      && parsed.vars
      && typeof parsed.vars === 'object'
      && !Array.isArray(parsed.vars)
    ) {
      return parsed.vars;
    }
    return null;
  } catch (err) {
    console.warn('Failed to load cached theme vars:', err);
    return null;
  }
}

export function saveCachedThemeVars(presetId, vars) {
  try {
    localStorage.setItem(THEME_VARS_CACHE_KEY, JSON.stringify({ presetId, vars }));
  } catch (err) {
    console.warn('Failed to cache theme vars:', err);
  }
}

export function resolveRuntimeThemeVars(state) {
  if (state.type === 'custom' && Object.keys(state.custom || {}).length > 0) {
    return buildCustomVars(state.custom);
  }
  if (state.presetId === DEFAULT_PRESET_ID) {
    return { ...LIGHT_PRESET_VARS };
  }
  return loadCachedThemeVars(state.presetId);
}

export function applyInitialTheme() {
  const state = loadThemeState();
  const vars = resolveRuntimeThemeVars(state);
  if (vars) {
    applyThemeVars(vars);
    return { state, applied: true };
  }
  // Застосовуємо базову тему до завантаження лінивого каталогу, щоб уникнути FOUC.
  applyThemeVars(LIGHT_PRESET_VARS);
  return { state, applied: false };
}
