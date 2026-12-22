import { expect, test } from '@playwright/test';

async function setupAdminRoutes(page) {
  const adminUser = {
    id: 1,
    username: 'e2e_admin',
    email: 'admin@example.com',
    is_staff: true,
    is_superuser: true,
    can_manage_workspaces: true,
    role: 'admin',
  };

  await page.addInitScript(() => {
    localStorage.setItem('access_token', 'e2e-access');
    localStorage.setItem('refresh_token', 'e2e-refresh');
    localStorage.setItem('zrozumiloai_tour_completed_v1_1', '1');
  });

  await page.route('**/api/auth/config/', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ allow_registration: false }),
  }));

  await page.route('**/api/auth/me/', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(adminUser),
  }));

  await page.route('**/api/chats/logs/handoff-count/', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ count: 0 }),
  }));

  await page.route('**/api/chats/', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([]),
  }));

  await page.route('**/api/workspaces/my/', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([{ id: 10, name: 'Курс лідерства', model_names: ['gemma3'] }]),
  }));
}

async function dismissTourIfVisible(page) {
  const skipBtn = page.getByRole('button', { name: 'Пропустити' });
  if (await skipBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
    await skipBtn.click();
  }
}

test.describe('Admin Backups & Telegram Bots', () => {
  test('creates a backup and deletes it with ConfirmDialog cancel + confirm', async ({ page }) => {
    let backups = [];
    let deleteCalled = false;

    await setupAdminRoutes(page);

    await page.route('**/api/backups/', async (route) => {
      if (route.request().method() === 'POST') {
        const created = {
          filename: 'backup-2026-12-20.tar.gz',
          size: 4096,
          engine: 'postgres',
          created_at: '2026-12-20T10:00:00Z',
        };
        backups = [created];
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ filename: created.filename }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ backups }),
      });
    });

    await page.route('**/api/backups/backup-2026-12-20.tar.gz/', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteCalled = true;
        backups = [];
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ deleted: 'backup-2026-12-20.tar.gz' }),
        });
      }
      return route.fulfill({ status: 404, body: '{}' });
    });

    await page.goto('/admin/backups');
    await dismissTourIfVisible(page);

    await expect(page.getByText('Резервних копій ще немає. Створіть першу backup.')).toBeVisible();

    await page.getByRole('button', { name: 'Створити backup' }).click();
    await expect(page.getByText('backup-2026-12-20.tar.gz', { exact: true })).toBeVisible();

    // Cancel keeps backup
    await page.getByRole('button', { name: 'Видалити' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Скасувати' }).click();
    await expect(dialog).toBeHidden();
    expect(deleteCalled).toBe(false);

    // Confirm deletes backup
    await page.getByRole('button', { name: 'Видалити' }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Видалити' }).click();
    await expect.poll(() => deleteCalled).toBe(true);
    await expect(page.getByText('backup-2026-12-20.tar.gz', { exact: true })).toBeHidden();
  });

  test('deletes a Telegram bot via accessible ConfirmDialog', async ({ page }) => {
    let deleteCalled = false;

    await setupAdminRoutes(page);

    await page.route('**/api/workspaces/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ id: 10, name: 'Курс лідерства' }]),
    }));

    await page.route('**/api/telegram-bots/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 7,
          name: 'Бот підтримки',
          bot_username: 'support_e2e_bot',
          token_masked: '123456:***abcd',
          workspace: 10,
          workspace_name: 'Курс лідерства',
          is_active: true,
          last_poll_at: null,
          last_error: '',
        },
      ]),
    }));

    await page.route('**/api/telegram-bots/7/', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteCalled = true;
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/admin/telegram-bots');
    await dismissTourIfVisible(page);

    await expect(page.getByText('Бот підтримки')).toBeVisible();
    await expect(page.getByText('@support_e2e_bot')).toBeVisible();

    await page.getByRole('button', { name: 'Видалити' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Видалити' }).click();

    await expect.poll(() => deleteCalled).toBe(true);
    await expect(page.getByText('Бот підтримки', { exact: true })).toBeHidden();
  });
});
