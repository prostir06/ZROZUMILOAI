/**
 * Людинозрозумілий формат розміру файлу/моделі в байтах.
 * Повертає '—' для відсутніх або некоректних значень.
 */
export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || bytes === '') {
    return '—';
  }
  const numericBytes = Number(bytes);
  if (!Number.isFinite(numericBytes) || numericBytes < 0) {
    return '—';
  }
  if (numericBytes === 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let size = numericBytes;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i += 1;
  }
  return `${size.toFixed(1)} ${units[i]}`;
}

/**
 * Форматувати оцінку релевантності RAG у відсотки (напр. '85%').
 */
export function formatScorePercent(score, fallback = '') {
  if (score === null || score === undefined || score === '') {
    return fallback;
  }
  const numeric = Number(score);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  const normalized = numeric <= 1 ? Math.round(numeric * 100) : Math.round(numeric);
  return `${normalized}%`;
}
