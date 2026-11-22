import { describe, expect, it } from 'vitest';
import {
  computePopoverPosition,
  computeSpotlightRect,
  isRectVisibleInViewport,
  MOBILE_BREAKPOINT,
  POPOVER_GAP,
  SPOTLIGHT_PADDING,
  VIEWPORT_MARGIN,
} from './tourPositioning.js';

const DESKTOP = { width: 1280, height: 800 };
const POPOVER = { width: 340, height: 200 };

describe('tourPositioning', () => {
  it('validates element visibility in viewport and rejects off-screen/zero rects', () => {
    expect(
      isRectVisibleInViewport({ top: 100, left: 20, right: 260, bottom: 500, width: 240, height: 400 }, DESKTOP),
    ).toBe(true);
    // Схований off-canvas .sidebar на мобільних (transform: translateX(-100%))
    expect(
      isRectVisibleInViewport({ top: 64, left: -240, right: 0, bottom: 600, width: 240, height: 536 }, DESKTOP),
    ).toBe(false);
    expect(
      isRectVisibleInViewport({ top: 10, left: 10, right: 10, bottom: 50, width: 0, height: 40 }, DESKTOP),
    ).toBe(false);
    expect(
      isRectVisibleInViewport({ top: 900, left: 10, right: 100, bottom: 950, width: 90, height: 50 }, DESKTOP),
    ).toBe(false);
    expect(isRectVisibleInViewport(null, DESKTOP)).toBe(false);
  });

  it('computes padded spotlight rectangle', () => {
    const rect = computeSpotlightRect({ top: 100, left: 200, width: 300, height: 50 });
    expect(rect).toEqual({
      top: 100 - SPOTLIGHT_PADDING,
      left: 200 - SPOTLIGHT_PADDING,
      width: 300 + SPOTLIGHT_PADDING * 2,
      height: 50 + SPOTLIGHT_PADDING * 2,
    });
    expect(computeSpotlightRect(null)).toBeNull();
  });

  it('returns centered placement when target is null, off-screen, or viewport is mobile', () => {
    const centeredFromNull = computePopoverPosition(null, POPOVER, DESKTOP, 'bottom');
    expect(centeredFromNull).toEqual({
      mode: 'centered',
      placement: 'center',
      top: (DESKTOP.height - POPOVER.height) / 2,
      left: (DESKTOP.width - POPOVER.width) / 2,
    });

    const target = { top: 100, left: 40, right: 300, bottom: 160, width: 260, height: 60 };
    const mobileViewport = { width: MOBILE_BREAKPOINT - 10, height: 700 };
    const centeredMobile = computePopoverPosition(target, POPOVER, mobileViewport, 'right');
    expect(centeredMobile.mode).toBe('centered');
    expect(centeredMobile.placement).toBe('center');

    const offscreen = { top: 64, left: -240, right: 0, bottom: 500, width: 240, height: 436 };
    const centeredOffscreen = computePopoverPosition(offscreen, POPOVER, DESKTOP, 'right');
    expect(centeredOffscreen.mode).toBe('centered');
  });

  it('uses preferred placement when space permits and flips when clipped', () => {
    const midTarget = { top: 200, left: 400, right: 700, bottom: 250, width: 300, height: 50 };
    const below = computePopoverPosition(midTarget, POPOVER, DESKTOP, 'bottom');
    expect(below.mode).toBe('anchored');
    expect(below.placement).toBe('bottom');
    expect(below.top).toBe(midTarget.bottom + SPOTLIGHT_PADDING + POPOVER_GAP);

    // Ціль біля нижнього краю — bottom не вміщується, авто-фліп у top
    const bottomTarget = { top: 720, left: 400, right: 700, bottom: 770, width: 300, height: 50 };
    const flippedTop = computePopoverPosition(bottomTarget, POPOVER, DESKTOP, 'bottom');
    expect(flippedTop.mode).toBe('anchored');
    expect(flippedTop.placement).toBe('top');
    expect(flippedTop.top).toBe(bottomTarget.top - SPOTLIGHT_PADDING - POPOVER_GAP - POPOVER.height);

    // Ціль біля правого краю — right не вміщується, авто-фліп у left
    const rightEdgeTarget = { top: 200, left: 1020, right: 1240, bottom: 260, width: 220, height: 60 };
    const flippedLeft = computePopoverPosition(rightEdgeTarget, POPOVER, DESKTOP, 'right');
    expect(flippedLeft.mode).toBe('anchored');
    expect(flippedLeft.placement).toBe('left');
    expect(flippedLeft.left).toBe(rightEdgeTarget.left - SPOTLIGHT_PADDING - POPOVER_GAP - POPOVER.width);
  });

  it('clamps coordinates inside viewport margins when space is constrained', () => {
    const tightViewport = { width: 700, height: 320 };
    const tallTarget = { top: 80, left: 120, right: 420, bottom: 260, width: 300, height: 180 };
    const pos = computePopoverPosition(tallTarget, POPOVER, tightViewport, 'bottom');

    expect(pos.mode).toBe('anchored');
    expect(pos.left).toBeGreaterThanOrEqual(VIEWPORT_MARGIN);
    expect(pos.left + POPOVER.width).toBeLessThanOrEqual(tightViewport.width - VIEWPORT_MARGIN);
    expect(pos.top).toBeGreaterThanOrEqual(VIEWPORT_MARGIN);
    expect(pos.top + POPOVER.height).toBeLessThanOrEqual(tightViewport.height - VIEWPORT_MARGIN);
  });

  it('keeps top within viewport margins on short viewports when popover height exceeds viewport height', () => {
    const shortViewport = { width: 1024, height: 280 };
    const tallPopover = { width: 340, height: 420 };

    const centered = computePopoverPosition(null, tallPopover, shortViewport, 'center');
    expect(centered.mode).toBe('centered');
    expect(centered.top).toBeGreaterThanOrEqual(VIEWPORT_MARGIN);
    expect(centered.top).toBeLessThanOrEqual(shortViewport.height - VIEWPORT_MARGIN);

    const target = { top: 40, left: 100, right: 300, bottom: 90, width: 200, height: 50 };
    const anchored = computePopoverPosition(target, tallPopover, shortViewport, 'bottom');
    expect(anchored.mode).toBe('anchored');
    expect(anchored.top).toBeGreaterThanOrEqual(VIEWPORT_MARGIN);
    expect(anchored.top).toBeLessThanOrEqual(shortViewport.height - VIEWPORT_MARGIN);
  });
});
