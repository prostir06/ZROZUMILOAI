import { TOUR_VERSION } from './tourSteps.js';

const KEY_PREFIX = 'zrozumiloai_tour_completed';

/**
 * Формує версіонований ключ localStorage для конкретного користувача.
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 */
export function getTourStorageKey(userId, version = TOUR_VERSION) {
  if (userId === null || userId === undefined || userId === '') {
    return null;
  }
  return `${KEY_PREFIX}_${version}_${userId}`;
}

/**
 * Перевіряє, чи проходив користувач поточну версію туру.
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 */
export function isTourCompleted(userId, version = TOUR_VERSION) {
  const key = getTourStorageKey(userId, version);
  if (!key || typeof localStorage === 'undefined') {
    return false;
  }
  try {
    return localStorage.getItem(key) === '1';
  } catch (err) {
    console.warn('Failed to read product tour status from localStorage:', err);
    return false;
  }
}

/**
 * Позначає тур як пройдений (після завершення або явного пропуску).
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 */
export function markTourCompleted(userId, version = TOUR_VERSION) {
  const key = getTourStorageKey(userId, version);
  if (!key || typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(key, '1');
  } catch (err) {
    console.warn('Failed to save product tour status to localStorage:', err);
  }
}

/**
 * Скидає позначку проходження туру для вказаного користувача.
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 */
export function resetTourCompletion(userId, version = TOUR_VERSION) {
  const key = getTourStorageKey(userId, version);
  if (!key || typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.removeItem(key);
  } catch (err) {
    console.warn('Failed to reset product tour status in localStorage:', err);
  }
}
