import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getTourStorageKey,
  isTourCompleted,
  markTourCompleted,
  resetTourCompletion,
} from './tourStorage.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

describe('tourStorage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('builds versioned keys and ignores null/undefined/empty userIds', () => {
    expect(getTourStorageKey(42, 'v1')).toBe('zrozumiloai_tour_completed_v1_42');
    expect(getTourStorageKey(0, 'v1')).toBe('zrozumiloai_tour_completed_v1_0');
    expect(getTourStorageKey(null, 'v1')).toBeNull();
    expect(getTourStorageKey(undefined, 'v1')).toBeNull();
    expect(getTourStorageKey('', 'v1')).toBeNull();
  });

  it('tracks completion per user and version independently', () => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    expect(isTourCompleted(7)).toBe(false);
    markTourCompleted(7);
    expect(isTourCompleted(7)).toBe(true);
    expect(isTourCompleted(8)).toBe(false);
    expect(isTourCompleted(7, 'v2')).toBe(false);

    resetTourCompletion(7);
    expect(isTourCompleted(7)).toBe(false);
  });

  it('builds role-scoped curator key without changing legacy keys and tracks curator completion independently', () => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    expect(getTourStorageKey(42, 'v1')).toBe('zrozumiloai_tour_completed_v1_42');
    expect(getTourStorageKey(42, 'v1', 'user')).toBe('zrozumiloai_tour_completed_v1_42');
    expect(getTourStorageKey(42, 'v1', 'admin')).toBe('zrozumiloai_tour_completed_v1_42');
    expect(getTourStorageKey(42, 'v1', 'curator')).toBe('zrozumiloai_tour_completed_v1_curator_42');
    expect(getTourStorageKey('', 'v1', 'curator')).toBeNull();

    markTourCompleted(42);
    expect(isTourCompleted(42)).toBe(true);
    expect(isTourCompleted(42, 'v1', 'curator')).toBe(false);

    markTourCompleted(42, 'v1', 'curator');
    expect(isTourCompleted(42, 'v1', 'curator')).toBe(true);

    resetTourCompletion(42, 'v1', 'curator');
    expect(isTourCompleted(42, 'v1', 'curator')).toBe(false);
    expect(isTourCompleted(42)).toBe(true);
  });

  it('logs console.warn and never throws when localStorage throws', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('localStorage', {
      getItem() {
        throw new Error('storage blocked');
      },
      setItem() {
        throw new Error('quota exceeded');
      },
      removeItem() {
        throw new Error('remove blocked');
      },
    });

    expect(isTourCompleted(5)).toBe(false);
    expect(() => markTourCompleted(5)).not.toThrow();
    expect(() => resetTourCompletion(5)).not.toThrow();
    expect(warnSpy).toHaveBeenCalledTimes(3);
  });

  it('logs console.warn and never throws when localStorage getter throws SecurityError', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    try {
      expect(isTourCompleted(5)).toBe(false);
      expect(() => markTourCompleted(5)).not.toThrow();
      expect(() => resetTourCompletion(5)).not.toThrow();
      expect(warnSpy).toHaveBeenCalledTimes(3);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      } else {
        delete globalThis.localStorage;
      }
    }
  });
});
