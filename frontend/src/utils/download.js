/**
 * Завантажити Blob-відповідь API як файл із безпечним очищенням ObjectURL.
 *
 * @param {Response} response
 * @param {string} fallbackFilename
 */
export async function downloadBlobResponse(response, fallbackFilename) {
  const blob = await response.blob();
  const disposition = response.headers?.get?.('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match?.[1] || fallbackFilename;
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  try {
    link.click();
  } finally {
    link.remove?.();
    window.URL.revokeObjectURL(url);
  }
}
