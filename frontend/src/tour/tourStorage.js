import { TOUR_VERSION } from './tourSteps.js';

const KEY_PREFIX = 'zrozumiloai_tour_completed';

/**
 * Формує версіонований ключ localStorage для конкретного користувача та ролі.
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 * @param {string | null} [role]
 */
export function getTourStorageKey(userId, version = TOUR_VERSION, role = null) {
  if (userId === null || userId === undefined || userId === '') {
    return null;
  }
  if (role === 'curator') {
    return `${KEY_PREFIX}_${version}_curator_${userId}`;
  }
  return `${KEY_PREFIX}_${version}_${userId}`;
}

function withTourStorage(userId, version, role, actionLabel, operation, fallbackValue) {
  const key = getTourStorageKey(userId, version, role);
  if (!key) {
    return fallbackValue;
  }
  try {
    if (typeof localStorage === 'undefined') {
      return fallbackValue;
    }
    return operation(localStorage, key);
  } catch (err) {
    console.warn(`Failed to ${actionLabel} product tour status in localStorage:`, err);
    return fallbackValue;
  }
}

/**
 * Перевіряє, чи проходив користувач поточну версію туру.
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 * @param {string | null} [role]
 */
export function isTourCompleted(userId, version = TOUR_VERSION, role = null) {
  return withTourStorage(
    userId,
    version,
    role,
    'read',
    (storage, key) => storage.getItem(key) === '1',
    false,
  );
}

/**
 * Позначає тур як пройдений (після завершення або явного пропуску).
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 * @param {string | null} [role]
 */
export function markTourCompleted(userId, version = TOUR_VERSION, role = null) {
  withTourStorage(
    userId,
    version,
    role,
    'save',
    (storage, key) => {
      storage.setItem(key, '1');
    },
  );
}

/**
 * Скидає позначку проходження туру для вказаного користувача.
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 * @param {string | null} [role]
 */
export function resetTourCompletion(userId, version = TOUR_VERSION, role = null) {
  withTourStorage(
    userId,
    version,
    role,
    'reset',
    (storage, key) => {
      storage.removeItem(key);
    },
  );
}
