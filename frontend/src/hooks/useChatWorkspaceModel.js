import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';

/**
 * Loads available LLM models, filters them by workspace/provider permissions,
 * and synchronizes selected workspace & model with route params.
 */
export function useChatWorkspaceModel({
  chatId,
  routeWorkspaceId,
  isAdmin,
  workspaces,
  selectedModel,
  setSelectedModel,
  selectedWorkspaceId,
  setSelectedWorkspaceId,
  manualNoWorkspaceRef,
  navigate,
}) {
  const [models, setModels] = useState([]);
  const workspaceLocked = !isAdmin;

  const activeWorkspace = useMemo(
    () => workspaces.find((ws) => String(ws.id) === String(selectedWorkspaceId)),
    [workspaces, selectedWorkspaceId],
  );

  const workspaceModels = useMemo(
    () => activeWorkspace?.model_names || [],
    [activeWorkspace],
  );

  const availableModels = useMemo(() => {
    if (isAdmin) {
      return models;
    }
    if (!activeWorkspace) {
      return [];
    }
    const provider = activeWorkspace.llm_provider || 'ollama';
    return models.filter(
      (model) => workspaceModels.includes(model.name)
        && (model.provider || 'ollama') === provider,
    );
  }, [models, activeWorkspace, isAdmin, workspaceModels]);

  useEffect(() => {
    let cancelled = false;
    api.getModels().catch((err) => {
      console.error('Failed to load models for chat:', err);
      return { models: [] };
    }).then((modelsData) => {
      if (!cancelled) {
        setModels(modelsData?.models || []);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!routeWorkspaceId || isAdmin || workspaces.length === 0) {
      return;
    }
    const allowed = workspaces.some(
      (workspace) => String(workspace.id) === String(routeWorkspaceId),
    );
    if (!allowed) {
      navigate(`/workspace/${workspaces[0].id}`, { replace: true });
    }
  }, [routeWorkspaceId, workspaces, isAdmin, navigate]);

  useEffect(() => {
    if (routeWorkspaceId) {
      manualNoWorkspaceRef.current = false;
      setSelectedWorkspaceId(routeWorkspaceId);
      return;
    }
    if (!chatId && !isAdmin) {
      setSelectedWorkspaceId('');
    }
  }, [routeWorkspaceId, chatId, isAdmin, manualNoWorkspaceRef, setSelectedWorkspaceId]);

  useEffect(() => {
    if (!workspaceLocked || !activeWorkspace || workspaceModels.length === 0) {
      return;
    }
    if (workspaceModels.includes(selectedModel)) {
      return;
    }
    setSelectedModel(workspaceModels[0]);
  }, [workspaceLocked, activeWorkspace, workspaceModels, selectedModel, setSelectedModel]);

  useEffect(() => {
    if (workspaceLocked || !selectedModel || selectedWorkspaceId || manualNoWorkspaceRef.current) {
      return;
    }
    const matches = workspaces.filter((ws) => ws.model_names?.includes(selectedModel));
    if (matches.length === 1) {
      setSelectedWorkspaceId(String(matches[0].id));
    }
  }, [selectedModel, workspaces, selectedWorkspaceId, workspaceLocked, manualNoWorkspaceRef, setSelectedWorkspaceId]);

  useEffect(() => {
    if (availableModels.length === 0) {
      return;
    }
    const isCurrentAvailable = availableModels.some((model) => model.name === selectedModel);
    if (!isCurrentAvailable) {
      setSelectedModel(availableModels[0].name);
    }
  }, [availableModels, selectedModel, setSelectedModel]);

  const handleSelectWorkspace = useCallback((value) => {
    manualNoWorkspaceRef.current = !value;
    setSelectedWorkspaceId(value);
    if (value) {
      navigate(`/workspace/${value}`, { replace: true });
      const ws = workspaces.find((w) => String(w.id) === String(value));
      if (ws?.model_names?.[0]) {
        setSelectedModel(ws.model_names[0]);
      }
    } else {
      navigate('/', { replace: true });
    }
  }, [navigate, workspaces, manualNoWorkspaceRef, setSelectedWorkspaceId, setSelectedModel]);

  return {
    models,
    workspaceLocked,
    activeWorkspace,
    availableModels,
    handleSelectWorkspace,
  };
}
