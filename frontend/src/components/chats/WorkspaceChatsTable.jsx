import { truncateText } from '../../utils/text.js';

const PROMPT_PREVIEW_LENGTH = 80;
const RESPONSE_PREVIEW_LENGTH = 120;

export const CHANNEL_META = {
  web: { label: 'Web', className: 'badge badge--web' },
  telegram: { label: 'Telegram', className: 'badge badge--telegram' },
  widget: { label: 'Widget', className: 'badge badge--widget' },
};

export function ChannelBadge({ channel }) {
  const meta = CHANNEL_META[channel || 'web'] || CHANNEL_META.web;
  return <span className={meta.className}>{meta.label}</span>;
}

export default function WorkspaceChatsTable({
  logs,
  loading,
  canPrev,
  canNext,
  onInspect,
  onDelete,
  onToggleResolved,
  resolvingId,
  resolvingIds,
  onPrevPage,
  onNextPage,
}) {
  if (loading) {
    return (
      <div className="page-loading">
        <div className="spinner" aria-label="Завантаження" />
      </div>
    );
  }

  if (logs.length === 0) {
    return (
      <>
        <p className="empty-state">Записів чатів ще немає.</p>
        {(canPrev || canNext) && (
          <div className="form__actions form__actions--spaced">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={!canPrev}
              onClick={onPrevPage}
            >
              Назад
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={!canNext}
              onClick={onNextPage}
            >
              Далі
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <div className="table-wrapper">
        <table className="table table--workspace-chats">
          <thead>
            <tr>
              <th>ID</th>
              <th>Sent By</th>
              <th>Workspace</th>
              <th>Prompt</th>
              <th>Response</th>
              <th>Feedback</th>
              <th>Handoff</th>
              <th>Sent At</th>
              {(Boolean(onDelete) || Boolean(onInspect)) && <th aria-label="Дії" />}
            </tr>
          </thead>
          <tbody>
            {logs.map((log) => (
              <tr key={log.id}>
                <td>{log.id}</td>
                <td>
                  <div className="sent-by-cell">
                    <span>{log.sent_by}</span>
                    <ChannelBadge channel={log.channel} />
                  </div>
                </td>
                <td>{log.workspace}</td>
                <td className="table__cell--truncate" title={log.prompt}>
                  {truncateText(log.prompt, PROMPT_PREVIEW_LENGTH)}
                </td>
                <td className="table__cell--truncate" title={log.response}>
                  {truncateText(log.response, RESPONSE_PREVIEW_LENGTH)}
                </td>
                <td>{log.feedback || '—'}</td>
                <td>
                  {log.needs_handoff ? (
                    <div className="handoff-cell">
                      <span
                        className={`badge ${log.is_resolved ? 'handoff-status--resolved' : 'handoff-status--pending'}`}
                      >
                        {log.is_resolved ? 'Вирішено ✓' : 'Очікує'}
                      </span>
                      {Boolean(onToggleResolved) && (
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          disabled={Boolean(resolvingIds?.has(log.id) || resolvingId === log.id)}
                          onClick={() => onToggleResolved(log)}
                        >
                          {log.is_resolved ? 'Повернути' : 'Вирішити'}
                        </button>
                      )}
                    </div>
                  ) : (
                    '—'
                  )}
                </td>
                <td>{log.sent_at}</td>
                {(Boolean(onDelete) || Boolean(onInspect)) && (
                  <td className="table__actions">
                    {Boolean(onInspect) && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => onInspect(log)}
                        aria-label={`Деталі запису ${log.id}`}
                      >
                        Деталі
                      </button>
                    )}
                    {Boolean(onDelete) && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => onDelete(log.id)}
                        aria-label={`Видалити запис ${log.id}`}
                      >
                        Видалити
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="form__actions form__actions--spaced">
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          disabled={!canPrev}
          onClick={onPrevPage}
        >
          Назад
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          disabled={!canNext}
          onClick={onNextPage}
        >
          Далі
        </button>
      </div>
    </>
  );
}
