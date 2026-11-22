export const MOBILE_BREAKPOINT = 640;
export const SPOTLIGHT_PADDING = 8;
export const POPOVER_GAP = 12;
export const VIEWPORT_MARGIN = 12;

const PLACEMENT_ORDER = {
  bottom: ['bottom', 'top', 'right', 'left'],
  top: ['top', 'bottom', 'right', 'left'],
  right: ['right', 'left', 'bottom', 'top'],
  left: ['left', 'right', 'bottom', 'top'],
};

function clamp(value, min, max) {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

/**
 * Перевіряє, чи має елемент ненульовий розмір і хоча б частково видимий у вікні.
 * Відсіює закриту off-canvas бічну панель (transform: translateX(-100%)).
 */
export function isRectVisibleInViewport(rect, viewport) {
  if (!rect || !viewport || rect.width <= 0 || rect.height <= 0) {
    return false;
  }
  const right = rect.right ?? rect.left + rect.width;
  const bottom = rect.bottom ?? rect.top + rect.height;
  return (
    right > 0
    && rect.left < viewport.width
    && bottom > 0
    && rect.top < viewport.height
  );
}

/**
 * Обчислює прямокутник підсвітки з урахуванням внутрішнього відступу.
 */
export function computeSpotlightRect(targetRect, padding = SPOTLIGHT_PADDING) {
  if (!targetRect) {
    return null;
  }
  return {
    top: targetRect.top - padding,
    left: targetRect.left - padding,
    width: targetRect.width + padding * 2,
    height: targetRect.height + padding * 2,
  };
}

function candidateCoords(spotlight, popoverSize, placement) {
  const gap = POPOVER_GAP;
  const spotlightBottom = spotlight.top + spotlight.height;
  const spotlightRight = spotlight.left + spotlight.width;

  switch (placement) {
    case 'top':
      return {
        top: spotlight.top - gap - popoverSize.height,
        left: spotlight.left + (spotlight.width - popoverSize.width) / 2,
      };
    case 'right':
      return {
        top: spotlight.top + (spotlight.height - popoverSize.height) / 2,
        left: spotlightRight + gap,
      };
    case 'left':
      return {
        top: spotlight.top + (spotlight.height - popoverSize.height) / 2,
        left: spotlight.left - gap - popoverSize.width,
      };
    case 'bottom':
    default:
      return {
        top: spotlightBottom + gap,
        left: spotlight.left + (spotlight.width - popoverSize.width) / 2,
      };
  }
}

function fitsAxisAndViewport(coords, popoverSize, viewport, placement) {
  const minX = VIEWPORT_MARGIN;
  const maxX = viewport.width - VIEWPORT_MARGIN - popoverSize.width;
  const minY = VIEWPORT_MARGIN;
  const maxY = viewport.height - VIEWPORT_MARGIN - popoverSize.height;

  if (placement === 'top' || placement === 'bottom') {
    return coords.top >= minY && coords.top <= maxY;
  }
  return coords.left >= minX && coords.left <= maxX;
}

function availableSpaceForPlacement(spotlight, viewport, placement) {
  const spotlightBottom = spotlight.top + spotlight.height;
  const spotlightRight = spotlight.left + spotlight.width;
  switch (placement) {
    case 'top':
      return spotlight.top - VIEWPORT_MARGIN - POPOVER_GAP;
    case 'bottom':
      return viewport.height - spotlightBottom - VIEWPORT_MARGIN - POPOVER_GAP;
    case 'left':
      return spotlight.left - VIEWPORT_MARGIN - POPOVER_GAP;
    case 'right':
    default:
      return viewport.width - spotlightRight - VIEWPORT_MARGIN - POPOVER_GAP;
  }
}

/**
 * Обчислює позицію діалогу туру: біля цілі з авто-фліпом або по центру екрана.
 */
export function computePopoverPosition(
  targetRect,
  popoverSize,
  viewport,
  preferredPlacement = 'bottom',
) {
  const safeViewport = {
    width: Math.max(viewport?.width || 0, 320),
    height: Math.max(viewport?.height || 0, 240),
  };
  const safePopover = {
    width: Math.min(popoverSize?.width || 340, safeViewport.width - VIEWPORT_MARGIN * 2),
    height: Math.min(popoverSize?.height || 220, safeViewport.height - VIEWPORT_MARGIN * 2),
  };

  if (
    !targetRect
    || preferredPlacement === 'center'
    || safeViewport.width < MOBILE_BREAKPOINT
    || !isRectVisibleInViewport(targetRect, safeViewport)
  ) {
    return {
      mode: 'centered',
      placement: 'center',
      top: clamp(
        (safeViewport.height - safePopover.height) / 2,
        VIEWPORT_MARGIN,
        safeViewport.height - safePopover.height - VIEWPORT_MARGIN,
      ),
      left: clamp(
        (safeViewport.width - safePopover.width) / 2,
        VIEWPORT_MARGIN,
        safeViewport.width - safePopover.width - VIEWPORT_MARGIN,
      ),
    };
  }

  const spotlight = computeSpotlightRect(targetRect, SPOTLIGHT_PADDING);
  const order = PLACEMENT_ORDER[preferredPlacement] || PLACEMENT_ORDER.bottom;

  let chosenPlacement = null;
  let chosenCoords = null;

  for (const placement of order) {
    const raw = candidateCoords(spotlight, safePopover, placement);
    if (fitsAxisAndViewport(raw, safePopover, safeViewport, placement)) {
      chosenPlacement = placement;
      chosenCoords = raw;
      break;
    }
  }

  if (!chosenPlacement) {
    chosenPlacement = order.reduce((best, current) => (
      availableSpaceForPlacement(spotlight, safeViewport, current)
        > availableSpaceForPlacement(spotlight, safeViewport, best)
        ? current
        : best
    ), order[0]);
    chosenCoords = candidateCoords(spotlight, safePopover, chosenPlacement);
  }

  return {
    mode: 'anchored',
    placement: chosenPlacement,
    top: clamp(
      chosenCoords.top,
      VIEWPORT_MARGIN,
      safeViewport.height - safePopover.height - VIEWPORT_MARGIN,
    ),
    left: clamp(
      chosenCoords.left,
      VIEWPORT_MARGIN,
      safeViewport.width - safePopover.width - VIEWPORT_MARGIN,
    ),
  };
}
