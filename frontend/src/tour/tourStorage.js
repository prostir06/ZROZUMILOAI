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

function withTourStorage(userId, version, actionLabel, operation, fallbackValue) {
  const key = getTourStorageKey(userId, version);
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
 */
export function isTourCompleted(userId, version = TOUR_VERSION) {
  return withTourStorage(
    userId,
    version,
    'read',
    (storage, key) => storage.getItem(key) === '1',
    false,
  );
}

/**
 * Позначає тур як пройдений (після завершення або явного пропуску).
 * @param {string | number | null | undefined} userId
 * @param {string} [version]
 */
export function markTourCompleted(userId, version = TOUR_VERSION) {
  withTourStorage(
    userId,
    version,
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
 */
export function resetTourCompletion(userId, version = TOUR_VERSION) {
  withTourStorage(
    userId,
    version,
    'reset',
    (storage, key) => {
      storage.removeItem(key);
    },
  );
}
