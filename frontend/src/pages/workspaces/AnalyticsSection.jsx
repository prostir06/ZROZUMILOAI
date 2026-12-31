import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { useOptionalHandoff } from '../../context/HandoffContext';
import KpiCards from '../../components/analytics/KpiCards';
import KnowledgeGapsTable from '../../components/analytics/KnowledgeGapsTable';
import QuickGapAnswerModal from '../../components/analytics/QuickGapAnswerModal';
import TimelineChart from '../../components/analytics/TimelineChart';
import '../../styles/analytics.css';

const RANGE_OPTIONS = [
  { id: 'today', label: 'Сьогодні' },
  { id: '7d', label: '7 днів' },
  { id: '30d', label: '30 днів' },
  { id: 'all', label: 'Весь час' },
];

/**
 * Workspace Analytics tab/section within workspace edit form.
 *
 * @param {Object} props
 * @param {number|string} props.workspaceId - ID of current editing workspace.
 * @param {Function} [props.onUploadMaterial] - Callback when "Додати матеріал" in KnowledgeGapsTable is triggered.
 * @param {Object|null} [props.initialAnalytics=null] - Optional initial data.
 */
export default function AnalyticsSection({
  workspaceId,
  onUploadMaterial,
  onNavigate,
  initialAnalytics = null,
}) {
  const { refreshHandoffCount } = useOptionalHandoff();
  const [range, setRange] = useState('30d');
  const [analytics, setAnalytics] = useState(initialAnalytics);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [resolvingGapId, setResolvingGapId] = useState(null);
  const [quickGap, setQuickGap] = useState(null);
  const [error, setError] = useState('');
  const analyticsSeqRef = useRef(0);

  const loadAnalytics = useCallback(
    async (selectedRange) => {
      if (!workspaceId) return;
      const seq = ++analyticsSeqRef.current;
      setLoading(true);
      setError('');
      try {
        const data = await api.getWorkspaceAnalytics(workspaceId, { range: selectedRange });
        if (seq !== analyticsSeqRef.current) return;
        setAnalytics(data);
      } catch (err) {
        if (seq !== analyticsSeqRef.current) return;
        console.error('Failed to load workspace analytics:', err);
        setError(err.message || 'Не вдалося завантажити аналітику');
      } finally {
        if (seq === analyticsSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    if (workspaceId) {
      loadAnalytics(range);
    }
  }, [loadAnalytics, range, workspaceId]);

  const handleRangeChange = (newRange) => {
    if (newRange === range) return;
    setRange(newRange);
  };

  const handleExport = async () => {
    if (!workspaceId) return;
    setExporting(true);
    setError('');
    try {
      await api.exportWorkspaceAnalyticsCsv(workspaceId, { range });
    } catch (err) {
      console.error('Failed to export workspace analytics CSV:', err);
      setError(err.message || 'Не вдалося експортувати аналітику у CSV');
    } finally {
      setExporting(false);
    }
  };

  const handleResolveGap = async (gap, targetResolved) => {
    if (!workspaceId || !gap?.id) return;
    const nextResolved = targetResolved !== undefined ? targetResolved : !gap.is_resolved;
    setResolvingGapId(gap.id);
    setError('');
    try {
      await api.resolveKnowledgeGap(workspaceId, gap.id, nextResolved);
      refreshHandoffCount?.();
      setAnalytics((prev) => {
        if (!prev || !prev.knowledge_gaps) return prev;
        return {
          ...prev,
          knowledge_gaps: prev.knowledge_gaps.map((item) =>
            item.id === gap.id
              ? {
                  ...item,
                  is_resolved: nextResolved,
                  resolved_at: nextResolved ? new Date().toISOString() : null,
                }
              : item,
          ),
        };
      });
    } catch (err) {
      console.error('Failed to update knowledge gap resolution status:', err);
      setError(err.message || 'Не вдалося оновити статус прогалини');
    } finally {
      setResolvingGapId(null);
    }
  };

  const handleTimelinePointClick = useCallback(() => {
    if (!workspaceId) return;
    const params = new URLSearchParams({ workspace_id: String(workspaceId) });
    if (range && range !== 'all') {
      params.set('range', range);
    }
    const target = `/admin/chats?${params.toString()}`;
    if (onNavigate) {
      onNavigate(target);
    } else if (typeof window !== 'undefined') {
      try {
        window.location.assign(target);
      } catch (err) {
        console.warn('Failed to navigate from TimelineChart:', err);
      }
    }
  }, [onNavigate, range, workspaceId]);

  const handleQuickGapSaved = useCallback((savedGap) => {
    refreshHandoffCount?.();
    setAnalytics((prev) => {
      if (!prev || !prev.knowledge_gaps) return prev;
      return {
        ...prev,
        knowledge_gaps: prev.knowledge_gaps.map((item) => (
          item.id === savedGap.id
            ? { ...item, is_resolved: true, resolved_at: new Date().toISOString() }
            : item
        )),
      };
    });
  }, [refreshHandoffCount]);

  return (
    <div
      className="form workspaces-section workspaces-section--analytics workspaces-section--divided"
      id="workspace-analytics-section"
    >
      <div className="analytics-header">
        <div>
          <h4 className="section__title">Аналітика та прогалини знань</h4>
          <p className="auth-card__subtitle workspaces-section__subtitle">
            Показники якості відповідей, задоволеність студентів (CSAT) та невідповіді для бази знань RAG.
          </p>
        </div>

        <div className="analytics-controls">
          <div className="analytics-range-selector" role="group" aria-label="Діапазон дат аналітики">
            {RANGE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`btn btn--sm analytics-range-btn ${
                  range === option.id ? 'analytics-range-btn--active btn--primary' : 'btn--ghost'
                }`}
                onClick={() => handleRangeChange(option.id)}
                disabled={loading}
              >
                {option.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn btn--secondary btn--sm analytics-export-btn"
            onClick={handleExport}
            disabled={loading || exporting}
            title="Завантажити детальну аналітику у форматі CSV"
          >
            {exporting ? 'Експорт…' : '📥 Експорт CSV'}
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert--error analytics-section__alert" role="alert">
          {error}
        </div>
      )}

      {loading && !analytics ? (
        <div className="page-loading analytics-section__loading">
          <div className="spinner" />
        </div>
      ) : (
        <>
          <KpiCards analytics={analytics} isLoading={loading} />

          <TimelineChart
            timeline={analytics?.timeline}
            isLoading={loading}
            onPointClick={handleTimelinePointClick}
          />

          <div className="knowledge-gaps-section">
            <div className="section__subheading knowledge-gaps-section__header">
              <h5 className="section__subtitle knowledge-gaps-section__title">
                Черга прогалин знань (Knowledge Gaps)
              </h5>
              <p className="auth-card__subtitle knowledge-gaps-section__subtitle">
                Запити студентів із низькою впевненістю або негативною оцінкою. Додайте матеріали до бази RAG нижче.
              </p>
            </div>

            <KnowledgeGapsTable
              gaps={analytics?.knowledge_gaps}
              onUploadClick={onUploadMaterial}
              onQuickAnswerClick={setQuickGap}
              onResolveClick={handleResolveGap}
              resolvingId={resolvingGapId}
            />
          </div>
          <QuickGapAnswerModal
            gap={quickGap}
            workspaceId={workspaceId}
            onClose={() => setQuickGap(null)}
            onSaved={handleQuickGapSaved}
          />
        </>
      )}
    </div>
  );
}
