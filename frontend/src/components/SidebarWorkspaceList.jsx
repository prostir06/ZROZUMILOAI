import { NavLink } from 'react-router-dom';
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
  return Boolean(chat && String(chat.workspace) === String(workspaceId));
}

export default function SidebarWorkspaceList({
  workspaces,
  chatsByWorkspace,
  allChats,
  location,
  showModelNames = false,
  onSelect,
  onRename,
  onTogglePin,
  onDelete,
}) {
  return workspaces.map((workspace) => {
    const workspaceChats = chatsByWorkspace.get(workspace.id) || [];
    const isActive = workspaceIsActive(location, workspace.id, allChats);
    const modelLabel = workspace.model_names?.join(', ') || '';

    return (
      <li key={workspace.id} className="sidebar__workspace-group">
        <NavLink
          to={`/workspace/${workspace.id}`}
          className={`sidebar__workspace-link${isActive ? ' active' : ''}`}
          onClick={onSelect}
          title={showModelNames ? modelLabel : undefined}
        >
          <span className="sidebar__workspace-name">{workspace.name}</span>
          {showModelNames && workspace.model_names?.length > 0 && (
            <span className="sidebar__workspace-model">{modelLabel}</span>
          )}
        </NavLink>
        {workspaceChats.map((chat) => (
          <SidebarChatItem
            key={chat.id}
            chat={chat}
            nested
            asListItem={false}
            onSelect={onSelect}
            onRename={onRename}
            onTogglePin={onTogglePin}
            onDelete={onDelete}
          />
        ))}
      </li>
    );
  });
}
