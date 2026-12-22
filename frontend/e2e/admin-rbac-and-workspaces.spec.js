import { expect, test } from '@playwright/test';

async function mockCommonAuthRoutes(page, user) {
  await page.addInitScript((userId) => {
    localStorage.setItem('access_token', 'e2e-access');
    localStorage.setItem('refresh_token', 'e2e-refresh');
    localStorage.setItem(`zrozumiloai_tour_completed_v1_${userId}`, '1');
    localStorage.setItem(`zrozumiloai_tour_completed_v1_curator_${userId}`, '1');
  }, user.id);

  await page.route('**/api/auth/config/', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ allow_registration: false }),
  }));

  await page.route('**/api/auth/me/', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(user),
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
    body: JSON.stringify([{ id: 1, name: 'Фінансова грамотність', model_names: ['gemma3'] }]),
  }));
}

async function dismissTourIfVisible(page) {
  const skipBtn = page.getByRole('button', { name: 'Пропустити' });
  if (await skipBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
    await skipBtn.click();
  }
}

test.describe('Admin RBAC & Workspaces CRUD', () => {
  test('curator is redirected away from admin-only routes to /admin/workspaces', async ({ page }) => {
    const curatorUser = {
      id: 20,
      username: 'e2e_curator',
      email: 'curator@example.com',
      is_staff: false,
      is_superuser: false,
      is_curator: true,
      can_manage_workspaces: true,
      role: 'curator',
    };

    await mockCommonAuthRoutes(page, curatorUser);
    await page.route('**/api/workspaces/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 1,
          name: 'Фінансова грамотність',
          temperature: 0.5,
          users: [],
          model_names: ['gemma3'],
          telegram_bots: [],
          updated_at: '2026-11-20T12:00:00Z',
        },
      ]),
    }));

    await page.goto('/admin/users');
    await expect(page).toHaveURL(/\/admin\/workspaces$/);
    await dismissTourIfVisible(page);

    await expect(page.getByRole('main').getByText('Фінансова грамотність')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Створити workspace' })).toBeHidden();
  });

  test('admin creates a workspace and deletes one via accessible ConfirmDialog', async ({ page }) => {
    const adminUser = {
      id: 1,
      username: 'e2e_admin',
      email: 'admin@example.com',
      is_staff: true,
      is_superuser: true,
      can_manage_workspaces: true,
      role: 'admin',
    };

    let workspaces = [
      {
        id: 1,
        name: 'Фінансова грамотність',
        temperature: 0.5,
        users: [{ id: 10, username: 'teacher1' }],
        model_names: ['gemma3'],
        telegram_bots: [],
        updated_at: '2026-11-20T12:00:00Z',
      },
    ];
    let deleteCalled = false;

    await mockCommonAuthRoutes(page, adminUser);

    await page.route('**/api/auth/users/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ id: 10, username: 'teacher1' }]),
    }));

    await page.route('**/api/ollama/models/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ models: [{ name: 'gemma3', provider: 'ollama' }] }),
    }));

    await page.route('**/api/telegram-bots/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    }));

    await page.route('**/api/workspaces/', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        const created = {
          id: 2,
          name: body.name,
          temperature: body.temperature ?? 0.7,
          users: [],
          model_names: body.model_names || [],
          telegram_bots: [],
          updated_at: '2026-12-20T10:00:00Z',
        };
        workspaces = [...workspaces, created];
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(workspaces),
      });
    });

    await page.route('**/api/workspaces/1/', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteCalled = true;
        workspaces = workspaces.filter((ws) => ws.id !== 1);
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/admin/workspaces');
    await dismissTourIfVisible(page);

    await expect(page.getByRole('main').getByText('Фінансова грамотність')).toBeVisible();

    await page.getByRole('button', { name: 'Створити workspace' }).click();
    await page.getByLabel('Назва').fill('Курс аналітики');
    await page.getByRole('button', { name: 'Створити' }).click();

    await expect(page.getByRole('main').getByText('Курс аналітики')).toBeVisible();

    // Delete first workspace via ConfirmDialog
    await page.getByRole('button', { name: 'Видалити' }).first().click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Видалити' }).click();

    await expect.poll(() => deleteCalled).toBe(true);
    await expect(page.getByRole('main').getByText('Фінансова грамотність')).toBeHidden();
  });
});
