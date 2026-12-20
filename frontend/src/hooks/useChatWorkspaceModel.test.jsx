// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { useRef, useState } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { useChatWorkspaceModel } from './useChatWorkspaceModel';

describe('useChatWorkspaceModel', () => {
  const workspaces = [
    { id: 1, name: 'WS 1', llm_provider: 'ollama', model_names: ['llama3', 'gemma3'] },
    { id: 2, name: 'WS 2', llm_provider: 'ollama', model_names: ['mistral'] },
  ];

  beforeEach(() => {
    vi.spyOn(api, 'getModels').mockResolvedValue({
      models: [
        { name: 'llama3', provider: 'ollama' },
        { name: 'gemma3', provider: 'ollama' },
        { name: 'mistral', provider: 'ollama' },
      ],
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('filters availableModels for non-admin by activeWorkspace and returns all models for admin', async () => {
    const navigate = vi.fn();

    const { result, rerender } = renderHook(
      ({ isAdmin, routeWorkspaceId }) => {
        const [selectedModel, setSelectedModel] = useState('');
        const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(routeWorkspaceId || '');
        const manualNoWorkspaceRef = useRef(false);
        const hook = useChatWorkspaceModel({
          chatId: undefined,
          routeWorkspaceId,
          isAdmin,
          workspaces,
          selectedModel,
          setSelectedModel,
          selectedWorkspaceId,
          setSelectedWorkspaceId,
          manualNoWorkspaceRef,
          navigate,
        });
        return { ...hook, selectedModel, selectedWorkspaceId };
      },
      { initialProps: { isAdmin: false, routeWorkspaceId: '1' } },
    );

    await waitFor(() => {
      expect(result.current.availableModels.map((m) => m.name)).toEqual(['llama3', 'gemma3']);
    });
    expect(result.current.workspaceLocked).toBe(true);

    rerender({ isAdmin: true, routeWorkspaceId: '1' });
    await waitFor(() => {
      expect(result.current.availableModels.map((m) => m.name)).toEqual(['llama3', 'gemma3', 'mistral']);
    });
    expect(result.current.workspaceLocked).toBe(false);
  });

  it('redirects non-admin to first allowed workspace when routeWorkspaceId is not permitted', async () => {
    const navigate = vi.fn();

    renderHook(() => {
      const [selectedModel, setSelectedModel] = useState('');
      const [selectedWorkspaceId, setSelectedWorkspaceId] = useState('999');
      const manualNoWorkspaceRef = useRef(false);
      return useChatWorkspaceModel({
        chatId: undefined,
        routeWorkspaceId: '999',
        isAdmin: false,
        workspaces,
        selectedModel,
        setSelectedModel,
        selectedWorkspaceId,
        setSelectedWorkspaceId,
        manualNoWorkspaceRef,
        navigate,
      });
    });

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith('/workspace/1', { replace: true });
    });
  });

  it('handleSelectWorkspace navigates and updates model or clears workspace', async () => {
    const navigate = vi.fn();
    let manualRef;

    const { result } = renderHook(() => {
      const [selectedModel, setSelectedModel] = useState('');
      const [selectedWorkspaceId, setSelectedWorkspaceId] = useState('');
      const manualNoWorkspaceRef = useRef(false);
      manualRef = manualNoWorkspaceRef;
      const hook = useChatWorkspaceModel({
        chatId: undefined,
        routeWorkspaceId: undefined,
        isAdmin: true,
        workspaces,
        selectedModel,
        setSelectedModel,
        selectedWorkspaceId,
        setSelectedWorkspaceId,
        manualNoWorkspaceRef,
        navigate,
      });
      return { ...hook, selectedModel, selectedWorkspaceId };
    });

    await waitFor(() => {
      expect(result.current.availableModels.length).toBe(3);
    });

    act(() => {
      result.current.handleSelectWorkspace('2');
    });
    expect(navigate).toHaveBeenCalledWith('/workspace/2', { replace: true });
    expect(result.current.selectedWorkspaceId).toBe('2');
    expect(result.current.selectedModel).toBe('mistral');
    expect(manualRef.current).toBe(false);

    act(() => {
      result.current.handleSelectWorkspace('');
    });
    expect(navigate).toHaveBeenCalledWith('/', { replace: true });
    expect(manualRef.current).toBe(true);
  });
});
