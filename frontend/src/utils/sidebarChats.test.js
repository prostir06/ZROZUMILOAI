import { describe, expect, it } from 'vitest';
import { filterSidebarChats, sortSidebarChats } from './sidebarChats';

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

  it('keeps pinned chats first in both unfiltered and filtered results', () => {
    const pinnedChats = [
      { id: 1, title: 'Звичайний новий', workspace: 1, is_pinned: false, updated_at: '2026-12-02T10:00:00Z' },
      { id: 2, title: 'Закріплений старий', workspace: 1, is_pinned: true, updated_at: '2026-12-01T10:00:00Z' },
      { id: 3, title: 'Закріплений новіший', workspace: 1, is_pinned: true, updated_at: '2026-12-03T10:00:00Z' },
    ];

    const unfiltered = filterSidebarChats(pinnedChats, WORKSPACES, '');
    expect(unfiltered.filteredChats.map((c) => c.id)).toEqual([3, 2, 1]);

    const filtered = filterSidebarChats(pinnedChats, WORKSPACES, 'фізика');
    expect(filtered.filteredChats.map((c) => c.id)).toEqual([3, 2, 1]);
  });
});

describe('sortSidebarChats', () => {
  it('places pinned chats before unpinned and sorts by updated_at descending', () => {
    const input = [
      { id: 1, title: 'A', is_pinned: false, updated_at: '2026-12-03T10:00:00Z' },
      { id: 2, title: 'B', is_pinned: true, updated_at: '2026-12-01T10:00:00Z' },
      { id: 3, title: 'C', is_pinned: false, updated_at: '2026-12-04T10:00:00Z' },
      { id: 4, title: 'D', is_pinned: true, updated_at: '2026-12-02T10:00:00Z' },
    ];

    const sorted = sortSidebarChats(input);
    expect(sorted.map((c) => c.id)).toEqual([4, 2, 3, 1]);
    expect(input.map((c) => c.id)).toEqual([1, 2, 3, 4]);
  });

  it('preserves original relative order when timestamps are equal or missing', () => {
    const input = [
      { id: 10, title: 'First' },
      { id: 11, title: 'Second' },
      { id: 12, title: 'Pinned', is_pinned: true },
    ];

    const sorted = sortSidebarChats(input);
    expect(sorted.map((c) => c.id)).toEqual([12, 10, 11]);
  });
});
