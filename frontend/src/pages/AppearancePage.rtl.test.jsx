// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../context/ThemeContext';
import { THEME_PRESETS, THEME_STORAGE_KEY } from '../themes/presets';
import AppearancePage from './AppearancePage';

function renderAppearancePage() {
  return render(
    <ThemeProvider>
      <AppearancePage />
    </ThemeProvider>,
  );
}

describe('AppearancePage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('renders theme presets and switches active preset in ThemeProvider and localStorage', () => {
    renderAppearancePage();

    const lightPreset = THEME_PRESETS.light;
    const darkPreset = THEME_PRESETS.dark;

    const lightButton = screen.getByRole('button', { name: lightPreset.name });
    const darkButton = screen.getByRole('button', { name: darkPreset.name });

    expect(lightButton).toHaveAttribute('aria-pressed', 'true');
    expect(darkButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(darkButton);

    expect(darkButton).toHaveAttribute('aria-pressed', 'true');
    expect(lightButton).toHaveAttribute('aria-pressed', 'false');
    expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY))).toEqual({
      type: 'preset',
      presetId: 'dark',
      custom: {},
    });
  });

  it('switches to custom mode when a color input changes and resets on Скинути', () => {
    renderAppearancePage();

    const darkButton = screen.getByRole('button', { name: THEME_PRESETS.dark.name });
    fireEvent.click(darkButton);
    expect(darkButton).toHaveAttribute('aria-pressed', 'true');

    const primaryColorInput = screen.getByLabelText('Акцент');
    fireEvent.change(primaryColorInput, { target: { value: '#ff5500' } });

    expect(darkButton).toHaveAttribute('aria-pressed', 'false');
    const storedCustom = JSON.parse(localStorage.getItem(THEME_STORAGE_KEY));
    expect(storedCustom.type).toBe('custom');
    expect(storedCustom.custom.primary).toBe('#ff5500');

    fireEvent.click(screen.getByRole('button', { name: 'Скинути' }));

    const lightButton = screen.getByRole('button', { name: THEME_PRESETS.light.name });
    expect(lightButton).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY))).toEqual({
      type: 'preset',
      presetId: 'light',
      custom: {},
    });
  });
});
