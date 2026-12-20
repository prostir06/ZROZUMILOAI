/**
 * Спільний парсер Server-Sent Events (SSE) для chat/pull streaming.
 * Використовується ApiClient та може бути перевикористаний у embed.
 */

/**
 * Читати ReadableStream відповіді як SSE data: рядки.
 * @param {Response} response
 * @param {(data: object) => void} onChunk
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function consumeSSE(response, onChunk, options = {}) {
  if (!response.body) {
    throw new Error('Порожня відповідь сервера');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const signal = options.signal;

  const abort = () => {
    // reader.cancel() returns a Promise that may reject on already-errored streams.
    try {
      Promise.resolve(reader.cancel()).catch((cancelErr) => {
        console.debug('Reader cancel error:', cancelErr);
      });
    } catch (cancelErr) {
      console.debug('Reader cancel error:', cancelErr);
    }
  };

  if (signal) {
    if (signal.aborted) {
      abort();
      throw new DOMException('Aborted', 'AbortError');
    }
    signal.addEventListener('abort', abort, { once: true });
  }

  const processLine = (line) => {
    if (!line.startsWith('data: ')) {
      return;
    }
    try {
      const data = JSON.parse(line.slice(6));
      onChunk(data);
    } catch (err) {
      console.warn('Failed to parse SSE JSON chunk:', err);
    }
  };

  try {
    let doneReading = false;
    while (!doneReading) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const { done, value } = await reader.read();
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      doneReading = done;
      if (done) {
        buffer += decoder.decode();
        if (buffer) {
          for (const line of buffer.split('\n')) {
            processLine(line);
          }
          buffer = '';
        }
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        processLine(line);
      }
    }
  } finally {
    if (signal) {
      signal.removeEventListener('abort', abort);
    }
  }
}
