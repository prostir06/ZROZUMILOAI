export const MAX_FAQ_CHIPS = 8;
export const DEFAULT_EMPTY_HINT = 'Напишіть повідомлення, щоб почати розмову';
export const FAQ_EMPTY_HINT = 'Оберіть швидке питання або напишіть своє нижче';

/**
 * Повертає привітання та очищений список унікальних FAQ-питань для порожнього чату.
 * @param {object | null | undefined} workspace
 */
export function resolveWorkspaceWelcome(workspace) {
  if (!workspace) {
    return {
      isWorkspace: false,
      greeting: DEFAULT_EMPTY_HINT,
      faqQuestions: [],
    };
  }

  const customGreeting = typeof workspace.embed_greeting === 'string'
    ? workspace.embed_greeting.trim()
    : '';
  const greeting = customGreeting
    || (workspace.name ? `Вітаю! Я Помічник workspace «${workspace.name}».` : DEFAULT_EMPTY_HINT);

  const rawFaq = Array.isArray(workspace.embed_faq_questions)
    ? workspace.embed_faq_questions
    : [];
  const faqQuestions = [];
  const seen = new Set();

  for (const item of rawFaq) {
    if (typeof item !== 'string') {
      continue;
    }
    const text = item.trim();
    if (!text || seen.has(text)) {
      continue;
    }
    seen.add(text);
    faqQuestions.push(text);
    if (faqQuestions.length >= MAX_FAQ_CHIPS) {
      break;
    }
  }

  return {
    isWorkspace: true,
    greeting,
    faqQuestions,
  };
}

/**
 * Порожній стан веб-чату: привітання workspace та 1-клікові FAQ-чіпи.
 * @param {object} props
 * @param {object | null} [props.workspace=null] - Активний workspace або null
 * @param {boolean} [props.disabled=false] - Блокування кліку (немає моделі або триває генерація)
 * @param {(question: string) => void} [props.onSelectFaq] - Обробник вибору FAQ-питання
 */
export default function ChatEmptyState({
  workspace = null,
  disabled = false,
  onSelectFaq,
}) {
  const { isWorkspace, greeting, faqQuestions } = resolveWorkspaceWelcome(workspace);

  if (!isWorkspace) {
    return (
      <div className="chat-empty">
        <p>{greeting}</p>
      </div>
    );
  }

  return (
    <div className="chat-empty">
      <div className="chat-empty__card">
        <img
          src="/zrozumilo-assistant.png"
          alt=""
          className="chat-empty__avatar"
          width={44}
          height={44}
        />
        <p className="chat-empty__greeting">{greeting}</p>
        <p className="chat-empty__hint">
          {faqQuestions.length > 0 ? FAQ_EMPTY_HINT : DEFAULT_EMPTY_HINT}
        </p>
        {faqQuestions.length > 0 && (
          <div className="chat-faq" role="group" aria-label="Швидкі питання">
            {faqQuestions.map((question) => (
              <button
                key={question}
                type="button"
                className="chat-faq__chip"
                disabled={disabled}
                onClick={() => onSelectFaq?.(question)}
              >
                {question}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
