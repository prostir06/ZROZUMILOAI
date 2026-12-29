// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { downloadBlobResponse } from './download';

describe('downloadBlobResponse', () => {
  it('uses filename from Content-Disposition and revokes ObjectURL', async () => {
    const createObjectURL = vi.fn(() => 'blob:mock-1');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(window, 'URL', {
      configurable: true,
      value: { createObjectURL, revokeObjectURL },
    });

    const click = vi.fn();
    const remove = vi.fn();
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      if (tag === 'a') {
        return { href: '', download: '', click, remove };
      }
      return origCreateElement(tag);
    });

    const fakeResp = {
      blob: vi.fn().mockResolvedValue(new Blob(['csv'])),
      headers: { get: () => 'attachment; filename="export.csv"' },
    };

    await downloadBlobResponse(fakeResp, 'fallback.csv');
    expect(click).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-1');

    vi.restoreAllMocks();
  });

  it('falls back to fallbackFilename and still revokes ObjectURL when click throws', async () => {
    const createObjectURL = vi.fn(() => 'blob:mock-2');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(window, 'URL', {
      configurable: true,
      value: { createObjectURL, revokeObjectURL },
    });

    const createdAnchor = {
      href: '',
      download: '',
      click: vi.fn(() => {
        throw new Error('click blocked');
      }),
      remove: vi.fn(),
    };
    vi.spyOn(document, 'createElement').mockReturnValue(createdAnchor);

    const fakeResp = {
      blob: vi.fn().mockResolvedValue(new Blob(['data'])),
      headers: { get: () => '' },
    };

    await expect(downloadBlobResponse(fakeResp, 'fallback.json')).rejects.toThrow('click blocked');
    expect(createdAnchor.download).toBe('fallback.json');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-2');

    vi.restoreAllMocks();
  });
});
