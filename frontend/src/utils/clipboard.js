/**
 * Спільні утиліти копіювання тексту в буфер обміну.
 */

/**
 * Копіює текст у буфер обміну з fallback на execCommand для HTTP-середовищ.
 *
 * @param {string} text
 * @param {string} [fallbackErrorMessage]
 * @returns {Promise<void>}
 */
export async function copyTextToClipboard(
  text,
  fallbackErrorMessage = 'Не вдалося скопіювати текст',
) {
  if (typeof navigator !== 'undefined' && navigator?.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') {
    throw new Error(fallbackErrorMessage);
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
      throw new Error(fallbackErrorMessage);
    }
  } finally {
    textarea.remove();
  }
}

/**
 * Безпечно копіює текст у буфер обміну, повертаючи boolean без викидання помилок.
 *
 * @param {string} text
 * @param {string} [logPrefix]
 * @returns {Promise<boolean>}
 */
export async function safeCopyToClipboard(
  text,
  logPrefix = 'Failed to copy to clipboard:',
) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    return false;
  } catch (err) {
    console.error(logPrefix, err);
    return false;
  }
}
