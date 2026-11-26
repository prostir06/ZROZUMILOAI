// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AuthContextModule from '../../context/AuthContext';
import { TourProvider, useTour } from '../../context/TourContext';
import * as tourStorageModule from '../../tour/tourStorage';
import { getTourStorageKey, markTourCompleted } from '../../tour/tourStorage';
import TourOverlay, { TARGET_WAIT_TIMEOUT_MS } from './TourOverlay';

function makeVisibleRect(overrides = {}) {
  return {
    top: 140,
    left: 100,
    right: 420,
    bottom: 200,
    width: 320,
    height: 60,
    x: 100,
    y: 140,
    toJSON() {
      return this;
    },
    ...overrides,
  };
}

function TourTriggerButton() {
  const { startTour } = useTour();
  return (
    <button type="button" data-tour="header-tour-btn" onClick={startTour}>
      Гід
    </button>
  );
}

function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location-path">{location.pathname}</div>;
}

function DelayedWorkspacesHeader({ delayMs = 30 }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);

  if (!ready) {
    return <div>Завантаження...</div>;
  }
  return (
    <header data-tour="workspaces-header">
      <h2>Workspaces</h2>
    </header>
  );
}

describe('TourContext + TourOverlay RTL', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  function renderTourApp({
    authState = { user: { id: 10, username: 'teacher' }, loading: false, isAuthenticated: true, isAdmin: false },
    initialEntries = ['/'],
  } = {}) {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue(authState);
    return render(
      <MemoryRouter initialEntries={initialEntries}>
        <TourProvider>
          <TourTriggerButton />
          <LocationDisplay />
          <Routes>
            <Route path="/login" element={<div>Login</div>} />
            <Route
              path="/"
              element={(
                <div>
                  <nav data-tour="sidebar-nav">Sidebar</nav>
                  <div data-tour="chat-controls">Controls</div>
                  <form data-tour="chat-input">
                    <textarea aria-label="Поле вводу чату" />
                  </form>
                  <a href="/profile" data-tour="header-profile">Profile</a>
                </div>
              )}
            />
            <Route
              path="/workspace/:workspaceId"
              element={(
                <div>
                  <nav data-tour="sidebar-nav">Sidebar</nav>
                  <div data-tour="chat-controls">Controls</div>
                  <form data-tour="chat-input">
                    <textarea aria-label="Поле вводу чату" />
                  </form>
                  <a href="/admin/workspaces" data-tour="sidebar-admin-btn">Кабінет куратора</a>
                  <a href="/profile" data-tour="header-profile">Profile</a>
                </div>
              )}
            />
            <Route
              path="/admin/dashboard"
              element={<aside data-tour="admin-nav">Admin Nav</aside>}
            />
            <Route
              path="/admin/workspaces"
              element={<DelayedWorkspacesHeader />}
            />
            <Route path="/admin/telegram-bots" element={<div data-tour="telegram-bots-header" />} />
            <Route path="/admin/chats" element={<div data-tour="chats-info-header" />} />
            <Route path="/admin/models" element={<div data-tour="models-header" />} />
          </Routes>
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );
  }

  it('auto-launches once for new user, skips /login, and supports manual replay', () => {
    const loginRender = renderTourApp({ initialEntries: ['/login'] });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    loginRender.unmount();

    const firstRender = renderTourApp();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Крок 1 із 5')).toBeInTheDocument();
    expect(screen.getByText('Вітаємо у ZROZUMILOAI')).toBeInTheDocument();

    // Натискання backdrop не закриває тур
    const backdrop = document.querySelector('.tour-backdrop');
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Кнопка «Пропустити» закриває і зберігає у localStorage
    fireEvent.click(screen.getByRole('button', { name: 'Пропустити' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem(getTourStorageKey(10))).toBe('1');
    firstRender.unmount();

    // При повторному вході тур не відкривається автоматично
    renderTourApp();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Кнопка «Гід» відкриває тур з 1-го кроку
    fireEvent.click(screen.getByRole('button', { name: 'Гід' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Крок 1 із 5')).toBeInTheDocument();
  });

  it('navigates admin across lazy routes and anchors via MutationObserver', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
      if (this.hasAttribute?.('data-tour')) {
        return makeVisibleRect();
      }
      return makeVisibleRect({ top: 0, left: 0, width: 340, height: 220 });
    });

    renderTourApp({
      authState: { user: { id: 1, username: 'admin' }, loading: false, isAuthenticated: true, isAdmin: true },
    });

    expect(screen.getByText('Крок 1 із 8')).toBeInTheDocument();

    // Крок 2: чат (/)
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 2 із 8')).toBeInTheDocument();
    expect(screen.getByTestId('location-path')).toHaveTextContent('/');

    // Крок 3: адмін-дашборд (/admin/dashboard)
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 3 із 8')).toBeInTheDocument();
    expect(screen.getByTestId('location-path')).toHaveTextContent('/admin/dashboard');

    // Крок 4: Workspaces (/admin/workspaces) монтується асинхронно
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 4 із 8')).toBeInTheDocument();
    expect(screen.getByTestId('location-path')).toHaveTextContent('/admin/workspaces');
    expect(screen.getByRole('dialog')).toHaveAttribute('data-tour-mode', 'centered');
    expect(document.querySelector('.tour-spotlight')).toBeNull();

    const header = await screen.findByText('Workspaces');
    expect(header).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toHaveAttribute('data-tour-mode', 'anchored');
    });
    expect(document.querySelector('.tour-spotlight')).not.toBeNull();
  });

  it('supports keyboard ArrowRight, ArrowLeft, and Escape shortcuts', () => {
    renderTourApp();
    expect(screen.getByText('Крок 1 із 5')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(screen.getByText('Крок 2 із 5')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(screen.getByText('Крок 1 із 5')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem(getTourStorageKey(10))).toBe('1');
  });

  it('falls back to centered card if target never mounts before timeout', () => {
    vi.useFakeTimers();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { id: 55, username: 'empty-user' },
      loading: false,
      isAuthenticated: true,
      isAdmin: false,
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <TourProvider>
          <Routes>
            <Route path="/" element={<div>Без workspace</div>} />
          </Routes>
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );

    // Крок 1 -> Крок 2 ('sidebar-nav' відсутній у DOM)
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 2 із 5')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(TARGET_WAIT_TIMEOUT_MS + 50);
    });

    expect(screen.getByRole('dialog')).toHaveAttribute('data-tour-mode', 'centered');
    expect(document.querySelector('.tour-spotlight')).toBeNull();
  });

  it('completes cleanly on last step and closes immediately on logout', () => {
    const authMock = {
      user: { id: 19, username: 'u19' },
      loading: false,
      isAuthenticated: true,
      isAdmin: false,
    };
    const authSpy = vi.spyOn(AuthContextModule, 'useAuth').mockImplementation(() => authMock);

    const { rerender } = render(
      <MemoryRouter initialEntries={['/']}>
        <TourProvider>
          <TourTriggerButton />
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Пройти всі 5 кроків до Завершити
    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    }
    expect(screen.getByText('Крок 5 із 5')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Пропустити' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Завершити' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem(getTourStorageKey(19))).toBe('1');

    // Відкрити вручну та розлогінитись
    fireEvent.click(screen.getByRole('button', { name: 'Гід' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    authSpy.mockReturnValue({
      user: null,
      loading: false,
      isAuthenticated: false,
      isAdmin: false,
    });
    rerender(
      <MemoryRouter initialEntries={['/']}>
        <TourProvider>
          <TourTriggerButton />
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('re-centers target: null step on pre-open resize and in-step window resize', () => {
    localStorage.setItem(getTourStorageKey(10), '1');
    const preOpenRender = renderTourApp();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
    fireEvent.click(screen.getByRole('button', { name: 'Гід' }));

    const preOpenDialog = screen.getByRole('dialog');
    expect(preOpenDialog).toHaveAttribute('data-tour-mode', 'centered');
    const preOpenLeft = parseFloat(preOpenDialog.style.left);
    expect(preOpenLeft).toBe(80);
    expect(preOpenLeft).not.toBe(470);
    expect(preOpenLeft).toBeGreaterThanOrEqual(12);
    expect(preOpenLeft).toBeLessThan(500);
    preOpenRender.unmount();

    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    renderTourApp();

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveStyle({ left: '470px', top: '290px' });

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
    fireEvent(window, new Event('resize'));

    const resizedLeft = parseFloat(dialog.style.left);
    expect(resizedLeft).toBe(80);
    expect(resizedLeft).not.toBe(470);
    expect(resizedLeft).toBeGreaterThanOrEqual(12);
    expect(resizedLeft).toBeLessThan(500);
    expect(dialog).toHaveStyle({ left: '80px', top: '190px' });
  });

  it('traps Tab and Shift+Tab focus inside the dialog without escaping to background elements', () => {
    renderTourApp();
    const dialog = screen.getByRole('dialog');
    const closeBtn = screen.getByRole('button', { name: 'Закрити тур' });
    const nextBtn = screen.getByRole('button', { name: 'Далі' });
    const bgInput = screen.getByLabelText('Поле вводу чату');

    expect(dialog).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(closeBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(nextBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab' });
    expect(closeBtn).toHaveFocus();

    dialog.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(nextBtn).toHaveFocus();
    expect(dialog.contains(document.activeElement)).toBe(true);

    bgInput.focus();
    expect(bgInput).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(closeBtn).toHaveFocus();

    bgInput.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(nextBtn).toHaveFocus();
  });

  it('supports Back button, Close button marking completion, and ignores Arrow keys inside textarea', () => {
    const markCompletedSpy = vi.spyOn(tourStorageModule, 'markTourCompleted');
    renderTourApp();

    expect(screen.getByText('Крок 1 із 5')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 2 із 5')).toBeInTheDocument();

    const textarea = screen.getByLabelText('Поле вводу чату');
    textarea.focus();
    fireEvent.keyDown(textarea, { key: 'ArrowRight' });
    expect(screen.getByText('Крок 2 із 5')).toBeInTheDocument();
    fireEvent.keyDown(textarea, { key: 'ArrowLeft' });
    expect(screen.getByText('Крок 2 із 5')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByText('Крок 1 із 5')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Закрити тур' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(markCompletedSpy).toHaveBeenCalledWith(10);
    expect(localStorage.getItem(getTourStorageKey(10))).toBe('1');
  });

  it('auto-launches 7-step curator tour independently of student key, persists curator completion, and supports replay', () => {
    markTourCompleted(10);
    const markCompletedSpy = vi.spyOn(tourStorageModule, 'markTourCompleted');

    const firstRender = renderTourApp({
      authState: {
        user: { id: 10, username: 'curator1' },
        loading: false,
        isAuthenticated: true,
        isAdmin: false,
        isCurator: true,
      },
      initialEntries: ['/workspace/1'],
    });

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Крок 1 із 7')).toBeInTheDocument();
    expect(screen.getByText('Кабінет куратора ZROZUMILOAI')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Пропустити' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(markCompletedSpy).toHaveBeenCalledWith(10, undefined, 'curator');
    expect(localStorage.getItem(getTourStorageKey(10, undefined, 'curator'))).toBe('1');
    firstRender.unmount();

    // Після завершення кураторський тур не автозапускається повторно, але відкривається кнопкою «Гід»
    renderTourApp({
      authState: {
        user: { id: 10, username: 'curator1' },
        loading: false,
        isAuthenticated: true,
        isAdmin: false,
        isCurator: true,
      },
      initialEntries: ['/workspace/1'],
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Гід' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Крок 1 із 7')).toBeInTheDocument();
  });

  it('auto-launches curator tour when student is promoted to curator mid-session', () => {
    markTourCompleted(25);
    const authSpy = vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { id: 25, username: 'promoted-user' },
      loading: false,
      isAuthenticated: true,
      isAdmin: false,
      isCurator: false,
    });

    const { rerender } = render(
      <MemoryRouter initialEntries={['/workspace/1']}>
        <TourProvider>
          <TourTriggerButton />
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    authSpy.mockReturnValue({
      user: { id: 25, username: 'promoted-user' },
      loading: false,
      isAuthenticated: true,
      isAdmin: false,
      isCurator: true,
    });
    rerender(
      <MemoryRouter initialEntries={['/workspace/1']}>
        <TourProvider>
          <TourTriggerButton />
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Крок 1 із 7')).toBeInTheDocument();
    expect(screen.getByText('Кабінет куратора ZROZUMILOAI')).toBeInTheDocument();
  });
});
