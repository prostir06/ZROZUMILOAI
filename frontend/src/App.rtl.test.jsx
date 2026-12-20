// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Outlet } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';

const authState = {
  isAuthenticated: false,
  isAdmin: false,
  canManageWorkspaces: false,
  allowRegistration: false,
  loading: false,
};

vi.mock('./context/AuthContext', () => ({
  useAuth: () => authState,
}));

vi.mock('./components/Layout', () => ({
  default: () => (
    <div data-testid="layout">
      <Outlet />
    </div>
  ),
}));

vi.mock('./components/AdminLayout', () => ({
  default: () => (
    <div data-testid="admin-layout">
      <Outlet />
    </div>
  ),
}));

vi.mock('./components/ProfileLayout', () => ({
  default: () => (
    <div data-testid="profile-layout">
      <Outlet />
    </div>
  ),
}));

vi.mock('./pages/LoginPage', () => ({ default: () => <div>LoginPage</div> }));
vi.mock('./pages/RegisterPage', () => ({ default: () => <div>RegisterPage</div> }));
vi.mock('./pages/ChatHomePage', () => ({ default: () => <div>ChatHomePage</div> }));
vi.mock('./pages/ChatPage', () => ({ default: () => <div>ChatPage</div> }));
vi.mock('./pages/AppearancePage', () => ({ default: () => <div>AppearancePage</div> }));
vi.mock('./pages/PasswordPage', () => ({ default: () => <div>PasswordPage</div> }));
vi.mock('./pages/DashboardPage', () => ({ default: () => <div>DashboardPage</div> }));
vi.mock('./pages/WorkspacesPage', () => ({ default: () => <div>WorkspacesPage</div> }));
vi.mock('./pages/TelegramBotsPage', () => ({ default: () => <div>TelegramBotsPage</div> }));
vi.mock('./pages/WorkspaceChatsPage', () => ({ default: () => <div>WorkspaceChatsPage</div> }));
vi.mock('./pages/ModelsPage', () => ({ default: () => <div>ModelsPage</div> }));
vi.mock('./pages/UsersPage', () => ({ default: () => <div>UsersPage</div> }));
vi.mock('./pages/BackupPage', () => ({ default: () => <div>BackupPage</div> }));

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

describe('App route guards', () => {
  beforeEach(() => {
    authState.isAuthenticated = false;
    authState.isAdmin = false;
    authState.canManageWorkspaces = false;
    authState.allowRegistration = false;
    authState.loading = false;
  });

  afterEach(() => {
    cleanup();
  });

  it('redirects unauthenticated user from / to /login', async () => {
    renderAt('/');
    expect(await screen.findByText('LoginPage')).toBeInTheDocument();
  });

  it('redirects regular user from /admin/dashboard and /admin/workspaces to /', async () => {
    authState.isAuthenticated = true;
    renderAt('/admin/dashboard');
    expect(await screen.findByText('ChatHomePage')).toBeInTheDocument();

    cleanup();
    renderAt('/admin/workspaces');
    expect(await screen.findByText('ChatHomePage')).toBeInTheDocument();
  });

  it('redirects curator from /admin/dashboard to /admin/workspaces and allows /admin/workspaces', async () => {
    authState.isAuthenticated = true;
    authState.canManageWorkspaces = true;

    renderAt('/admin/dashboard');
    expect(await screen.findByText('WorkspacesPage')).toBeInTheDocument();
  });

  it('allows admin to access /admin/dashboard', async () => {
    authState.isAuthenticated = true;
    authState.isAdmin = true;
    authState.canManageWorkspaces = true;

    renderAt('/admin/dashboard');
    expect(await screen.findByText('DashboardPage')).toBeInTheDocument();
  });

  it('gates /register behind allowRegistration', async () => {
    authState.allowRegistration = false;
    renderAt('/register');
    expect(await screen.findByText('LoginPage')).toBeInTheDocument();

    cleanup();
    authState.allowRegistration = true;
    renderAt('/register');
    expect(await screen.findByText('RegisterPage')).toBeInTheDocument();
  });
});
