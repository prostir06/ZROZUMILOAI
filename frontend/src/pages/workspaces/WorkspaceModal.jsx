import { useEffect, useRef } from 'react';
import AnalyticsSection from './AnalyticsSection';
import DocumentsRagSection from './DocumentsRagSection';
import MeilisearchSection from './MeilisearchSection';
import WidgetTokensSection from './WidgetTokensSection';

function UserCheckboxGroup({ label, users, selectedIds, onToggle }) {
  return (
    <div className="form__group">
      <span className="form__group-label">{label}</span>
      <div className="checkbox-list">
        {users.length === 0 ? (
          <p className="empty-state">Немає користувачів</p>
        ) : (
          users.map((user) => (
            <label key={user.id} className="checkbox">
              <input
                type="checkbox"
                checked={Boolean(selectedIds?.includes(user.id))}
                onChange={() => onToggle?.(user.id)}
              />
              {user.username}
              {user.is_staff && ' (адмін)'}
            </label>
          ))
        )}
      </div>
    </div>
  );
}

export default function WorkspaceModal({
  isAdmin = true,
  formMode,
  editingId,
  form,
  setForm,
  users = [],
  providerModels = [],
  openaiModels = [],
  telegramBots = [],
  toggleTelegramBotId,
  handleNameChange,
  handlePromptChange,
  handleTemperatureChange,
  toggleUserId,
  toggleCuratorId,
  handleModelChange,
  handleSave,
  handleSubmit,
  closeForm,
  resetForm,
  onClose,
  widgetTokenLabel,
  setWidgetTokenLabel,
  widgetTokenCourseId,
  setWidgetTokenCourseId,
  handleCreateWidgetToken,
  onCreateWidgetToken,
  newWidgetToken,
  widgetEmbedSnippet,
  widgetTokens,
  saving = false,
  creatingToken = false,
  handleDeleteWidgetToken,
  onDeleteWidgetToken,
  documents,
  ragStats,
  uploadingDocument,
  handleDocumentUpload,
  onDocumentUpload,
  handleRetryDocument,
  onRetryDocument,
  handleDeleteDocument,
  onDeleteDocument,
  handleReindexFailed,
  onReindexFailed,
  handleUploadMaterial,
  onUploadMaterial,
}) {
  const sectionRef = useRef(null);
  const onFormSubmit = handleSubmit || handleSave;
  const onFormCancel = onClose || closeForm || resetForm;
  const onFormCancelRef = useRef(onFormCancel);
  onFormCancelRef.current = onFormCancel;

  useEffect(() => {
    if (!formMode || !sectionRef.current) return undefined;
    sectionRef.current.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    sectionRef.current.focus?.();
    const onKeyDown = (e) => {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !document.querySelector('[role="dialog"], [role="alertdialog"]')
      ) {
        onFormCancelRef.current?.();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [formMode, editingId]);

  if (!formMode) return null;

  const onTokenCreate = onCreateWidgetToken || handleCreateWidgetToken;
  const onTokenDelete = onDeleteWidgetToken || handleDeleteWidgetToken;
  const onDocUpload = onDocumentUpload || handleDocumentUpload;
  const onDocRetry = onRetryDocument || handleRetryDocument;
  const onDocDelete = onDeleteDocument || handleDeleteDocument;
  const onReindex = onReindexFailed || handleReindexFailed;
  const onMaterialUpload = onUploadMaterial || handleUploadMaterial;

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="section card"
      aria-labelledby="workspace-form-title"
    >
      <h3 id="workspace-form-title" className="section__title">
        {formMode === 'edit' ? 'Редагування workspace' : 'Новий workspace'}
      </h3>
      <form onSubmit={onFormSubmit} className="form">
        <div className="form__group">
          <label htmlFor="workspace_name">Назва</label>
          <input
            id="workspace_name"
            value={form.name}
            onChange={handleNameChange}
            readOnly={!isAdmin}
            disabled={!isAdmin}
            required
            maxLength={200}
            placeholder="Напр. Команда підтримки"
          />
        </div>

        <div className="form__group">
          <label htmlFor="workspace_prompt">Системний промпт</label>
          <textarea
            id="workspace_prompt"
            value={form.system_prompt}
            onChange={handlePromptChange}
            rows={4}
            maxLength={8000}
            placeholder="Інструкції для моделі в цьому workspace..."
          />
        </div>

        <div className="form__group">
          <label htmlFor="workspace_embed_greeting">Привітання чату / віджета (опційно)</label>
          <input
            id="workspace_embed_greeting"
            value={form.embed_greeting}
            onChange={(e) => setForm((prev) => ({ ...prev, embed_greeting: e.target.value }))}
            placeholder="Вітаю! Я Помічник…"
          />
        </div>

        <div className="form__group">
          <label htmlFor="workspace_embed_faq">Швидкі питання FAQ (чат, Telegram, віджет — по одному на рядок)</label>
          <textarea
            id="workspace_embed_faq"
            value={form.embed_faq_questions}
            onChange={(e) => setForm((prev) => ({ ...prev, embed_faq_questions: e.target.value }))}
            rows={3}
            placeholder={"Як зареєструватися?\nЯк отримати сертифікат?"}
          />
        </div>

        <div className="form__group">
          <label htmlFor="workspace_temperature">
            Температура: {typeof form.temperature === 'number' ? form.temperature.toFixed(1) : form.temperature}
          </label>
          <input
            id="workspace_temperature"
            type="range"
            min="0"
            max="2"
            step="0.1"
            value={form.temperature}
            onChange={handleTemperatureChange}
          />
        </div>

        {isAdmin && (
          <>
            <div className="form__row">
              <UserCheckboxGroup
                label="Користувачі"
                users={users}
                selectedIds={form.user_ids}
                onToggle={toggleUserId}
              />

              <UserCheckboxGroup
                label="Куратори (викладачі)"
                users={users}
                selectedIds={form.curator_ids}
                onToggle={toggleCuratorId}
              />

              <div className="form__group">
                <label htmlFor="workspace_llm_provider">LLM-провайдер</label>
                <select
                  id="workspace_llm_provider"
                  value={form.llm_provider || 'ollama'}
                  onChange={(e) => {
                    const nextProvider = e.target.value;
                    setForm((prev) => {
                      const shouldResetModel = (
                        nextProvider === 'ollama'
                        && prev.model_name
                        && !providerModels.some((m) => m.name === prev.model_name)
                      );
                      return {
                        ...prev,
                        llm_provider: nextProvider,
                        model_name: shouldResetModel ? '' : prev.model_name,
                      };
                    });
                  }}
                >
                  <option value="ollama">Ollama (локальний)</option>
                  <option value="openai_compat">OpenAI-сумісний (vLLM / LiteLLM)</option>
                </select>
              </div>

              {form.llm_provider === 'openai_compat' ? (
                <>
                  <div className="form__group">
                    <label htmlFor="workspace_openai_base_url">Base URL провайдера</label>
                    <input
                      id="workspace_openai_base_url"
                      type="url"
                      value={form.openai_base_url || ''}
                      onChange={(e) => setForm((prev) => ({
                        ...prev,
                        openai_base_url: e.target.value,
                      }))}
                      placeholder="https://llm.example.com/v1"
                    />
                  </div>
                  <div className="form__group">
                    <label htmlFor="workspace_openai_api_key">
                      API Key {form.openai_api_key_set ? '(збережено)' : '(опційно)'}
                    </label>
                    <input
                      id="workspace_openai_api_key"
                      type="password"
                      autoComplete="new-password"
                      value={form.openai_api_key || ''}
                      onChange={(e) => setForm((prev) => ({
                        ...prev,
                        openai_api_key: e.target.value,
                      }))}
                      placeholder={form.openai_api_key_set ? '•••••••• (залиште порожнім, щоб не змінювати)' : 'sk-...'}
                    />
                  </div>
                  <div className="form__group">
                    <label htmlFor="workspace_model">Модель</label>
                    <input
                      id="workspace_model"
                      list="workspace_openai_models_list"
                      value={form.model_name}
                      onChange={handleModelChange}
                      placeholder="Напр. Qwen/Qwen2.5-7B-Instruct"
                    />
                    {openaiModels.length > 0 && (
                      <datalist id="workspace_openai_models_list">
                        {openaiModels.map((model) => (
                          <option key={model.name} value={model.name} />
                        ))}
                      </datalist>
                    )}
                  </div>
                </>
              ) : (
                <div className="form__group">
                  <label htmlFor="workspace_model">Модель</label>
                  {providerModels.length === 0 ? (
                    <p className="empty-state">Немає встановлених моделей Ollama</p>
                  ) : (
                    <select
                      id="workspace_model"
                      value={form.model_name}
                      onChange={handleModelChange}
                    >
                      <option value="">— Не обрано —</option>
                      {providerModels.map((model) => (
                        <option key={model.name} value={model.name}>
                          {model.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>

            <div className="form__group">
              <span className="form__group-label">Телеграм-боти</span>
              <div className="checkbox-list">
                {telegramBots.length === 0 ? (
                  <p className="empty-state">
                    Немає створених Телеграм-ботів. Додайте їх у розділі «Телеграм-бот».
                  </p>
                ) : (
                  telegramBots.map((bot) => (
                    <label key={bot.id} className="checkbox">
                      <input
                        type="checkbox"
                        checked={Boolean(form.telegram_bot_ids?.includes(bot.id))}
                        onChange={() => toggleTelegramBotId?.(bot.id)}
                      />
                      <span>
                        {bot.name}
                        {bot.bot_username ? ` (@${bot.bot_username})` : ''}
                        {bot.workspace && bot.workspace !== editingId && (
                          <small className="text-muted">
                            {` (зараз у: ${bot.workspace_name})`}
                          </small>
                        )}
                      </span>
                    </label>
                  ))
                )}
              </div>
            </div>

            <MeilisearchSection form={form} setForm={setForm} />
          </>
        )}

        <div className="form__actions">
          <button type="submit" className="btn btn--primary" disabled={saving}>
            {saving ? 'Збереження...' : formMode === 'edit' ? 'Зберегти' : 'Створити'}
          </button>
          <button type="button" className="btn btn--ghost" disabled={saving} onClick={onFormCancel}>
            Скасувати
          </button>
        </div>
      </form>

      {isAdmin && formMode === 'edit' && (
        <WidgetTokensSection
          widgetTokenLabel={widgetTokenLabel}
          setWidgetTokenLabel={setWidgetTokenLabel}
          widgetTokenCourseId={widgetTokenCourseId}
          setWidgetTokenCourseId={setWidgetTokenCourseId}
          onCreateToken={onTokenCreate}
          creatingToken={creatingToken}
          newWidgetToken={newWidgetToken}
          widgetEmbedSnippet={widgetEmbedSnippet}
          widgetTokens={widgetTokens}
          onDeleteToken={onTokenDelete}
        />
      )}

      {formMode === 'edit' && (
        <DocumentsRagSection
          workspaceId={editingId}
          documents={documents}
          ragStats={ragStats}
          uploadingDocument={uploadingDocument}
          onUpload={onDocUpload}
          onRetry={onDocRetry}
          onDelete={onDocDelete}
          onReindexFailed={onReindex}
        />
      )}

      {formMode === 'edit' && (
        <AnalyticsSection
          workspaceId={editingId}
          onUploadMaterial={onMaterialUpload}
        />
      )}
    </section>
  );
}
