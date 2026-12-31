import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useOptionalHandoff } from '../context/HandoffContext';
import { useNotifications } from '../context/NotificationContext';
import { formatChatError } from '../utils/chatError.js';

export const EXPORT_FORMATS = [
  { id: 'csv', label: 'CSV' },
  { id: 'json', label: 'JSON' },
  { id: 'jsonl', label: 'JSONL' },
  { id: 'alpaca', label: 'JSON (Alpaca)' },
];

export const PAGE_SIZE = 50;

/**
 * Manages Chats Info logs, filters, pagination, handoff resolution, export, and AI table analysis.
 *
 * @param {{ initialWorkspaces?: Array<object> }} [options]
 */
export function useWorkspaceChats({ initialWorkspaces = [] } = {}) {
  const { refreshHandoffCount } = useOptionalHandoff();
  const { confirm } = useNotifications();
  const initialSearch = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search)
    : null;
  const initialWs = initialSearch?.get('workspace_id') || '';
  const rawInitialRange = initialSearch?.get('range') || 'all';
  const initialRange = ['today', '7d', '30d', 'all'].includes(rawInitialRange)
    ? rawInitialRange
    : 'all';

  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [handoffFilter, setHandoffFilter] = useState('all');
  const [feedbackFilter, setFeedbackFilter] = useState('all');
  const [workspaceFilter, setWorkspaceFilter] = useState(initialWs);
  const [rangeFilter, setRangeFilter] = useState(initialRange);
  const [channelFilter, setChannelFilter] = useState('all');
  const [workspaces, setWorkspaces] = useState(initialWorkspaces);
  const [loading, setLoading] = useState(true);
  const [resolvingIds, setResolvingIds] = useState(() => new Set());
  const [error, setError] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const exportRef = useRef(null);
  const logsSeqRef = useRef(0);
  const analysisSeqRef = useRef(0);
  const pollTimerRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .getWorkspaces()
      .then((data) => {
        if (!cancelled && Array.isArray(data)) {
          setWorkspaces(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.error('Failed to load workspaces:', err);
          setError(err.message || 'Не вдалося завантажити робочі простори');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadLogs = useCallback(
    async (overrides = {}) => {
      const seq = ++logsSeqRef.current;
      setLoading(true);
      setError('');
      try {
        const activeWorkspace =
          overrides.workspace_id !== undefined ? overrides.workspace_id : workspaceFilter;
        const activeRange = overrides.range !== undefined ? overrides.range : rangeFilter;
        const activeHandoff =
          overrides.handoffFilter !== undefined ? overrides.handoffFilter : handoffFilter;
        const activeFeedback =
          overrides.feedbackFilter !== undefined ? overrides.feedbackFilter : feedbackFilter;
        const activeChannel =
          overrides.channelFilter !== undefined ? overrides.channelFilter : channelFilter;
        const activeOffset = overrides.offset !== undefined ? overrides.offset : offset;

        const params = {
          limit: PAGE_SIZE,
          offset: activeOffset,
          workspace_id: activeWorkspace || undefined,
          range: activeRange !== 'all' ? activeRange : undefined,
        };
        if (activeHandoff === 'unresolved') {
          params.needsHandoff = true;
          params.isResolved = false;
        } else if (activeHandoff === 'yes') {
          params.needsHandoff = true;
        } else if (activeHandoff === 'no') {
          params.needsHandoff = false;
        }
        if (activeFeedback !== 'all') params.feedback = activeFeedback;
        if (activeChannel !== 'all') params.channel = activeChannel;

        const data = await api.getWorkspaceChatLogs(params);
        if (seq !== logsSeqRef.current) return;
        setLogs(data.results || []);
        setTotal(data.count || 0);
      } catch (err) {
        if (seq !== logsSeqRef.current) return;
        console.error('Failed to load workspace chat logs:', err);
        setError(err.message || 'Не вдалося завантажити чати');
      } finally {
        if (seq === logsSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [offset, handoffFilter, feedbackFilter, workspaceFilter, rangeFilter, channelFilter],
  );

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    if (!exportOpen) return undefined;
    const handleClickOutside = (event) => {
      if (exportRef.current && !exportRef.current.contains(event.target)) {
        setExportOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportOpen]);

  const handleDelete = async (logId) => {
    const confirmed = await confirm({
      title: 'Видалити запис',
      message: 'Видалити цей запис чату?',
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;

    setError('');
    try {
      await api.deleteWorkspaceChatLog(logId);
      setLogs((prev) => prev.filter((item) => item.id !== logId));
      setTotal((prev) => Math.max(0, prev - 1));
      refreshHandoffCount();
    } catch (err) {
      console.error('Failed to delete workspace chat log:', err);
      setError(err.message || 'Помилка видалення');
    }
  };

  const handleToggleResolved = async (log) => {
    if (!log?.id || resolvingIds.has(log.id)) return;
    const nextResolved = !log.is_resolved;
    setResolvingIds((prev) => {
      const next = new Set(prev);
      next.add(log.id);
      return next;
    });
    setError('');
    try {
      const updated = await api.updateWorkspaceChatLog(log.id, { is_resolved: nextResolved });
      const resolvedValue = updated?.is_resolved ?? nextResolved;
      if (handoffFilter === 'unresolved' && resolvedValue) {
        const remainingCount = logs.filter((item) => item.id !== log.id).length;
        setLogs((prev) => prev.filter((item) => item.id !== log.id));
        setTotal((prev) => Math.max(0, prev - 1));
        if (remainingCount === 0 && offset > 0) {
          setOffset((prev) => Math.max(0, prev - PAGE_SIZE));
        }
      } else {
        setLogs((prev) => prev.map((item) => (
          item.id === log.id
            ? { ...item, ...updated, is_resolved: resolvedValue }
            : item
        )));
      }
      refreshHandoffCount();
    } catch (err) {
      console.error('Failed to update handoff resolution:', err);
      setError(err.message || 'Не вдалося оновити статус handoff');
    } finally {
      setResolvingIds((prev) => {
        const next = new Set(prev);
        next.delete(log.id);
        return next;
      });
    }
  };

  const handleClear = async () => {
    const confirmed = await confirm({
      title: 'Очистити Chats Info',
      message: 'Очистити всі записи Chats Info?',
      confirmLabel: 'Очистити',
      danger: true,
    });
    if (!confirmed) return;

    setError('');
    try {
      await api.clearWorkspaceChatLogs();
      setLogs([]);
      setTotal(0);
      setOffset(0);
      refreshHandoffCount();
    } catch (err) {
      console.error('Failed to clear workspace chat logs:', err);
      setError(err.message || 'Помилка очищення');
    }
  };

  const loadAnalysis = useCallback(async () => {
    const seq = ++analysisSeqRef.current;
    setAnalysisLoading(true);
    setAnalysisError('');
    try {
      const payload = {};
      if (handoffFilter === 'unresolved') {
        payload.needs_handoff = true;
        payload.is_resolved = false;
      } else if (handoffFilter === 'yes') {
        payload.needs_handoff = true;
      } else if (handoffFilter === 'no') {
        payload.needs_handoff = false;
      }
      if (feedbackFilter !== 'all') payload.feedback = feedbackFilter;
      if (workspaceFilter) payload.workspace_id = workspaceFilter;
      if (rangeFilter !== 'all') payload.range = rangeFilter;
      if (channelFilter !== 'all') payload.channel = channelFilter;
      let data = await api.analyzeWorkspaceChatLogs(payload);
      if (!mountedRef.current || seq !== analysisSeqRef.current) return;
      if (data?.task_id && data?.status === 'pending') {
        const taskId = data.task_id;
        const deadline = Date.now() + 180000;
        while (mountedRef.current && seq === analysisSeqRef.current && Date.now() < deadline) {
          await new Promise((resolve) => {
            pollTimerRef.current = setTimeout(resolve, 1500);
          });
          pollTimerRef.current = null;
          if (!mountedRef.current || seq !== analysisSeqRef.current) return;
          data = await api.getChatTableAnalysisStatus(taskId);
          if (data?.status === 'completed' || data?.status === 'failed') {
            break;
          }
        }
        if (!mountedRef.current || seq !== analysisSeqRef.current) return;
        if (data?.status === 'failed') {
          const err = new Error(data.error || 'Не вдалося проаналізувати таблицю');
          err.code = data.code || '';
          throw err;
        }
        if (data?.status !== 'completed') {
          throw new Error('Аналіз таблиці триває занадто довго. Спробуйте пізніше.');
        }
      }
      if (data?.status === 'failed') {
        const err = new Error(data.error || 'Не вдалося проаналізувати таблицю');
        err.code = data.code || '';
        throw err;
      }
      setAnalysis(data?.result ?? data);
    } catch (err) {
      if (!mountedRef.current || seq !== analysisSeqRef.current) return;
      console.error('Failed to analyze chat table:', err);
      setAnalysis(null);
      setAnalysisError(
        err?.code === 'ollama_busy'
          ? formatChatError(err)
          : (err.message || 'Не вдалося проаналізувати таблицю'),
      );
    } finally {
      if (mountedRef.current && seq === analysisSeqRef.current) {
        setAnalysisLoading(false);
      }
    }
  }, [feedbackFilter, handoffFilter, workspaceFilter, rangeFilter, channelFilter]);

  useEffect(() => {
    if (!analysisOpen) {
      analysisSeqRef.current += 1;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }
    loadAnalysis();
  }, [analysisOpen, loadAnalysis]);

  const exportFilters = {
    workspace_id: workspaceFilter || undefined,
    range: rangeFilter !== 'all' ? rangeFilter : undefined,
    needs_handoff:
      handoffFilter === 'yes' || handoffFilter === 'unresolved'
        ? true
        : handoffFilter === 'no'
          ? false
          : undefined,
    is_resolved: handoffFilter === 'unresolved' ? false : undefined,
    feedback: feedbackFilter !== 'all' ? feedbackFilter : undefined,
    channel: channelFilter !== 'all' ? channelFilter : undefined,
  };

  const exportItems = EXPORT_FORMATS.map((item) => ({
    ...item,
    url: typeof api.getWorkspaceChatLogsExportUrl === 'function'
      ? api.getWorkspaceChatLogsExportUrl(item.id, exportFilters)
      : undefined,
  }));

  const handleExport = async (format, overrideFilters) => {
    setExportOpen(false);
    setError('');
    try {
      await api.exportWorkspaceChatLogs(format, overrideFilters || exportFilters);
    } catch (err) {
      console.error('Failed to export workspace chat logs:', err);
      setError(err.message || 'Помилка експорту');
    }
  };

  const onWorkspaceFilterChange = (value) => {
    setOffset(0);
    setWorkspaceFilter(value);
  };

  const onRangeFilterChange = (value) => {
    setOffset(0);
    setRangeFilter(value);
  };

  const onHandoffFilterChange = (value) => {
    setOffset(0);
    setHandoffFilter(value);
  };

  const onFeedbackFilterChange = (value) => {
    setOffset(0);
    setFeedbackFilter(value);
  };

  const onChannelFilterChange = (value) => {
    setOffset(0);
    setChannelFilter(value);
  };

  const canPrev = offset > 0;
  const canNext = offset + PAGE_SIZE < total;

  return {
    logs,
    total,
    offset,
    setOffset,
    handoffFilter,
    setHandoffFilter,
    onHandoffFilterChange,
    feedbackFilter,
    setFeedbackFilter,
    onFeedbackFilterChange,
    channelFilter,
    setChannelFilter,
    onChannelFilterChange,
    workspaceFilter,
    setWorkspaceFilter,
    onWorkspaceFilterChange,
    rangeFilter,
    setRangeFilter,
    onRangeFilterChange,
    workspaces,
    setWorkspaces,
    loading,
    resolvingIds,
    error,
    exportOpen,
    setExportOpen,
    analysisOpen,
    setAnalysisOpen,
    analysis,
    analysisLoading,
    analysisError,
    exportRef,
    exportItems,
    exportFilters,
    loadLogs,
    handleDelete,
    handleToggleResolved,
    handleClear,
    loadAnalysis,
    handleExport,
    canPrev,
    canNext,
  };
}
