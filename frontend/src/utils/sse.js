/**
 * Спільний парсер Server-Sent Events (SSE) для chat/pull streaming.
 * Використовується ApiClient та може бути перевикористаний у embed.
 */

/**
 * Читати ReadableStream відповіді як SSE data: рядки.
 * @param {Response} response
 * @param {(data: object) => void} onChunk
 * @param {{ signal?: AbortSignal, inactivityTimeoutMs?: number }} [options]
 */
export async function consumeSSE(response, onChunk, options = {}) {
  if (!response.body) {
    throw new Error('Порожня відповідь сервера');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const signal = options.signal;
  const inactivityTimeoutMs = Number(options.inactivityTimeoutMs) || 0;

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
    const cleanLine = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (!cleanLine.startsWith('data:')) {
      return;
    }
    const jsonStr = cleanLine.startsWith('data: ') ? cleanLine.slice(6) : cleanLine.slice(5);
    let data;
    try {
      data = JSON.parse(jsonStr);
    } catch (err) {
      console.warn('Failed to parse SSE JSON chunk:', err);
      return;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return;
    }
    onChunk(data);
  };

  const readWithWatchdog = () => {
    if (inactivityTimeoutMs <= 0) {
      return reader.read();
    }
    return new Promise((resolve, reject) => {
      let timer = null;
      const cleanup = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      timer = setTimeout(() => {
        cleanup();
        abort();
        reject(new Error('Час очікування відповіді вичерпано'));
      }, inactivityTimeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      reader.read().then(
        (res) => {
          cleanup();
          resolve(res);
        },
        (err) => {
          cleanup();
          reject(err);
        },
      );
    });
  };

  try {
    let doneReading = false;
    while (!doneReading) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const { done, value } = await readWithWatchdog();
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
