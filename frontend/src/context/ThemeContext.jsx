import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  DEFAULT_CUSTOM_COLORS,
  DEFAULT_PRESET_ID,
  THEME_STORAGE_KEY,
  applyThemeVars,
  loadThemeState,
  resolveRuntimeThemeVars,
  saveCachedThemeVars,
} from '../themes/runtime';

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const [themeState, setThemeState] = useState(loadThemeState);

  const [presets, setPresets] = useState([]);

  useEffect(() => {
    let cancelled = false;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(themeState));
    } catch (err) {
      console.warn('Failed to persist theme state:', err);
    }

    const syncVars = resolveRuntimeThemeVars(themeState);
    if (syncVars) {
      applyThemeVars(syncVars);
      return () => {
        cancelled = true;
      };
    }

    import('../themes/presets')
      .then(({ THEME_PRESETS, resolveThemeVars }) => {
        if (cancelled) {
          return;
        }
        setPresets(Object.values(THEME_PRESETS));
        const vars = resolveThemeVars(themeState);
        applyThemeVars(vars);
        if (themeState.type === 'preset' && themeState.presetId) {
          saveCachedThemeVars(themeState.presetId, vars);
        }
      })
      .catch((err) => {
        console.warn('Failed to load theme presets:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [themeState]);

  const setPreset = useCallback((presetId) => {
    setThemeState({ type: 'preset', presetId, custom: {} });
  }, []);

  const setCustomColor = useCallback((key, value) => {
    setThemeState((prev) => ({
      type: 'custom',
      presetId: prev.presetId,
      custom: {
        ...(prev.custom || DEFAULT_CUSTOM_COLORS),
        [key]: value,
      },
    }));
  }, []);

  const setCustomColors = useCallback((colors) => {
    setThemeState({
      type: 'custom',
      presetId: 'custom',
      custom: colors,
    });
  }, []);

  const resetTheme = useCallback(() => {
    setThemeState({ type: 'preset', presetId: DEFAULT_PRESET_ID, custom: {} });
  }, []);

  const value = useMemo(() => ({
    themeState,
    presets,
    customColors: { ...DEFAULT_CUSTOM_COLORS, ...themeState.custom },
    setPreset,
    setCustomColor,
    setCustomColors,
    resetTheme,
    isCustom: themeState.type === 'custom',
    activePresetId: themeState.type === 'preset' ? themeState.presetId : null,
  }), [themeState, presets, setPreset, setCustomColor, setCustomColors, resetTheme]);

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return context;
}
