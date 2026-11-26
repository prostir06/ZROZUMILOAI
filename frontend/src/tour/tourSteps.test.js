import { describe, expect, it } from 'vitest';
import {
  ADMIN_TOUR_STEPS,
  CURATOR_TOUR_STEPS,
  doesPathMatchStep,
  getTourRole,
  getTourSteps,
  TOUR_VERSION,
  USER_TOUR_STEPS,
} from './tourSteps.js';

const VALID_PLACEMENTS = new Set(['center', 'top', 'bottom', 'left', 'right']);

describe('tourSteps', () => {
  it('defines expected version and role-specific step counts', () => {
    expect(TOUR_VERSION).toBe('v1');
    expect(USER_TOUR_STEPS).toHaveLength(5);
    expect(CURATOR_TOUR_STEPS).toHaveLength(7);
    expect(ADMIN_TOUR_STEPS).toHaveLength(8);

    expect(getTourRole({ isAdmin: false, isCurator: false })).toBe('user');
    expect(getTourRole({ isAdmin: false, isCurator: true })).toBe('curator');
    expect(getTourRole({ isAdmin: true, isCurator: true })).toBe('admin');
    expect(getTourRole()).toBe('user');

    expect(getTourSteps(false)).toBe(USER_TOUR_STEPS);
    expect(getTourSteps(true)).toBe(ADMIN_TOUR_STEPS);
    expect(getTourSteps('user')).toBe(USER_TOUR_STEPS);
    expect(getTourSteps('curator')).toBe(CURATOR_TOUR_STEPS);
    expect(getTourSteps('admin')).toBe(ADMIN_TOUR_STEPS);
    expect(getTourSteps({ isAdmin: false, isCurator: true })).toBe(CURATOR_TOUR_STEPS);
  });

  it('has unique IDs, non-empty Ukrainian copy, and valid placements across all steps', () => {
    for (const steps of [USER_TOUR_STEPS, CURATOR_TOUR_STEPS, ADMIN_TOUR_STEPS]) {
      const ids = new Set();
      for (const step of steps) {
        expect(step.id).toBeTruthy();
        expect(ids.has(step.id)).toBe(false);
        ids.add(step.id);

        expect(typeof step.title).toBe('string');
        expect(step.title.trim().length).toBeGreaterThan(0);
        expect(typeof step.description).toBe('string');
        expect(step.description.trim().length).toBeGreaterThan(0);
        expect(VALID_PLACEMENTS.has(step.placement)).toBe(true);
        expect(Array.isArray(step.matchPrefixes)).toBe(true);
      }
    }
  });

  it('matches routes without interrupting open workspace, chat threads, or curator cabinet', () => {
    const welcomeUserStep = USER_TOUR_STEPS[0];
    expect(doesPathMatchStep('/', welcomeUserStep)).toBe(true);
    expect(doesPathMatchStep('/workspace/12', welcomeUserStep)).toBe(true);
    expect(doesPathMatchStep('/chat/5', welcomeUserStep)).toBe(true);
    expect(doesPathMatchStep('/profile/appearance', welcomeUserStep)).toBe(false);

    const curatorWelcomeStep = CURATOR_TOUR_STEPS[0];
    expect(doesPathMatchStep('/workspace/3', curatorWelcomeStep)).toBe(true);
    expect(doesPathMatchStep('/admin/workspaces', curatorWelcomeStep)).toBe(true);
    expect(doesPathMatchStep('/admin/chats', curatorWelcomeStep)).toBe(true);
    expect(doesPathMatchStep('/profile/appearance', curatorWelcomeStep)).toBe(false);

    const curatorWorkspacesStep = CURATOR_TOUR_STEPS[4];
    expect(curatorWorkspacesStep.route).toBe('/admin/workspaces');
    expect(doesPathMatchStep('/admin/workspaces', curatorWorkspacesStep)).toBe(true);
    expect(doesPathMatchStep('/workspace/3', curatorWorkspacesStep)).toBe(false);

    const adminWorkspacesStep = ADMIN_TOUR_STEPS[3];
    expect(adminWorkspacesStep.route).toBe('/admin/workspaces');
    expect(doesPathMatchStep('/admin/workspaces', adminWorkspacesStep)).toBe(true);
    expect(doesPathMatchStep('/admin/workspaces/new', adminWorkspacesStep)).toBe(true);
    expect(doesPathMatchStep('/admin/dashboard', adminWorkspacesStep)).toBe(false);
    expect(doesPathMatchStep('/', adminWorkspacesStep)).toBe(false);

    const noRouteStep = USER_TOUR_STEPS[4];
    expect(noRouteStep.route).toBeNull();
    expect(doesPathMatchStep('/profile/appearance', noRouteStep)).toBe(true);
    expect(doesPathMatchStep('/anything', noRouteStep)).toBe(true);
    expect(doesPathMatchStep('/', null)).toBe(true);
  });
});
