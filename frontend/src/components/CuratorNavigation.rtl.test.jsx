// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdminLayout from './AdminLayout';
import Layout from './Layout';
import App from '../App';

const mockUseAuth = vi.fn();
const mockUseOptionalAuth = vi.fn();
const mockUseOptionalHandoff = vi.fn(() => ({
  unresolvedCount: 0,
  refreshHandoffCount: vi.fn(),
}));

vi.mock('../context/HandoffContext', () => ({
  useOptionalHandoff: () => mockUseOptionalHandoff(),
  formatHandoffBadgeCount: (count) => (count > 99 ? '99+' : String(count)),
}));

vi.mock('../context/AuthContext', async () => {
  const actual = await vi.importActual('../context/AuthContext');
  return {
    ...actual,
    useAuth: () => mockUseAuth(),
    useOptionalAuth: () => mockUseOptionalAuth(),
  };
});

vi.mock('../context/ChatContext', () => ({
  useChats: () => ({ chats: [], loading: false }),
}));

vi.mock('../context/WorkspaceContext', () => ({
  useWorkspaces: () => ({
    workspaces: [{ id: 1, name: 'Фізика 101', model_names: ['gemma3:latest'] }],
    loading: false,
  }),
  useOptionalWorkspaces: () => ({
    workspaces: [{ id: 1, name: 'Фізика 101', model_names: ['gemma3:latest'] }],
    refreshWorkspaces: vi.fn(),
  }),
}));

vi.mock('../context/TourContext', () => ({
  useTour: () => ({ startTour: vi.fn() }),
}));

vi.mock('../pages/WorkspacesPage', () => ({
  default: () => <div>Workspaces Content</div>,
}));

vi.mock('../pages/WorkspaceChatsPage', () => ({
  default: () => <div>Chats Info Content</div>,
}));

