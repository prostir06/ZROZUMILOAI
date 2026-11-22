import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { useTour } from '../../context/TourContext';
import {
  computePopoverPosition,
  computeSpotlightRect,
  isRectVisibleInViewport,
} from '../../tour/tourPositioning';

export const TARGET_WAIT_TIMEOUT_MS = 2500;

const DEFAULT_POPOVER_SIZE = { width: 340, height: 220 };
const FOCUSABLE_SELECTOR = [
  'button:not(:disabled)',
  '[href]',
  'input:not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getViewportSize() {
  return {
    width: window.innerWidth || document.documentElement.clientWidth || 1024,
    height: window.innerHeight || document.documentElement.clientHeight || 768,
  };
}

function areRectsEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.top === b.top
    && a.left === b.left
    && a.width === b.width
    && a.height === b.height
  );
}

function extractVisibleRect(element) {
  if (!element) {
    return null;
  }
  const raw = element.getBoundingClientRect();
  const viewport = getViewportSize();
  if (!isRectVisibleInViewport(raw, viewport)) {
    return null;
  }
  return {
    top: raw.top,
    left: raw.left,
    right: raw.right,
    bottom: raw.bottom,
    width: raw.width,
    height: raw.height,
  };
}

function isEditableTarget(element) {
  return element instanceof HTMLElement && (
    element.tagName === 'INPUT'
    || element.tagName === 'TEXTAREA'
    || element.tagName === 'SELECT'
    || element.isContentEditable
  );
}

function trapDialogFocus(event, container) {
  if (!container) {
    return;
  }
  const focusables = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR));
  if (focusables.length === 0) {
    event.preventDefault();
    container.focus({ preventScroll: true });
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  const isFocusableInside = active !== container
    && container.contains(active)
    && focusables.includes(active);

  if (event.shiftKey) {
    if (!isFocusableInside || active === first) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    }
    return;
  }
  if (!isFocusableInside || active === last) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}

