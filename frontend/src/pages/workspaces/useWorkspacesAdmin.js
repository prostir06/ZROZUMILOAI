import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';

export const emptyForm = {
  name: '',
  system_prompt: '',
  temperature: 0.7,
  user_ids: [],
  curator_ids: [],
  telegram_bot_ids: [],
  model_name: '',
  search_source: 'internal',
  meilisearch_url: '',
  meilisearch_api_key: '',
  meilisearch_index_prefix: 'tutor_',
  meilisearch_indexes: 'course_info, courseware_content',
  meilisearch_course_id: '',
  embed_greeting: '',
  embed_faq_questions: '',
};

export const parseIndexes = (value) => (value || '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);

export const formatIndexes = (indexes) => (indexes?.length ? indexes.join(', ') : '');

export function useWorkspacesAdmin({
  initialWorkspaces = [],
  initialUsers = [],
  initialModels = [],
  initialTelegramBots = [],
  initialFormMode = null,
  initialEditingId = null,
  initialForm = null,
  onWorkspacesChange = null,
  isAdmin = true,
} = {}) {
  const [workspaces, setWorkspaces] = useState(initialWorkspaces);
  const [users, setUsers] = useState(initialUsers);
  const [models, setModels] = useState(initialModels);
  const [telegramBots, setTelegramBots] = useState(initialTelegramBots);
  const [loading, setLoading] = useState(true);
  const [, setFormModeState] = useState(initialFormMode);
  const [editingId, setEditingIdState] = useState(initialEditingId);
  const [error, setError] = useState('');
  const [, setFormState] = useState(initialForm || emptyForm);

  // Mirror state in refs so async handleSave reads the latest values without stale closures.
  const formRef = useRef(initialForm || emptyForm);
  const formModeRef = useRef(initialFormMode);
  const editingIdRef = useRef(initialEditingId);

  const setForm = useCallback((action) => {
    const next = typeof action === 'function' ? action(formRef.current) : action;
    formRef.current = next;
    setFormState(next);
  }, []);

  const setFormMode = useCallback((val) => {
    formModeRef.current = val;
    setFormModeState(val);
  }, []);

  const setEditingId = useCallback((val) => {
    editingIdRef.current = val;
    setEditingIdState(val);
  }, []);
  const [widgetTokens, setWidgetTokens] = useState([]);
  const [newWidgetToken, setNewWidgetToken] = useState('');
  const [widgetTokenLabel, setWidgetTokenLabel] = useState('');
  const [widgetTokenCourseId, setWidgetTokenCourseId] = useState('');
  const [documents, setDocuments] = useState([]);
  const [uploadingDocument, setUploadingDocument] = useState(false);
  const [ragStats, setRagStats] = useState(null);

  const providerModels = models.filter(
    (model) => (model.provider || 'ollama') === 'ollama',
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (!isAdmin) {
        const workspacesData = await api.getWorkspaces();
        setWorkspaces(workspacesData);
        setUsers([]);
        setModels([]);
        setTelegramBots([]);
        return;
      }
      const [workspacesData, usersData, modelsData, telegramBotsData] = await Promise.all([
        api.getWorkspaces(),
        api.getUsers(),
        api.getModels().catch((err) => {
          console.error('Failed to load models for workspaces form:', err);
          return { models: [] };
        }),
        api.getTelegramBots().catch((err) => {
          console.error('Failed to load telegram bots for workspaces form:', err);
          return [];
        }),
      ]);
      setWorkspaces(workspacesData);
      setUsers(usersData);
      setModels(modelsData.models || []);
      setTelegramBots(telegramBotsData || []);
    } catch (err) {
      console.error('Failed to load workspaces data:', err);
      setError('Не вдалося завантажити дані');
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const resetForm = () => {
    setForm(emptyForm);
    setFormMode(null);
    setEditingId(null);
    setWidgetTokens([]);
    setNewWidgetToken('');
    setWidgetTokenLabel('');
    setWidgetTokenCourseId('');
    setDocuments([]);
    setRagStats(null);
  };

  const loadWidgetTokens = async (workspaceId) => {
    try {
      const tokens = await api.getWidgetTokens(workspaceId);
      setWidgetTokens(tokens);
    } catch (err) {
      console.error('Failed to load widget tokens:', err);
      setError(err.message || 'Не вдалося завантажити віджет-токени');
      setWidgetTokens([]);
    }
  };

  const loadDocuments = async (workspaceId) => {
    try {
      const [docs, stats] = await Promise.all([
        api.getWorkspaceDocuments(workspaceId),
        api.getWorkspaceRagStats(workspaceId).catch((err) => {
          console.error('Failed to load RAG stats:', err);
          return null;
        }),
      ]);
      setDocuments(docs);
      setRagStats(stats);
    } catch (err) {
      console.error('Failed to load workspace documents:', err);
      setError(err.message || 'Не вдалося завантажити документи');
      setDocuments([]);
      setRagStats(null);
    }
  };

  // Polling processing status after async ingest
  useEffect(() => {
    if (!editingId) {
      return undefined;
    }
    const hasProcessing = documents.some((doc) => doc.status === 'processing');
    if (!hasProcessing) {
      return undefined;
    }
    const timer = setInterval(() => {
      loadDocuments(editingId);
    }, 2500);
    return () => clearInterval(timer);
  }, [editingId, documents]);

  const openCreateForm = () => {
    if (!isAdmin) {
      return;
    }
    setError('');
    setForm(emptyForm);
    setFormMode('create');
    setEditingId(null);
  };

  const openEditForm = (workspace) => {
    setError('');
    setForm({
      name: workspace.name,
      system_prompt: workspace.system_prompt || '',
      temperature: workspace.temperature ?? 0.7,
      user_ids: workspace.users ? workspace.users.map((user) => user.id) : [],
      curator_ids: workspace.curators ? workspace.curators.map((user) => user.id) : [],
      telegram_bot_ids: (workspace.telegram_bots || []).map((bot) => bot.id),
      model_name: workspace.model_names?.[0] || '',
      search_source: workspace.search_source || 'internal',
      meilisearch_url: workspace.meilisearch_url || '',
      meilisearch_api_key: '',
      meilisearch_index_prefix: workspace.meilisearch_index_prefix || 'tutor_',
      meilisearch_indexes: formatIndexes(workspace.meilisearch_indexes) || 'course_info, courseware_content',
      meilisearch_course_id: workspace.meilisearch_course_id || '',
      embed_greeting: workspace.embed_greeting || '',
      embed_faq_questions: Array.isArray(workspace.embed_faq_questions)
        ? workspace.embed_faq_questions.join('\n')
        : '',
    });
    setFormMode('edit');
    setEditingId(workspace.id);
    if (isAdmin) {
      loadWidgetTokens(workspace.id);
    }
    loadDocuments(workspace.id);
  };

  const handleNameChange = (event) => {
    setForm((prev) => ({ ...prev, name: event.target.value }));
  };

  const handlePromptChange = (event) => {
    setForm((prev) => ({ ...prev, system_prompt: event.target.value }));
  };

  const handleTemperatureChange = (event) => {
    setForm((prev) => ({ ...prev, temperature: Number(event.target.value) }));
  };

  const toggleIdInField = (field, id) => {
    setForm((prev) => {
      const current = prev[field] || [];
      return {
        ...prev,
        [field]: current.includes(id)
          ? current.filter((itemId) => itemId !== id)
          : [...current, id],
      };
    });
  };

  const toggleUserId = (userId) => toggleIdInField('user_ids', userId);

  const toggleCuratorId = (userId) => toggleIdInField('curator_ids', userId);

  const toggleTelegramBotId = (botId) => toggleIdInField('telegram_bot_ids', botId);

  const handleModelChange = (event) => {
    setForm((prev) => ({ ...prev, model_name: event.target.value }));
  };

  const notifyWorkspacesChanged = async () => {
    if (!onWorkspacesChange) {
      return;
    }
    try {
      await onWorkspacesChange();
    } catch (err) {
      console.warn('Failed to refresh workspace context:', err);
    }
  };

  const handleSave = async (event) => {
    if (event?.preventDefault) {
      event.preventDefault();
    }
    setError('');

    const currentForm = formRef.current;
    const currentMode = formModeRef.current;
    const currentId = editingIdRef.current;

    if (!isAdmin && currentMode !== 'edit') {
      return;
    }

    const embedFaqQuestions = currentForm.embed_faq_questions
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 8);

    const baseCuratorPayload = {
      system_prompt: currentForm.system_prompt.trim(),
      temperature: currentForm.temperature,
      embed_greeting: currentForm.embed_greeting.trim(),
      embed_faq_questions: embedFaqQuestions,
    };

    const payload = isAdmin
      ? {
          ...baseCuratorPayload,
          name: currentForm.name.trim(),
          user_ids: currentForm.user_ids,
          curator_ids: currentForm.curator_ids || [],
          telegram_bot_ids: currentForm.telegram_bot_ids || [],
          model_names: currentForm.model_name ? [currentForm.model_name] : [],
          search_source: currentForm.search_source,
          meilisearch_url: currentForm.meilisearch_url.trim(),
          meilisearch_index_prefix: currentForm.meilisearch_index_prefix.trim(),
          meilisearch_indexes: parseIndexes(currentForm.meilisearch_indexes),
          meilisearch_course_id: currentForm.meilisearch_course_id.trim(),
        }
      : baseCuratorPayload;

    if (isAdmin && currentForm.meilisearch_api_key.trim()) {
      payload.meilisearch_api_key = currentForm.meilisearch_api_key.trim();
    }

    try {
      if (currentMode === 'edit') {
        await api.updateWorkspace(currentId, payload);
      } else {
        await api.createWorkspace(payload);
      }
      resetForm();
      await loadData();
      await notifyWorkspacesChanged();
    } catch (err) {
      console.error('Failed to save workspace:', err);
      setError(err.message || 'Помилка збереження workspace');
    }
  };

  const handleDelete = async (workspaceId, name) => {
    if (!isAdmin) {
      return;
    }
    if (typeof window !== 'undefined' && window.confirm && !window.confirm(`Видалити workspace "${name}"?`)) {
      return;
    }

    setError('');
    try {
      await api.deleteWorkspace(workspaceId);
      if (editingId === workspaceId) {
        resetForm();
      }
      await loadData();
      await notifyWorkspacesChanged();
    } catch (err) {
      console.error('Failed to delete workspace:', err);
      setError(err.message || 'Помилка видалення workspace');
    }
  };

  const handleCreateWidgetToken = async () => {
    if (!editingId) return;
    setError('');
    setNewWidgetToken('');
    try {
      const data = await api.createWidgetToken(
        editingId,
        widgetTokenLabel.trim(),
        widgetTokenCourseId.trim(),
      );
      setNewWidgetToken(data.token);
      setWidgetTokenLabel('');
      setWidgetTokenCourseId('');
      loadWidgetTokens(editingId);
    } catch (err) {
      console.error('Failed to create widget token:', err);
      setError(err.message || 'Помилка створення widget token');
    }
  };

  const handleDeleteWidgetToken = async (tokenId) => {
    if (!editingId) return;
    if (typeof window !== 'undefined' && window.confirm && !window.confirm('Видалити widget token? Віджет на сайті перестане працювати.')) {
      return;
    }
    setError('');
    try {
      await api.deleteWidgetToken(editingId, tokenId);
      loadWidgetTokens(editingId);
    } catch (err) {
      console.error('Failed to delete widget token:', err);
      setError(err.message || 'Помилка видалення token');
    }
  };

  const handleDocumentUpload = async (event) => {
    const file = event?.target?.files?.[0];
    if (!file || !editingId) return;

    setError('');
    setUploadingDocument(true);
    try {
      await api.uploadWorkspaceDocument(editingId, file);
      await loadDocuments(editingId);
    } catch (err) {
      console.error('Failed to upload workspace document:', err);
      setError(err.message || 'Помилка завантаження документа');
    } finally {
      setUploadingDocument(false);
      if (event?.target) {
        event.target.value = '';
      }
    }
  };

  const handleDeleteDocument = async (documentId, filename) => {
    if (!editingId) return;
    if (typeof window !== 'undefined' && window.confirm && !window.confirm(`Видалити документ "${filename}"?`)) {
      return;
    }
    setError('');
    try {
      await api.deleteWorkspaceDocument(editingId, documentId);
      loadDocuments(editingId);
    } catch (err) {
      console.error('Failed to delete workspace document:', err);
      setError(err.message || 'Помилка видалення документа');
    }
  };

  const handleRetryDocument = async (documentId) => {
    if (!editingId) return;
    setError('');
    try {
      await api.retryWorkspaceDocument(editingId, documentId);
      await loadDocuments(editingId);
    } catch (err) {
      console.error('Failed to retry document index:', err);
      setError(err.message || 'Помилка повторної індексації');
    }
  };

  const handleReindexFailed = async () => {
    if (!editingId) return;
    setError('');
    try {
      await api.reindexFailedWorkspaceDocuments(editingId);
      await loadDocuments(editingId);
    } catch (err) {
      console.error('Failed to reindex failed documents:', err);
      setError(err.message || 'Помилка reindex');
    }
  };

  const handleUploadMaterial = () => {
    if (typeof document !== 'undefined') {
      const section = document.getElementById('documents-rag-section');
      if (section) {
        section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      const input = document.getElementById('workspace_document_upload');
      if (input) {
        input.focus();
      }
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const widgetEmbedSnippet = newWidgetToken
    ? `<script src="${origin}/widget.js" data-widget-token="${newWidgetToken}" data-title="Підтримка"></script>`
    : '';

  return {
    workspaces,
    setWorkspaces,
    users,
    setUsers,
    models,
    setModels,
    telegramBots,
    setTelegramBots,
    providerModels,
    loading,
    setLoading,
    get formMode() {
      return formModeRef.current;
    },
    setFormMode,
    get editingId() {
      return editingIdRef.current;
    },
    setEditingId,
    error,
    setError,
    get form() {
      return formRef.current;
    },
    setForm,
    widgetTokens,
    setWidgetTokens,
    newWidgetToken,
    setNewWidgetToken,
    widgetTokenLabel,
    setWidgetTokenLabel,
    widgetTokenCourseId,
    setWidgetTokenCourseId,
    widgetEmbedSnippet,
    documents,
    setDocuments,
    uploadingDocument,
    ragStats,
    loadData,
    loadWidgetTokens,
    loadDocuments,
    resetForm,
    closeForm: resetForm,
    openCreate: openCreateForm,
    openCreateForm,
    openEdit: openEditForm,
    openEditForm,
    handleSave,
    handleSubmit: handleSave,
    handleDelete,
    handleNameChange,
    handlePromptChange,
    handleTemperatureChange,
    toggleUserId,
    toggleCuratorId,
    toggleTelegramBotId,
    isAdmin,
    handleModelChange,
    handleCreateWidgetToken,
    handleDeleteWidgetToken,
    handleDocumentUpload,
    handleDeleteDocument,
    handleRetryDocument,
    handleReindexFailed,
    handleUploadMaterial,
  };
}

export default useWorkspacesAdmin;
