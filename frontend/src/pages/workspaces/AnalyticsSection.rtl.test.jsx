// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/client';
import * as HandoffContextModule from '../../context/HandoffContext';
import AnalyticsSection from './AnalyticsSection';

function buildAnalytics(overrides = {}) {
  return {
    total_queries: 25,
    unique_users: 8,
    channels: { web: 12, telegram: 9, widget: 4 },
    csat_score: 85,
    feedback_up: 17,
    feedback_down: 3,
    handoff_rate: 12,
    handoff_count: 3,
    timeline: [
      {
        date: '2026-11-20',
        total_queries: 25,
        handoffs: 3,
        web: 12,
        telegram: 9,
        widget: 4,
      },
    ],
    knowledge_gaps: [
      {
        id: 101,
        created_at: '2026-11-20T09:15:00Z',
        sent_by: '@student_tg',
        channel: 'telegram',
        prompt: 'Як отримати довідку?',
        response_snippet: 'Інформація не знайдена.',
        needs_handoff: true,
        feedback: null,
        reason: 'low_confidence',
        is_resolved: false,
      },
    ],
    ...overrides,
  };
}

describe('AnalyticsSection RTL interactions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('loads default 30d analytics and reloads when date range changes', async () => {
    const getAnalyticsSpy = vi.spyOn(api, 'getWorkspaceAnalytics')
      .mockResolvedValueOnce(buildAnalytics())
      .mockResolvedValueOnce(buildAnalytics({ total_queries: 7, csat_score: 91 }))
      .mockResolvedValueOnce(buildAnalytics({ total_queries: 2, csat_score: 100 }));

    render(<AnalyticsSection workspaceId={42} />);

    await waitFor(() => {
      expect(getAnalyticsSpy).toHaveBeenCalledWith(42, { range: '30d' });
      expect(screen.getByText('Як отримати довідку?')).toBeInTheDocument();
    });

    expect(screen.getByTestId('kpi-card-queries')).toHaveTextContent('25');
    expect(screen.getByText('Динаміка запитів за каналами')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '7 днів' }));
    await waitFor(() => {
      expect(getAnalyticsSpy).toHaveBeenCalledWith(42, { range: '7d' });
      expect(screen.getByTestId('kpi-card-queries')).toHaveTextContent('7');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Сьогодні' }));
    await waitFor(() => {
      expect(getAnalyticsSpy).toHaveBeenCalledWith(42, { range: 'today' });
      expect(screen.getByTestId('kpi-card-queries')).toHaveTextContent('2');
    });
  });

  it('resolves a knowledge gap and updates row status and button in DOM', async () => {
    const refreshHandoffCount = vi.fn();
    vi.spyOn(HandoffContextModule, 'useOptionalHandoff').mockReturnValue({
      unresolvedCount: 1,
      refreshHandoffCount,
    });
    vi.spyOn(api, 'getWorkspaceAnalytics').mockResolvedValue(buildAnalytics());
    const resolveSpy = vi.spyOn(api, 'resolveKnowledgeGap').mockResolvedValue({
      id: 101,
      is_resolved: true,
    });

    render(<AnalyticsSection workspaceId={42} />);

    const resolveBtn = await screen.findByRole('button', { name: '✓ Вирішено' });
    fireEvent.click(resolveBtn);

    await waitFor(() => {
      expect(resolveSpy).toHaveBeenCalledWith(42, 101, true);
      expect(refreshHandoffCount).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: '↩ Відкрити' })).toBeInTheDocument();
    });

    expect(screen.getByText('Вирішено')).toBeInTheDocument();
  });

  it('triggers CSV export and renders error alert when export fails', async () => {
    vi.spyOn(api, 'getWorkspaceAnalytics').mockResolvedValue(buildAnalytics());
    const exportSpy = vi.spyOn(api, 'exportWorkspaceAnalyticsCsv')
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(new Error('Помилка сервера CSV'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<AnalyticsSection workspaceId={42} />);

    const exportBtn = await screen.findByRole('button', { name: /Експорт CSV/i });
    await waitFor(() => expect(exportBtn).not.toBeDisabled());

    fireEvent.click(exportBtn);
    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledWith(42, { range: '30d' });
    });

    fireEvent.click(exportBtn);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Помилка сервера CSV');
    });
    expect(consoleSpy).toHaveBeenCalled();
  });
});
