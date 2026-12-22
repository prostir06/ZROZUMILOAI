// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTextToClipboard, safeCopyToClipboard } from './clipboard.js';

describe('clipboard utilities', () => {
  const originalClipboard = navigator.clipboard;
  const originalExecCommand = document.execCommand;

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    });
    document.execCommand = originalExecCommand;
    vi.restoreAllMocks();
  });

  it('copyTextToClipboard uses navigator.clipboard.writeText when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    await copyTextToClipboard('hello');
    expect(writeText).toHaveBeenCalledWith('hello');
  });

  it('copyTextToClipboard falls back to document.execCommand when clipboard API is absent', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    document.execCommand = vi.fn().mockReturnValue(true);

    await copyTextToClipboard('fallback text');
    expect(document.execCommand).toHaveBeenCalledWith('copy');
  });

  it('copyTextToClipboard throws custom error when execCommand fails', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    document.execCommand = vi.fn().mockReturnValue(false);

    await expect(copyTextToClipboard('fail', 'Custom copy error')).rejects.toThrow('Custom copy error');
  });

  it('safeCopyToClipboard returns true on success and false on error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    expect(await safeCopyToClipboard('ok')).toBe(true);

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    expect(await safeCopyToClipboard('nope', 'Copy failed:')).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith('Copy failed:', expect.any(Error));
  });

  it('safeCopyToClipboard delegates to execCommand fallback when clipboard API is absent', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    document.execCommand = vi.fn().mockReturnValue(true);

    expect(await safeCopyToClipboard('fallback')).toBe(true);
    expect(document.execCommand).toHaveBeenCalledWith('copy');
  });
});
