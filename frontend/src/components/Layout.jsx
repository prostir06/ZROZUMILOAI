import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useChats } from '../context/ChatContext';
import { formatHandoffBadgeCount, useOptionalHandoff } from '../context/HandoffContext';
import { useWorkspaces } from '../context/WorkspaceContext';
import { useTour } from '../context/TourContext';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { filterSidebarChats } from '../utils/sidebarChats';
import SettingsIcon from './icons/SettingsIcon';
import ProfileIcon from './icons/ProfileIcon';
import TourIcon from './icons/TourIcon';
import SidebarChatItem from './SidebarChatItem';

function workspaceIsActive(location, workspaceId, chats) {
  const path = location.pathname;
  if (path === `/workspace/${workspaceId}`) {
    return true;
  }
  const match = path.match(/^\/chat\/(\d+)$/);
  if (!match) {
    return false;
  }
  const chat = chats.find((item) => String(item.id) === match[1]);
  return chat && String(chat.workspace) === String(workspaceId);
}

function Layout() {
  const { user, isAdmin, canManageWorkspaces } = useAuth();
  const { unresolvedCount } = useOptionalHandoff();
  const { startTour } = useTour();
  const {
    chats,
    loading: chatsLoading,
    renameChat,
    togglePinChat,
    deleteChat,
  } = useChats();
  const { workspaces, loading: workspacesLoading } = useWorkspaces();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [isMobileDrawer, setIsMobileDrawer] = useState(
    () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 768px)').matches
      : false),
  );
  const [searchQuery, setSearchQuery] = useState('');
  const sidebarRef = useRef(null);
  const isAdminSection = location.pathname.startsWith('/admin');
  const isProfileSection = location.pathname.startsWith('/profile');

  useEffect(() => {
    if (chats.length === 0) {
      setSearchQuery('');
    }
  }, [chats.length]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(max-width: 768px)');
    const onChange = (e) => {
      setIsMobileDrawer(e.matches);
      if (!e.matches) {
        setMenuOpen(false);
      }
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  useDialogFocusTrap({
    isOpen: menuOpen && isMobileDrawer,
    containerRef: sidebarRef,
    onClose: closeMenu,
  });

  const handleTogglePinChat = useCallback((chat) => {
    if (!togglePinChat) return Promise.resolve();
    return togglePinChat(chat.id, !chat.is_pinned).catch((err) => {
      console.error('Failed to toggle chat pin:', err);
      throw err;
    });
  }, [togglePinChat]);

  const handleDeleteChat = useCallback(async (chat) => {
    await deleteChat(chat.id);
    const activeMatch = location.pathname.match(/^\/chat\/(\d+)$/);
    if (activeMatch && String(chat.id) === activeMatch[1]) {
      const target = chat.workspace ? `/workspace/${chat.workspace}` : '/';
      navigate(target, { replace: true });
      closeMenu();
    }
  }, [closeMenu, deleteChat, location.pathname, navigate]);

  const { filteredChats, matchingWorkspaceIds, isFiltering } = useMemo(
    () => filterSidebarChats(chats, workspaces, searchQuery),
    [chats, workspaces, searchQuery],
  );

  const chatsByWorkspace = useMemo(() => {
    const map = new Map();
    workspaces.forEach((workspace) => {
      map.set(workspace.id, []);
    });
    filteredChats.forEach((chat) => {
      if (chat.workspace && map.has(chat.workspace)) {
        map.get(chat.workspace).push(chat);
      }
    });
    return map;
  }, [filteredChats, workspaces]);

  const visibleWorkspaces = useMemo(
    () => (isFiltering
      ? workspaces.filter((ws) => matchingWorkspaceIds.has(String(ws.id)))
      : workspaces),
    [isFiltering, matchingWorkspaceIds, workspaces],
  );

  const orphanChats = useMemo(
    () => (isAdmin ? filteredChats.filter((chat) => !chat.workspace) : []),
    [filteredChats, isAdmin],
  );

  const showWorkspaceNav = !isAdmin && visibleWorkspaces.length > 0;
  const showEmptySearch = isFiltering && filteredChats.length === 0 && visibleWorkspaces.length === 0;

  return (
    <div className="layout">
      <header className="header">
        <div className="header__inner">
          <button
            type="button"
            className="header__menu-btn"
            aria-label={menuOpen ? 'Закрити меню' : 'Відкрити меню'}
            aria-controls="main-sidebar"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <span />
            <span />
            <span />
          </button>

          <span className="header__logo">ZROZUMILOAI</span>

          <div className="header__user">
            <span className="header__username">{user?.username}</span>
            <button
              type="button"
              className="header__tour-btn"
              onClick={startTour}
              data-tour="header-tour-btn"
              aria-label="Інтерактивний гід"
              title="Запустити інтерактивний гід"
            >
              <TourIcon />
              <span>Гід</span>
            </button>
            <NavLink
              to="/profile"
              className={`header__profile-btn${isProfileSection ? ' header__profile-btn--active' : ''}`}
              data-tour="header-profile"
              aria-label="Налаштування профілю"
              title="Налаштування профілю"
            >
              <ProfileIcon />
            </NavLink>
          </div>
        </div>
      </header>

      <div className="layout__body">
        <nav
          id="main-sidebar"
          ref={sidebarRef}
          className={`sidebar ${menuOpen ? 'sidebar--open' : ''}`}
          aria-label="Головна навігація"
          data-tour="sidebar-nav"
        >
          {chats.length > 0 && (
            <div className="sidebar__search">
              <div className="sidebar__search-field">
                <input
                  type="search"
                  className="sidebar__search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && searchQuery) {
                      e.preventDefault();
                      setSearchQuery('');
                    }
                  }}
                  placeholder="Пошук чатів…"
                  aria-label="Пошук чатів"
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="sidebar__search-clear"
                    aria-label="Очистити пошук"
                    title="Очистити"
                    onClick={() => setSearchQuery('')}
                  >
                    ×
                  </button>
                )}
              </div>
            </div>
          )}

          <ul className="sidebar__nav sidebar__nav--scroll">
            {isAdmin && (
              <li>
                <NavLink to="/" end className="sidebar__link" onClick={closeMenu}>
                  Новий чат
                </NavLink>
              </li>
            )}

            {showWorkspaceNav && visibleWorkspaces.map((workspace) => {
              const workspaceChats = chatsByWorkspace.get(workspace.id) || [];
              const isActive = workspaceIsActive(location, workspace.id, chats);

              return (
                <li key={workspace.id} className="sidebar__workspace-group">
                  <NavLink
                    to={`/workspace/${workspace.id}`}
                    className={`sidebar__workspace-link${isActive ? ' active' : ''}`}
                    onClick={closeMenu}
                    title={workspace.model_names?.join(', ') || ''}
                  >
                    <span className="sidebar__workspace-name">{workspace.name}</span>
                    {workspace.model_names?.length > 0 && (
                      <span className="sidebar__workspace-model">
                        {workspace.model_names.join(', ')}
                      </span>
                    )}
                  </NavLink>
                  {workspaceChats.map((chat) => (
                    <SidebarChatItem
                      key={chat.id}
                      chat={chat}
                      nested
                      asListItem={false}
                      onSelect={closeMenu}
                      onRename={renameChat}
                      onTogglePin={handleTogglePinChat}
                      onDelete={handleDeleteChat}
                    />
                  ))}
                </li>
              );
            })}

            {!isAdmin && !workspacesLoading && workspaces.length === 0 && (
              <li className="sidebar__empty">Немає призначених workspace</li>
            )}

            {isAdmin && visibleWorkspaces.length > 0 && (
              <>
                <li className="sidebar__section" aria-hidden="true">
                  Workspaces
                </li>
                {visibleWorkspaces.map((workspace) => {
                  const workspaceChats = chatsByWorkspace.get(workspace.id) || [];
                  const isActive = workspaceIsActive(location, workspace.id, chats);

                  return (
                    <li key={workspace.id} className="sidebar__workspace-group">
                      <NavLink
                        to={`/workspace/${workspace.id}`}
                        className={`sidebar__workspace-link${isActive ? ' active' : ''}`}
                        onClick={closeMenu}
                      >
                        <span className="sidebar__workspace-name">{workspace.name}</span>
                      </NavLink>
                      {workspaceChats.map((chat) => (
                        <SidebarChatItem
                          key={chat.id}
                          chat={chat}
                          nested
                          asListItem={false}
                          onSelect={closeMenu}
                          onRename={renameChat}
                          onTogglePin={handleTogglePinChat}
                          onDelete={handleDeleteChat}
                        />
                      ))}
                    </li>
                  );
                })}
              </>
            )}

            {isAdmin && orphanChats.length > 0 && (
              <>
                <li className="sidebar__section" aria-hidden="true">
                  Без workspace
                </li>
                {orphanChats.map((chat) => (
                  <SidebarChatItem
                    key={chat.id}
                    chat={chat}
                    onSelect={closeMenu}
                    onRename={renameChat}
                    onTogglePin={handleTogglePinChat}
                    onDelete={handleDeleteChat}
                  />
                ))}
              </>
            )}

            {isAdmin && filteredChats.length > 0 && workspaces.length === 0 && orphanChats.length === 0 && (
              <>
                <li className="sidebar__section" aria-hidden="true">
                  Збережені чати
                </li>
                {filteredChats.map((chat) => (
                  <SidebarChatItem
                    key={chat.id}
                    chat={chat}
                    onSelect={closeMenu}
                    onRename={renameChat}
                    onTogglePin={handleTogglePinChat}
                    onDelete={handleDeleteChat}
                  />
                ))}
              </>
            )}

            {showEmptySearch && (
              <li className="sidebar__empty">Нічого не знайдено</li>
            )}

            {(chatsLoading || workspacesLoading) && chats.length === 0 && (
              <li className="sidebar__chat-loading">Завантаження…</li>
            )}
          </ul>

          {canManageWorkspaces && (
            <div className="sidebar__footer">
              <NavLink
                to={isAdmin ? '/admin' : '/admin/workspaces'}
                className={`sidebar__admin-btn${isAdminSection ? ' sidebar__admin-btn--active' : ''}`}
                data-tour="sidebar-admin-btn"
                onClick={closeMenu}
                aria-label={
                  unresolvedCount > 0
                    ? `${isAdmin ? 'Адміністрування' : 'Кабінет куратора'} (нерозглянутих handoff: ${unresolvedCount})`
                    : (isAdmin ? 'Адміністрування' : 'Кабінет куратора')
                }
                title={isAdmin ? 'Адміністрування' : 'Кабінет куратора'}
              >
                <SettingsIcon />
                <span className="sidebar__admin-label">
                  {isAdmin ? 'Адміністрування' : 'Кабінет куратора'}
                </span>
                {unresolvedCount > 0 && (
                  <span className="nav-badge nav-badge--danger" aria-hidden="true">
                    {formatHandoffBadgeCount(unresolvedCount)}
                  </span>
                )}
              </NavLink>
            </div>
          )}
        </nav>

        {menuOpen && (
          <button
            type="button"
            className="sidebar-overlay"
            aria-label="Закрити меню"
            onClick={closeMenu}
          />
        )}

        <main className="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export default Layout;
