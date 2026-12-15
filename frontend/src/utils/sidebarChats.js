function toTimestamp(value) {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Sort sidebar chats with pinned chats first, then by updated_at descending,
 * preserving original relative order when timestamps are equal or missing.
 */
export function sortSidebarChats(chats = []) {
  const safeChats = Array.isArray(chats) ? chats : [];
  return [...safeChats].sort((a, b) => {
    const pinDiff = Boolean(b?.is_pinned) - Boolean(a?.is_pinned);
    if (pinDiff !== 0) return pinDiff;

    const timeA = toTimestamp(a?.updated_at);
    const timeB = toTimestamp(b?.updated_at);
    if (timeA !== null && timeB !== null && timeA !== timeB) {
      return timeB - timeA;
    }
    return 0;
  });
}

/**
 * Client-side case-insensitive search across saved chats and their workspaces.
 * If a query matches a workspace name, all chats inside that workspace stay visible.
 */
export function filterSidebarChats(chats = [], workspaces = [], rawQuery = '') {
  const safeChats = sortSidebarChats(Array.isArray(chats) ? chats : []);
  const safeWorkspaces = Array.isArray(workspaces) ? workspaces : [];
  const normalizedQuery = String(rawQuery || '').trim().toLowerCase();
  if (!normalizedQuery) {
    return {
      filteredChats: safeChats,
      matchingWorkspaceIds: new Set(safeWorkspaces.map((ws) => String(ws.id))),
      isFiltering: false,
    };
  }

  const workspaceNameById = new Map();
  const matchingWorkspaceIds = new Set();

  safeWorkspaces.forEach((workspace) => {
    const id = String(workspace.id);
    const name = String(workspace.name || '').toLowerCase();
    workspaceNameById.set(id, name);
    if (name.includes(normalizedQuery)) {
      matchingWorkspaceIds.add(id);
    }
  });

  const filteredChats = safeChats.filter((chat) => {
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
