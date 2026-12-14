// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ErrorBoundary from './ErrorBoundary';

function ThrowingChild({ error }) {
  if (error) {
    throw error;
  }
  return <div>Нормальний контент</div>;
}

describe('ErrorBoundary', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it('renders children normally when no error is thrown', () => {
    render(
      <ErrorBoundary>
        <ThrowingChild error={null} />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Нормальний контент')).toBeInTheDocument();
  });

  it('renders generic error fallback with reload and home actions', () => {
    const reloadMock = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload: reloadMock },
    });

    render(
      <ErrorBoundary>
        <ThrowingChild error={new Error('Boom')} />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('Щось пішло не так')).toBeInTheDocument();

    const reloadBtn = screen.getByRole('button', { name: 'Оновити сторінку' });
    fireEvent.click(reloadBtn);
    expect(reloadMock).toHaveBeenCalledTimes(1);

    const homeLink = screen.getByRole('link', { name: 'Повернутися на головну' });
    expect(homeLink).toHaveAttribute('href', '/');
  });

  it('renders chunk load recovery message when dynamic import fails', () => {
    const chunkError = new TypeError('Failed to fetch dynamically imported module: /assets/WorkspacesPage.js');

    render(
      <ErrorBoundary>
        <ThrowingChild error={chunkError} />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Додаток було оновлено')).toBeInTheDocument();
    expect(
      screen.getByText(/Не вдалося завантажити частину сторінки/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Оновити сторінку' })).toBeInTheDocument();
  });
});
