/**
 * Людинозрозумілий формат розміру файлу/моделі в байтах.
 * Повертає '—' для відсутніх або некоректних значень.
 */
export function formatBytes(bytes) {
  const numericBytes = Number(bytes);
  if (!bytes || !Number.isFinite(numericBytes) || numericBytes < 0) {
    return '—';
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
