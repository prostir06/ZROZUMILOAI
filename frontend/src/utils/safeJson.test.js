import { describe, expect, it, vi } from 'vitest';

import { safeJson } from './safeJson.js';

describe('safeJson', () => {
  it('повертає розпарсений JSON', async () => {
    const response = new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
    await expect(safeJson(response)).resolves.toEqual({ ok: true });
  });

  it('логує попередження та повертає fallback для невалідного JSON', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = new Response('not json', {
      headers: { 'Content-Type': 'text/plain' },
    });
    await expect(safeJson(response, {})).resolves.toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});