describe('Curator navigation and route guards', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    mockUseOptionalHandoff.mockReturnValue({
      unresolvedCount: 0,
      refreshHandoffCount: vi.fn(),
    });
  });

  it('shows only Workspaces and Chats Info under "Кабінет куратора" in AdminLayout', () => {
    mockUseAuth.mockReturnValue({ isAdmin: false, isCurator: true, canManageWorkspaces: true });

    render(
      <MemoryRouter initialEntries={['/admin/workspaces']}>
        <Routes>
          <Route path="/admin/*" element={<AdminLayout />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Кабінет куратора' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Огляд' })).toHaveAttribute('href', '/admin/overview');
    expect(screen.getByRole('link', { name: 'Workspaces' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chats Info' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Телеграм-бот' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Моделі' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Користувачі' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Backup' })).not.toBeInTheDocument();
  });

  it('shows "Кабінет куратора" sidebar link in Layout for curator, "Адміністрування" for admin, and none for student', () => {
    const curatorAuth = {
      user: { username: 'teacher1', is_staff: false, is_curator: true },
      isAdmin: false,
      isCurator: true,
      canManageWorkspaces: true,
    };
    mockUseAuth.mockReturnValue(curatorAuth);
    mockUseOptionalAuth.mockReturnValue(curatorAuth);

    render(
      <MemoryRouter initialEntries={['/workspace/1']}>
        <Layout />
      </MemoryRouter>,
    );

    const curatorLink = screen.getByRole('link', { name: 'Кабінет куратора' });
    expect(curatorLink).toHaveAttribute('href', '/admin/workspaces');
    expect(screen.queryByRole('link', { name: 'Адміністрування' })).not.toBeInTheDocument();

    cleanup();

    const adminAuth = {
      user: { username: 'admin1', is_staff: true, is_curator: false },
      isAdmin: true,
      isCurator: false,
      canManageWorkspaces: true,
    };
    mockUseAuth.mockReturnValue(adminAuth);
    mockUseOptionalAuth.mockReturnValue(adminAuth);

    render(
      <MemoryRouter initialEntries={['/workspace/1']}>
        <Layout />
      </MemoryRouter>,
    );

    const adminLink = screen.getByRole('link', { name: 'Адміністрування' });
    expect(adminLink).toHaveAttribute('href', '/admin');
    expect(screen.queryByRole('link', { name: 'Кабінет куратора' })).not.toBeInTheDocument();

    cleanup();

    const studentAuth = {
      user: { username: 'student1', is_staff: false, is_curator: false },
      isAdmin: false,
      isCurator: false,
      canManageWorkspaces: false,
    };
    mockUseAuth.mockReturnValue(studentAuth);
    mockUseOptionalAuth.mockReturnValue(studentAuth);

    render(
      <MemoryRouter initialEntries={['/workspace/1']}>
        <Layout />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('link', { name: 'Адміністрування' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Кабінет куратора' })).not.toBeInTheDocument();
  });

  it('redirects curator from /admin/users and /admin to /admin/workspaces while allowing /admin/workspaces and /admin/chats', async () => {
    const auth = {
      user: { username: 'teacher1', is_staff: false, is_curator: true },
      loading: false,
      isAuthenticated: true,
      isAdmin: false,
      isCurator: true,
      canManageWorkspaces: true,
      allowRegistration: false,
    };
    mockUseAuth.mockReturnValue(auth);
    mockUseOptionalAuth.mockReturnValue(auth);

    render(
      <MemoryRouter initialEntries={['/admin/users']}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Workspaces Content')).toBeInTheDocument();

    cleanup();

    render(
      <MemoryRouter initialEntries={['/admin']}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Workspaces Content')).toBeInTheDocument();

    cleanup();

    render(
      <MemoryRouter initialEntries={['/admin/workspaces']}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Workspaces Content')).toBeInTheDocument();

    cleanup();

    render(
      <MemoryRouter initialEntries={['/admin/chats']}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Chats Info Content')).toBeInTheDocument();
  });

  it('shows unresolved handoff badge on sidebar button and Chats Info link when count > 0 and hides when 0', () => {
    const curatorAuth = {
      user: { username: 'teacher1', is_staff: false, is_curator: true },
      isAdmin: false,
      isCurator: true,
      canManageWorkspaces: true,
    };
    mockUseAuth.mockReturnValue(curatorAuth);
    mockUseOptionalAuth.mockReturnValue(curatorAuth);
    mockUseOptionalHandoff.mockReturnValue({
      unresolvedCount: 5,
      refreshHandoffCount: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/workspace/1']}>
        <Layout />
      </MemoryRouter>,
    );

    const curatorLink = screen.getByRole('link', {
      name: 'Кабінет куратора (нерозглянутих handoff: 5)',
    });
    const curatorBadge = curatorLink.querySelector('.nav-badge--danger');
    expect(curatorBadge).toHaveTextContent('5');
    expect(curatorBadge).toHaveAttribute('aria-hidden', 'true');

    cleanup();

    const adminAuth = {
      user: { username: 'admin1', is_staff: true, is_curator: false },
      isAdmin: true,
      isCurator: false,
      canManageWorkspaces: true,
    };
    mockUseAuth.mockReturnValue(adminAuth);
    mockUseOptionalAuth.mockReturnValue(adminAuth);
    mockUseOptionalHandoff.mockReturnValue({
      unresolvedCount: 120,
      refreshHandoffCount: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/workspace/1']}>
        <Layout />
      </MemoryRouter>,
    );

    const adminLink = screen.getByRole('link', {
      name: 'Адміністрування (нерозглянутих handoff: 120)',
    });
    expect(adminLink.querySelector('.nav-badge--danger')).toHaveTextContent('99+');

    cleanup();

    mockUseAuth.mockReturnValue(curatorAuth);
    mockUseOptionalAuth.mockReturnValue(curatorAuth);
    mockUseOptionalHandoff.mockReturnValue({
      unresolvedCount: 3,
      refreshHandoffCount: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/admin/workspaces']}>
        <Routes>
          <Route path="/admin/*" element={<AdminLayout />} />
        </Routes>
      </MemoryRouter>,
    );

    const chatsLink = screen.getByRole('link', {
      name: 'Chats Info (нерозглянутих handoff: 3)',
    });
    const chatsBadge = chatsLink.querySelector('.nav-badge--danger');
    expect(chatsBadge).toHaveTextContent('3');
    expect(chatsBadge).toHaveAttribute('aria-hidden', 'true');

    cleanup();

    mockUseOptionalHandoff.mockReturnValue({
      unresolvedCount: 0,
      refreshHandoffCount: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/admin/workspaces']}>
        <Routes>
          <Route path="/admin/*" element={<AdminLayout />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Chats Info' }).querySelector('.nav-badge')).toBeNull();
  });
});
