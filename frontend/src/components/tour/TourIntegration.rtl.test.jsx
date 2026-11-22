// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AuthContextModule from '../../context/AuthContext';
import * as ChatContextModule from '../../context/ChatContext';
import { TourProvider } from '../../context/TourContext';
import * as WorkspaceContextModule from '../../context/WorkspaceContext';
import { markTourCompleted } from '../../tour/tourStorage';
import AdminLayout from '../AdminLayout';
import ChatInput from '../chat/ChatInput';
import Layout from '../Layout';
import TourOverlay from './TourOverlay';

describe('Product Tour integration across Layout, AdminLayout, and ChatInput', () => {
  beforeEach(() => {
    localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('wires data-tour targets and launches tour via header Гід button', () => {
    // Позначаємо тур пройденим, щоб перевірити саме ручний запуск кнопкою «Гід»
    markTourCompleted(1);

    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: { id: 1, username: 'admin' },
      loading: false,
      isAuthenticated: true,
      isAdmin: true,
    });
    vi.spyOn(ChatContextModule, 'useChats').mockReturnValue({
      chats: [],
      loading: false,
    });
    vi.spyOn(WorkspaceContextModule, 'useWorkspaces').mockReturnValue({
      workspaces: [],
      loading: false,
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <TourProvider>
          <Routes>
            <Route path="/" element={<Layout />}>
              <Route
                index
                element={<ChatInput input="" setInput={() => {}} onSubmit={() => {}} />}
              />
              <Route path="admin" element={<AdminLayout />}>
                <Route path="dashboard" element={<div>Dashboard</div>} />
              </Route>
            </Route>
          </Routes>
          <TourOverlay />
        </TourProvider>
      </MemoryRouter>,
    );

    expect(document.querySelector('[data-tour="sidebar-nav"]')).not.toBeNull();
    expect(document.querySelector('[data-tour="header-profile"]')).not.toBeNull();
    expect(document.querySelector('[data-tour="chat-input"]')).not.toBeNull();
    const guideBtn = document.querySelector('[data-tour="header-tour-btn"]');
    expect(guideBtn).not.toBeNull();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(guideBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Крок 1 із 8')).toBeInTheDocument();

    // Крок 2 -> Чат
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 2 із 8')).toBeInTheDocument();

    // Крок 3 -> Адмін-навігація (/admin/dashboard)
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(screen.getByText('Крок 3 із 8')).toBeInTheDocument();
    expect(document.querySelector('[data-tour="admin-nav"]')).not.toBeNull();
  });
});
