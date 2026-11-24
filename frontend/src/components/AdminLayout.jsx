import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const ADMIN_LINKS = [
  { to: '/admin/dashboard', label: 'Огляд', adminOnly: true },
  { to: '/admin/workspaces', label: 'Workspaces', adminOnly: false },
  { to: '/admin/telegram-bots', label: 'Телеграм-бот', adminOnly: true },
  { to: '/admin/chats', label: 'Chats Info', adminOnly: false },
  { to: '/admin/models', label: 'Моделі', adminOnly: true },
  { to: '/admin/users', label: 'Користувачі', adminOnly: true },
  { to: '/admin/backups', label: 'Backup', adminOnly: true },
];

function AdminLayout() {
  const { isAdmin } = useAuth();
  const visibleLinks = ADMIN_LINKS.filter((link) => isAdmin || !link.adminOnly);
  const title = isAdmin ? 'Адміністрування' : 'Кабінет куратора';

  return (
    <div className="admin-shell">
      <aside className="admin-shell__nav" aria-label={title} data-tour="admin-nav">
        <h2 className="admin-shell__title">{title}</h2>
        <ul className="admin-shell__links">
          {visibleLinks.map((link) => (
            <li key={link.to}>
              <NavLink
                to={link.to}
                className={({ isActive }) =>
                  `admin-shell__link${isActive ? ' admin-shell__link--active' : ''}`
                }
              >
                {link.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </aside>
      <div className="admin-shell__content">
        <Outlet />
      </div>
    </div>
  );
}

export default AdminLayout;
