import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { doesPathMatchStep, getTourRole, getTourSteps } from '../tour/tourSteps';
import { isTourCompleted, markTourCompleted } from '../tour/tourStorage';

const TourContext = createContext(null);

export function TourProvider({ children }) {
  const { user, loading, isAuthenticated, isAdmin, isCurator } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [isOpen, setIsOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const autoStartedUserRef = useRef(null);

  const userKey = user?.id ?? user?.username ?? null;
  const tourRole = getTourRole({ isAdmin: Boolean(isAdmin), isCurator: Boolean(isCurator) });
  const storageRole = tourRole === 'curator' ? 'curator' : null;
  const steps = useMemo(() => getTourSteps(tourRole), [tourRole]);
  const totalSteps = steps.length;
  const currentStep = isOpen && stepIndex >= 0 && stepIndex < totalSteps
    ? steps[stepIndex]
    : null;

  const openAtStep = useCallback((nextIndex) => {
    if (steps.length === 0) {
      return;
    }
    const boundedIndex = Math.max(0, Math.min(nextIndex, steps.length - 1));
    const targetStep = steps[boundedIndex];
    setStepIndex(boundedIndex);
    setIsOpen(true);

    if (targetStep?.route && !doesPathMatchStep(location.pathname, targetStep)) {
      navigate(targetStep.route);
    }
  }, [steps, location.pathname, navigate]);

  const completeTour = useCallback(() => {
    setIsOpen(false);
    if (storageRole) {
      markTourCompleted(userKey, undefined, storageRole);
    } else {
      markTourCompleted(userKey);
    }
  }, [userKey, storageRole]);

  const startTour = useCallback(() => {
    openAtStep(0);
  }, [openAtStep]);

  const nextStep = useCallback(() => {
    if (stepIndex >= totalSteps - 1) {
      completeTour();
      return;
    }
    openAtStep(stepIndex + 1);
  }, [stepIndex, totalSteps, completeTour, openAtStep]);

  const prevStep = useCallback(() => {
    if (stepIndex <= 0) {
      return;
    }
    openAtStep(stepIndex - 1);
  }, [stepIndex, openAtStep]);

  useEffect(() => {
    if (!isAuthenticated) {
      autoStartedUserRef.current = null;
      setIsOpen(false);
      return;
    }
    if (loading || !userKey) {
      return;
    }
    if (
      location.pathname.startsWith('/login')
      || location.pathname.startsWith('/register')
    ) {
      return;
    }
    const autoStartKey = `${userKey}:${tourRole}`;
    if (autoStartedUserRef.current === autoStartKey) {
      return;
    }
    autoStartedUserRef.current = autoStartKey;
    const completed = storageRole
      ? isTourCompleted(userKey, undefined, storageRole)
      : isTourCompleted(userKey);
    if (!completed) {
      openAtStep(0);
    } else {
      setIsOpen(false);
    }
  }, [isAuthenticated, loading, userKey, tourRole, storageRole, location.pathname, openAtStep]);

  const value = useMemo(() => ({
    isOpen,
    stepIndex,
    totalSteps,
    currentStep,
    startTour,
    nextStep,
    prevStep,
    skipTour: completeTour,
    finishTour: completeTour,
  }), [
    isOpen,
    stepIndex,
    totalSteps,
    currentStep,
    startTour,
    nextStep,
    prevStep,
    completeTour,
  ]);

  return (
    <TourContext.Provider value={value}>
      {children}
    </TourContext.Provider>
  );
}

export function useTour() {
  const context = useContext(TourContext);
  if (!context) {
    throw new Error('useTour must be used within TourProvider');
  }
  return context;
}
