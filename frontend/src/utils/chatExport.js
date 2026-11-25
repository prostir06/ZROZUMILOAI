/**
 * Утиліти клієнтського експорту веб-діалогу в Markdown, текст, буфер обміну та файли.
 */

const MAX_FILENAME_SLUG_LENGTH = 60;

/**
 * Форматує назву джерела RAG та відсоток релевантності (узгоджено з SourceCitations.jsx).
 *
 * @param {object} source
 * @returns {string}
 */
export function formatSourceLabel(source) {
  const name = source?.document_name
    || source?.documentName
    || source?.source
    || 'Джерело';
  const rawScore = source?.score;
  if (typeof rawScore !== 'number' || Number.isNaN(rawScore)) {
    return name;
  }
  const pct = rawScore <= 1 ? Math.round(rawScore * 100) : Math.round(rawScore);
  return `${name} (${pct}%)`;
}

/**
 * Перевіряє, чи містить діалог хоча б одне непорожнє повідомлення для експорту.
 *
 * @param {Array} messages
 * @returns {boolean}
 */
export function hasExportableMessages(messages) {
  return Array.isArray(messages)
    && messages.some((msg) => Boolean(String(msg?.content ?? '').trim()));
}

function toSafeDate(exportedAt) {
  const date = exportedAt instanceof Date ? exportedAt : new Date(exportedAt);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function formatIsoDate(exportedAt) {
  const safeDate = toSafeDate(exportedAt);
  const year = safeDate.getFullYear();
  const month = String(safeDate.getMonth() + 1).padStart(2, '0');
  const day = String(safeDate.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDisplayDate(exportedAt) {
  return toSafeDate(exportedAt).toLocaleString('uk-UA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Будує безпечну назву файлу зі збереженням кирилиці й датою YYYY-MM-DD.
 *
 * @param {string} title
 * @param {string} extension
 * @param {Date|string} [exportedAt=new Date()]
 * @returns {string}
 */
export function buildExportFilename(title, extension, exportedAt = new Date()) {
  const rawSlug = String(title || '')
    .trim()
    .toLowerCase()
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-zа-яіїєґ0-9_-]+/gi, '')
    .replace(/-+/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '')
    .slice(0, MAX_FILENAME_SLUG_LENGTH)
    .replace(/-+$/g, '');

  const slug = rawSlug || 'chat';
  const ext = String(extension || 'txt').replace(/^\.+/, '');
  return `${slug}-${formatIsoDate(exportedAt)}.${ext}`;
}

function extractNonEmptyMessages(messages) {
  if (!Array.isArray(messages)) {
    return [];
  }
  return messages
    .map((msg) => ({
      role: msg?.role === 'user' ? 'user' : 'assistant',
      content: String(msg?.content ?? '').trim(),
      sources: Array.isArray(msg?.sources) ? msg.sources : [],
    }))
    .filter((msg) => Boolean(msg.content));
}

function buildMetadataEntries({ workspaceName, modelName, exportedAt }) {
  const entries = [];
  const trimmedWorkspace = String(workspaceName || '').trim();
  const trimmedModel = String(modelName || '').trim();
  if (trimmedWorkspace) {
    entries.push({ label: 'Workspace', value: trimmedWorkspace });
  }
  if (trimmedModel) {
    entries.push({ label: 'Модель', value: trimmedModel });
  }
  entries.push({ label: 'Експортовано', value: formatDisplayDate(exportedAt) });
  return entries;
}

function formatMessageBlocks(messages, { formatSpeaker, formatSourcesHeading, separateHeader }) {
  return extractNonEmptyMessages(messages).map((msg) => {
    const speaker = msg.role === 'user' ? 'Ви' : 'Помічник';
    const lines = separateHeader
      ? [formatSpeaker(speaker), '', msg.content]
      : [formatSpeaker(speaker), msg.content];
    if (msg.role === 'assistant' && msg.sources.length > 0) {
      lines.push('', formatSourcesHeading());
      msg.sources.forEach((src) => lines.push(`- ${formatSourceLabel(src)}`));
    }
    return lines.join('\n');
  });
}

/**
 * Форматує конспект діалогу у Markdown (.md).
 *
 * @param {object} [options]
 * @returns {string}
 */
export function formatChatAsMarkdown({
  title = 'Новий чат',
  workspaceName = '',
  modelName = '',
  messages = [],
  exportedAt = new Date(),
} = {}) {
  const safeTitle = String(title || '').trim() || 'Новий чат';
  const metaLines = buildMetadataEntries({ workspaceName, modelName, exportedAt })
    .map((item) => `- **${item.label}:** ${item.value}`);
  const blocks = formatMessageBlocks(messages, {
    formatSpeaker: (speaker) => `## ${speaker}`,
    formatSourcesHeading: () => '**Джерела:**',
    separateHeader: true,
  });

  const sections = [`# ${safeTitle}`, metaLines.join('\n'), '---', ...blocks];
  return sections.join('\n\n');
}

/**
 * Форматує конспект діалогу у звичайний текст (.txt).
 *
 * @param {object} [options]
 * @returns {string}
 */
export function formatChatAsText({
  title = 'Новий чат',
  workspaceName = '',
  modelName = '',
  messages = [],
  exportedAt = new Date(),
} = {}) {
  const safeTitle = String(title || '').trim() || 'Новий чат';
  const separator = '='.repeat(Math.min(Math.max(safeTitle.length, 24), 72));
  const metaLines = buildMetadataEntries({ workspaceName, modelName, exportedAt })
    .map((item) => `${item.label}: ${item.value}`);
  const blocks = formatMessageBlocks(messages, {
    formatSpeaker: (speaker) => `${speaker}:`,
    formatSourcesHeading: () => 'Джерела:',
    separateHeader: false,
  });

  return [`${safeTitle}\n${separator}`, metaLines.join('\n'), ...blocks].join('\n\n');
}

/**
 * Завантажує текстовий вміст як UTF-8 файл у браузері.
 *
 * @param {string} content
 * @param {string} filename
 * @param {string} [mimeType='text/plain']
 */
export function downloadTextFile(content, filename, mimeType = 'text/plain') {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}

/**
 * Копіює текст у буфер обміну з fallback на execCommand для HTTP-середовищ.
 *
 * @param {string} text
 * @returns {Promise<void>}
 */
export async function copyTextToClipboard(text) {
  if (typeof navigator !== 'undefined' && navigator?.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') {
    throw new Error('Не вдалося скопіювати діалог');
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  try {
    textarea.select();
    const ok = document.execCommand('copy');
    if (!ok) {
      throw new Error('Не вдалося скопіювати діалог');
    }
  } finally {
    textarea.remove();
  }
}
