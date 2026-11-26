/**
 * Client-side case-insensitive search across saved chats and their workspaces.
 * If a query matches a workspace name, all chats inside that workspace stay visible.
 */
export function filterSidebarChats(chats = [], workspaces = [], rawQuery = '') {
  const normalizedQuery = String(rawQuery || '').trim().toLowerCase();
  if (!normalizedQuery) {
    return {
      filteredChats: chats,
      matchingWorkspaceIds: new Set(workspaces.map((ws) => String(ws.id))),
      isFiltering: false,
    };
  }

  const workspaceNameById = new Map();
  const matchingWorkspaceIds = new Set();

  workspaces.forEach((workspace) => {
    const id = String(workspace.id);
    const name = String(workspace.name || '').toLowerCase();
    workspaceNameById.set(id, name);
    if (name.includes(normalizedQuery)) {
      matchingWorkspaceIds.add(id);
    }
  });

  const filteredChats = chats.filter((chat) => {
    const titleMatches = String(chat.title || '').toLowerCase().includes(normalizedQuery);
    const workspaceId = chat.workspace ? String(chat.workspace) : '';
    const workspaceMatches = workspaceId
      ? (workspaceNameById.get(workspaceId) || '').includes(normalizedQuery)
      : false;

    if ((titleMatches || workspaceMatches) && workspaceId) {
      matchingWorkspaceIds.add(workspaceId);
    }

    return titleMatches || workspaceMatches;
  });

  return {
    filteredChats,
    matchingWorkspaceIds,
    isFiltering: true,
  };
}