function TourOverlay() {
  const {
    isOpen,
    stepIndex,
    totalSteps,
    currentStep,
    nextStep,
    prevStep,
    skipTour,
    finishTour,
  } = useTour();
  const location = useLocation();

  const [targetState, setTargetState] = useState({ stepId: null, rect: null });
  const [viewport, setViewport] = useState(() => (
    typeof window !== 'undefined' ? getViewportSize() : { width: 1280, height: 800 }
  ));
  const [popoverSize, setPopoverSize] = useState(DEFAULT_POPOVER_SIZE);

  const popoverRef = useRef(null);
  const previousFocusRef = useRef(null);
  const wasOpenRef = useRef(false);

  const targetRect = isOpen && currentStep?.target && targetState.stepId === currentStep.id
    ? targetState.rect
    : null;

  const updateTargetState = useCallback((stepId, rect) => {
    setTargetState((prev) => {
      if (prev.stepId === stepId && areRectsEqual(prev.rect, rect)) {
        return prev;
      }
      return { stepId, rect };
    });
  }, []);

  const updateTargetMeasurement = useCallback((stepId, selector, shouldScroll = false) => {
    const element = document.querySelector(selector);
    if (!element) {
      updateTargetState(stepId, null);
      return false;
    }
    if (shouldScroll && typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    updateTargetState(stepId, extractVisibleRect(element));
    return true;
  }, [updateTargetState]);

  const currentPath = location.pathname;

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') {
      return undefined;
    }
    const syncViewport = () => {
      const next = getViewportSize();
      setViewport((prev) => (
        prev.width === next.width && prev.height === next.height ? prev : next
      ));
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !currentStep || !currentPath) {
      setTargetState((prev) => (
        prev.stepId === null && prev.rect === null ? prev : { stepId: null, rect: null }
      ));
      return undefined;
    }

    if (!currentStep.target) {
      setTargetState((prev) => (
        prev.stepId === null && prev.rect === null ? prev : { stepId: null, rect: null }
      ));
      return undefined;
    }

    const stepId = currentStep.id;
    const selector = `[data-tour="${currentStep.target}"]`;
    let observer = null;
    let timeoutId = null;
    let settled = false;

    const handleTargetViewportChange = () => {
      const rect = extractVisibleRect(document.querySelector(selector));
      updateTargetState(stepId, rect);
    };

    if (updateTargetMeasurement(stepId, selector, true)) {
      settled = true;
    } else if (typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        if (!settled && updateTargetMeasurement(stepId, selector, true)) {
          settled = true;
          if (timeoutId !== null) {
            window.clearTimeout(timeoutId);
            timeoutId = null;
          }
          observer?.disconnect();
          observer = null;
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      timeoutId = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          observer?.disconnect();
          observer = null;
          updateTargetState(stepId, null);
        }
      }, TARGET_WAIT_TIMEOUT_MS);
    }

    window.addEventListener('resize', handleTargetViewportChange);
    window.addEventListener('scroll', handleTargetViewportChange, true);

    return () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      observer?.disconnect();
      window.removeEventListener('resize', handleTargetViewportChange);
      window.removeEventListener('scroll', handleTargetViewportChange, true);
    };
  }, [isOpen, currentStep, currentPath, updateTargetMeasurement, updateTargetState]);

  useLayoutEffect(() => {
    if (!isOpen || !currentStep || !popoverRef.current) {
      return;
    }
    const measured = popoverRef.current.getBoundingClientRect();
    const nextSize = {
      width: measured.width > 0 ? measured.width : DEFAULT_POPOVER_SIZE.width,
      height: measured.height > 0 ? measured.height : DEFAULT_POPOVER_SIZE.height,
    };
    setPopoverSize((prev) => (
      prev.width === nextSize.width && prev.height === nextSize.height ? prev : nextSize
    ));
  }, [isOpen, currentStep, targetRect, viewport]);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
      wasOpenRef.current = true;
      popoverRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      const prevEl = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prevEl && document.body.contains(prevEl) && typeof prevEl.focus === 'function') {
        prevEl.focus({ preventScroll: true });
      }
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        skipTour();
        return;
      }
      if (event.key === 'Tab') {
        trapDialogFocus(event, popoverRef.current);
        return;
      }
      const target = event.target;
      if (
        isEditableTarget(target)
        || (target === document && isEditableTarget(document.activeElement))
      ) {
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        nextStep();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        prevStep();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, skipTour, nextStep, prevStep]);

  const position = useMemo(() => computePopoverPosition(
    targetRect,
    popoverSize,
    viewport,
    currentStep?.placement || 'bottom',
  ), [targetRect, popoverSize, viewport, currentStep?.placement]);

  const spotlightRect = useMemo(() => (
    position.mode === 'anchored' ? computeSpotlightRect(targetRect) : null
  ), [position.mode, targetRect]);

  if (!isOpen || !currentStep || typeof document === 'undefined') {
    return null;
  }

  const isLastStep = stepIndex >= totalSteps - 1;
  const progressPercent = totalSteps > 0
    ? Math.round(((stepIndex + 1) / totalSteps) * 100)
    : 0;

  return createPortal(
    <div className="tour-layer">
      <div
        className={position.mode === 'centered' ? 'tour-backdrop' : 'tour-click-shield'}
        aria-hidden="true"
      />

      {spotlightRect && (
        <div
          className="tour-spotlight"
          aria-hidden="true"
          style={{
            top: `${spotlightRect.top}px`,
            left: `${spotlightRect.left}px`,
            width: `${spotlightRect.width}px`,
            height: `${spotlightRect.height}px`,
          }}
        />
      )}

      <div
        ref={popoverRef}
        className={`tour-popover tour-popover--${position.mode}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-step-title"
        aria-describedby="tour-step-desc"
        data-tour-mode={position.mode}
        data-tour-step={currentStep.id}
        tabIndex={-1}
        style={{
          top: `${position.top}px`,
          left: `${position.left}px`,
        }}
      >
        <div className="tour-popover__header">
          <span className="tour-popover__counter">
            Крок {stepIndex + 1} із {totalSteps}
          </span>
          <button
            type="button"
            className="tour-popover__close"
            onClick={skipTour}
            aria-label="Закрити тур"
            title="Закрити тур"
          >
            ×
          </button>
        </div>

        <div className="tour-popover__progress" aria-hidden="true">
          <div
            className="tour-popover__progress-bar"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        <h3 id="tour-step-title" className="tour-popover__title">
          {currentStep.title}
        </h3>
        <p id="tour-step-desc" className="tour-popover__description">
          {currentStep.description}
        </p>

        <div className="tour-popover__footer">
          <div className="tour-popover__footer-left">
            {!isLastStep && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={skipTour}
              >
                Пропустити
              </button>
            )}
          </div>
          <div className="tour-popover__footer-actions">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={prevStep}
              disabled={stepIndex === 0}
            >
              Назад
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={isLastStep ? finishTour : nextStep}
            >
              {isLastStep ? 'Завершити' : 'Далі'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default TourOverlay;
