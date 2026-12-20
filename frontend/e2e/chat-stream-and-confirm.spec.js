import { expect, test } from '@playwright/test';

test.describe('Chat SSE streaming & ConfirmDialog delete flow', () => {
  test('streams markdown response and deletes saved chat via accessible ConfirmDialog', async ({ page }) => {
    const adminUser = {
      id: 1,
      username: 'e2e_admin',
      email: 'admin@example.com',
      is_staff: true,
      is_superuser: true,
      is_curator: false,
    };

    let chatsList = [];
    let deleteCalled = false;

    await page.addInitScript(() => {
      localStorage.setItem('access_token', 'e2e-access');
      localStorage.setItem('refresh_token', 'e2e-refresh');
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
    await page.route('**/api/workspaces/my/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ id: 10, name: 'Test WS', model_names: ['gemma3'] }]),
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

    await page.route('**/api/chats/', async (route) => {
      if (route.request().method() === 'POST') {
        const created = {
          id: 501,
          title: 'Тестовий чат',
          model: 'gemma3',
          workspace: 10,
          messages: [{ role: 'user', content: 'Привіт!' }],
        };
        chatsList = [created];
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(chatsList),
      });
    });

    await page.route('**/api/chats/501/', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteCalled = true;
        chatsList = [];
        await route.fulfill({ status: 204, body: '' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(chatsList[0] || {
          id: 501,
          title: 'Тестовий чат',
          model: 'gemma3',
          workspace: 10,
          messages: [
            { role: 'user', content: 'Привіт!' },
            { role: 'assistant', content: 'Привіт **світ**' },
          ],
        }),
      });
    });

    await page.route('**/api/ollama/chat/', (route) => route.fulfill({
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
      body: [
        'data: {"message":{"content":"Привіт **світ**"}}\n\n',
        'data: {"done":true,"log_id":77}\n\n',
      ].join(''),
    }));

    await page.goto('/workspace/10');
    await page.getByRole('button', { name: 'Пропустити' }).click();
    const input = page.getByPlaceholder('Введіть повідомлення...');
    await input.fill('Привіт!');
    await page.getByRole('button', { name: 'Надіслати' }).click();

    await expect(page.locator('strong', { hasText: 'світ' })).toBeVisible();
    await expect(page).toHaveURL(/\/chat\/501$/);

    // Click Delete/Clear button -> opens accessible ConfirmDialog (NOT window.confirm)
    await page.getByRole('main').getByRole('button', { name: 'Видалити' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Видалити цей збережений чат?');

    // Cancel keeps chat
    await dialog.getByRole('button', { name: 'Скасувати' }).click();
    await expect(dialog).toBeHidden();
    expect(deleteCalled).toBe(false);

    // Confirm deletes chat
    await page.getByRole('main').getByRole('button', { name: 'Видалити' }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Видалити' }).click();
    await expect.poll(() => deleteCalled).toBe(true);
  });
});
