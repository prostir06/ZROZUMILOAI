import { expect, test } from '@playwright/test';

test.describe('Auth & RBAC navigation', () => {
  test('unauthenticated user redirects to /login, signs in, and stays signed in on reload', async ({ page }) => {
    const adminUser = {
      id: 1,
      username: 'e2e_admin',
      email: 'admin@example.com',
      is_staff: true,
      is_superuser: true,
      is_curator: false,
    };

    await page.route('**/api/auth/config/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ allow_registration: false }),
    }));

    await page.route('**/api/auth/login/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access: 'e2e-access-token',
        refresh: 'e2e-refresh-token',
        user: adminUser,
      }),
    }));

    await page.route('**/api/auth/me/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(adminUser),
    }));

    await page.route('**/api/workspaces/my/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ id: 10, name: 'Test WS', model_names: ['gemma3'] }]),
    }));

    await page.route('**/api/chats/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    }));

    await page.route('**/api/chats/logs/handoff-count/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ count: 0 }),
    }));

    await page.route('**/api/ollama/models/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ models: [{ name: 'gemma3', provider: 'ollama' }] }),
    }));

    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);

    await page.getByLabel("Ім'я користувача").fill('e2e_admin');
    await page.getByLabel('Пароль').fill('strong-pass-123');
    await page.getByRole('button', { name: 'Увійти' }).click();

    await expect(page).not.toHaveURL(/\/login$/);
    await expect(page.getByPlaceholder('Введіть повідомлення...')).toBeVisible();

    await page.reload();
    await expect(page).not.toHaveURL(/\/login$/);
    await expect(page.getByPlaceholder('Введіть повідомлення...')).toBeVisible();
  });
});
