import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { formatHandoffBadgeCount, useOptionalHandoff } from '../context/HandoffContext';

const ADMIN_LINKS = [
  { to: '/admin/dashboard', label: 'Огляд', adminOnly: true },
  { to: '/admin/overview', label: 'Огляд', curatorOnly: true },
  { to: '/admin/workspaces', label: 'Workspaces', adminOnly: false },
  { to: '/admin/telegram-bots', label: 'Телеграм-бот', adminOnly: true },
  { to: '/admin/chats', label: 'Chats Info', adminOnly: false },
  { to: '/admin/models', label: 'Моделі', adminOnly: true },
  { to: '/admin/users', label: 'Користувачі', adminOnly: true },
  { to: '/admin/backups', label: 'Backup', adminOnly: true },
];

function AdminLayout() {
  const { isAdmin } = useAuth();
  const { unresolvedCount } = useOptionalHandoff();
  const visibleLinks = ADMIN_LINKS.filter((link) => {
    if (link.adminOnly) return isAdmin;
    if (link.curatorOnly) return !isAdmin;
    return true;
  });
  const title = isAdmin ? 'Адміністрування' : 'Кабінет куратора';

  return (
    <div className="admin-shell">
      <aside className="admin-shell__nav" aria-label={title} data-tour="admin-nav">
        <h2 className="admin-shell__title">{title}</h2>
        <ul className="admin-shell__links">
          {visibleLinks.map((link) => {
            const showBadge = link.to === '/admin/chats' && unresolvedCount > 0;
            return (
              <li key={link.to}>
                <NavLink
                  to={link.to}
                  className={({ isActive }) =>
                    `admin-shell__link${isActive ? ' admin-shell__link--active' : ''}`
                  }
                  aria-label={
                    showBadge
                      ? `${link.label} (нерозглянутих handoff: ${unresolvedCount})`
                      : undefined
                  }
                >
                  <span className="admin-shell__link-label">{link.label}</span>
                  {showBadge && (
                    <span className="nav-badge nav-badge--danger" aria-hidden="true">
                      {formatHandoffBadgeCount(unresolvedCount)}
                    </span>
                  )}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </aside>
      <div className="admin-shell__content">
        <Outlet />
      </div>
    </div>
  );
}

export default AdminLayout;
