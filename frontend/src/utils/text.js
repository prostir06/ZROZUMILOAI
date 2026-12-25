/** Спільні текстові утиліти (admin + embed). */

/** Скоротити текст для превʼю в таблиці. */
export function truncateText(text, maxLength) {
  if (text == null || text === '') {
    return '—';
  }
  const str = String(text);
  const limit = Number(maxLength);
  if (!Number.isFinite(limit) || limit <= 0) {
    return '…';
  }
  if (str.length <= limit) {
    return str;
  }
  return `${str.slice(0, limit)}…`;
}
