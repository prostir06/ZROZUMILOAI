// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { NotificationProvider } from '../context/NotificationContext';
import BackupPage from './BackupPage';

const SAMPLE_BACKUPS = [
  {
    filename: 'backup-2026-01-01.sqlite3',
    size: 2048,
    engine: 'sqlite3',
    created_at: '2026-01-01T10:00:00Z',
  },
];

describe('BackupPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('loads and displays backups list via api.getBackups()', async () => {
    vi.spyOn(api, 'getBackups').mockResolvedValue({ backups: SAMPLE_BACKUPS });

    render(<BackupPage />);

    await waitFor(() => {
      expect(screen.getByText('backup-2026-01-01.sqlite3')).toBeInTheDocument();
    });

    expect(screen.getByText('2.0 KB')).toBeInTheDocument();
    expect(screen.getByText('sqlite3')).toBeInTheDocument();
  });

  it('creates a new backup via api.createBackup() and reloads list', async () => {
    const getBackupsSpy = vi
      .spyOn(api, 'getBackups')
      .mockResolvedValueOnce({ backups: [] })
      .mockResolvedValueOnce({ backups: SAMPLE_BACKUPS });
    const createBackupSpy = vi
      .spyOn(api, 'createBackup')
      .mockResolvedValue({ filename: 'backup-2026-01-01.sqlite3' });

    render(<BackupPage />);

    await waitFor(() => {
      expect(screen.getByText('Резервних копій ще немає. Створіть першу backup.')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Створити backup' }));

    await waitFor(() => {
      expect(createBackupSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('status')).toHaveTextContent(
        'Резервну копію створено: backup-2026-01-01.sqlite3',
      );
      expect(getBackupsSpy).toHaveBeenCalledTimes(2);
    });
  });

  it('deletes a backup via api.deleteBackup() when confirmed', async () => {
    const getBackupsSpy = vi
      .spyOn(api, 'getBackups')
      .mockResolvedValueOnce({ backups: SAMPLE_BACKUPS })
      .mockResolvedValueOnce({ backups: [] });
    const deleteBackupSpy = vi.spyOn(api, 'deleteBackup').mockResolvedValue({});

    render(
      <NotificationProvider>
        <BackupPage />
      </NotificationProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('backup-2026-01-01.sqlite3')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Видалити' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Видалити' }));

    await waitFor(() => {
      expect(deleteBackupSpy).toHaveBeenCalledWith('backup-2026-01-01.sqlite3');
      expect(getBackupsSpy).toHaveBeenCalledTimes(2);
    });
  });

  it('does not delete backup when confirmation is cancelled', async () => {
    vi.spyOn(api, 'getBackups').mockResolvedValue({ backups: SAMPLE_BACKUPS });
    const deleteBackupSpy = vi.spyOn(api, 'deleteBackup').mockResolvedValue({});

    render(
      <NotificationProvider>
        <BackupPage />
      </NotificationProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('backup-2026-01-01.sqlite3')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Видалити' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Скасувати' }));

    expect(deleteBackupSpy).not.toHaveBeenCalled();
  });

  it('polls async backup task status when createBackup returns pending 202 payload', async () => {
    vi.spyOn(api, 'getBackups')
      .mockResolvedValueOnce({ backups: [] })
      .mockResolvedValueOnce({ backups: SAMPLE_BACKUPS });
    vi.spyOn(api, 'createBackup').mockResolvedValue({
      task_id: 'bak-task-1',
      status: 'pending',
    });
    const statusSpy = vi.spyOn(api, 'getBackupTaskStatus').mockResolvedValue({
      task_id: 'bak-task-1',
      status: 'completed',
      result: { filename: 'backup-async.tar.gz' },
    });

    render(
      <NotificationProvider>
        <BackupPage />
      </NotificationProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Створити backup' })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Створити backup' }));

    await waitFor(() => {
      expect(statusSpy).toHaveBeenCalledWith('bak-task-1');
      expect(screen.getByRole('status')).toHaveTextContent(
        'Резервну копію створено: backup-async.tar.gz',
      );
    }, { timeout: 3000 });
  });
});
