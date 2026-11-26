import { describe, expect, it } from 'vitest';
import { filterSidebarChats } from './sidebarChats';

const WORKSPACES = [
  { id: 1, name: 'Фізика 101' },
  { id: 2, name: 'Алгебра' },
];

const CHATS = [
  { id: 10, title: 'Закони Ньютона', workspace: 1 },
  { id: 11, title: 'Термодинаміка', workspace: 1 },
  { id: 12, title: 'Інтеграли та похідні', workspace: 2 },
  { id: 13, title: 'Вільний діалог', workspace: null },
];

describe('filterSidebarChats', () => {
  it('returns all chats and workspaces when query is empty or whitespace', () => {
    const result = filterSidebarChats(CHATS, WORKSPACES, '   ');
    expect(result.isFiltering).toBe(false);
    expect(result.filteredChats).toEqual(CHATS);
    expect(Array.from(result.matchingWorkspaceIds)).toEqual(['1', '2']);
  });

  it('filters case-insensitively by chat title and includes its workspace', () => {
    const result = filterSidebarChats(CHATS, WORKSPACES, 'ньют');
    expect(result.isFiltering).toBe(true);
    expect(result.filteredChats.map((chat) => chat.id)).toEqual([10]);
    expect(Array.from(result.matchingWorkspaceIds)).toEqual(['1']);
  });

  it('includes all workspace chats when query matches the workspace name', () => {
    const result = filterSidebarChats(CHATS, WORKSPACES, 'фізик');
    expect(result.isFiltering).toBe(true);
    expect(result.filteredChats.map((chat) => chat.id)).toEqual([10, 11]);
    expect(Array.from(result.matchingWorkspaceIds)).toEqual(['1']);
  });

  it('matches orphan chats by title', () => {
    const result = filterSidebarChats(CHATS, WORKSPACES, 'вільний');
    expect(result.isFiltering).toBe(true);
    expect(result.filteredChats.map((chat) => chat.id)).toEqual([13]);
    expect(result.matchingWorkspaceIds.size).toBe(0);
  });

  it('returns empty results when nothing matches', () => {
    const result = filterSidebarChats(CHATS, WORKSPACES, 'хімія');
    expect(result.isFiltering).toBe(true);
    expect(result.filteredChats).toEqual([]);
    expect(result.matchingWorkspaceIds.size).toBe(0);
  });

  it('handles null or undefined chats and workspaces safely', () => {
    const emptyIdle = filterSidebarChats(null, null, '');
    expect(emptyIdle.isFiltering).toBe(false);
    expect(emptyIdle.filteredChats).toEqual([]);
    expect(emptyIdle.matchingWorkspaceIds.size).toBe(0);

    const emptySearch = filterSidebarChats(null, null, 'тест');
    expect(emptySearch.isFiltering).toBe(true);
    expect(emptySearch.filteredChats).toEqual([]);
    expect(emptySearch.matchingWorkspaceIds.size).toBe(0);
  });
});
