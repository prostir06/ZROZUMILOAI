import { useState } from 'react';
import ChatTableAnalysis from '../components/analytics/ChatTableAnalysis';
import WorkspaceChatDetailModal from '../components/chats/WorkspaceChatDetailModal';
import { useOptionalAuth } from '../context/AuthContext';
import WorkspaceChatsFilters from '../components/chats/WorkspaceChatsFilters';
import WorkspaceChatsTable, {
  CHANNEL_META,
  ChannelBadge,
} from '../components/chats/WorkspaceChatsTable';
import {
  EXPORT_FORMATS,
  PAGE_SIZE,
  useWorkspaceChats,
} from '../hooks/useWorkspaceChats';

export { CHANNEL_META, ChannelBadge, EXPORT_FORMATS, PAGE_SIZE, useWorkspaceChats };

function WorkspaceChatsPage({ initialWorkspaces } = {}) {
  const auth = useOptionalAuth();
  const isAdmin = auth?.isAdmin ?? true;
  const [inspectedLog, setInspectedLog] = useState(null);
  const {
    logs,
    total,
    setOffset,
    handoffFilter,
    onHandoffFilterChange,
    feedbackFilter,
    onFeedbackFilterChange,
    channelFilter,
    onChannelFilterChange,
    workspaceFilter,
    onWorkspaceFilterChange,
    rangeFilter,
    onRangeFilterChange,
    workspaces,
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
    handleDelete,
    handleToggleResolved,
    handleClear,
    loadAnalysis,
    handleExport,
    canPrev,
    canNext,
  } = useWorkspaceChats({ initialWorkspaces });

  return (
    <div className="page">
      <header className="page__header page__header--row" data-tour="chats-info-header">
        <div>
          <h2>Chats Info</h2>
          <p>
            Усі записані чати користувачів, відсортовані за датою створення.
          </p>
        </div>
        <div className="page__actions">
          <button
            type="button"
            className="btn btn--secondary"
            aria-expanded={analysisOpen}
            onClick={() => setAnalysisOpen((open) => !open)}
          >
            Аналітика курсів
          </button>
          <div className="dropdown" ref={exportRef}>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => setExportOpen((open) => !open)}
              aria-expanded={exportOpen}
              aria-haspopup="menu"
            >
              Експорт ▾
            </button>
            {exportOpen && (
              <div className="dropdown__menu" role="menu">
                {exportItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="dropdown__item"
                    role="menuitem"
                    data-export-url={item.url}
                    onClick={() => handleExport(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {isAdmin && (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={handleClear}
              disabled={total === 0}
            >
              Очистити чати
            </button>
          )}
        </div>
      </header>

      {error && <div className="alert alert--error" role="alert">{error}</div>}

      {analysisOpen && (
        <ChatTableAnalysis
          analysis={analysis}
          loading={analysisLoading}
          error={analysisError}
          onRefresh={loadAnalysis}
        />
      )}

      <section className="section">
        <WorkspaceChatsFilters
          workspaceFilter={workspaceFilter}
          onWorkspaceFilterChange={onWorkspaceFilterChange}
          workspaces={workspaces}
          rangeFilter={rangeFilter}
          onRangeFilterChange={onRangeFilterChange}
          channelFilter={channelFilter}
          onChannelFilterChange={onChannelFilterChange}
          handoffFilter={handoffFilter}
          onHandoffFilterChange={onHandoffFilterChange}
          feedbackFilter={feedbackFilter}
          onFeedbackFilterChange={onFeedbackFilterChange}
          shownCount={logs.length}
          total={total}
        />

        <WorkspaceChatsTable
          logs={logs}
          loading={loading}
          canPrev={canPrev}
          canNext={canNext}
          onInspect={setInspectedLog}
          onDelete={isAdmin ? handleDelete : undefined}
          onToggleResolved={handleToggleResolved}
          resolvingIds={resolvingIds}
          onPrevPage={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
          onNextPage={() => setOffset((prev) => prev + PAGE_SIZE)}
        />
      </section>
      {inspectedLog && (
        <WorkspaceChatDetailModal
          log={inspectedLog}
          workspaces={workspaces}
          onClose={() => setInspectedLog(null)}
        />
      )}
    </div>
  );
}

export default WorkspaceChatsPage;
