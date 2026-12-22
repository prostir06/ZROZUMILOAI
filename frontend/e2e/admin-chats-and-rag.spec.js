import { expect, test } from '@playwright/test';

async function setupAdminAuthRoutes(page) {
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
    body: JSON.stringify({ count: 1 }),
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

test.describe('Admin Chats Info & RAG Documents', () => {
  test('filters Chats Info logs by channel and triggers export', async ({ page }) => {
    const requestedUrls = [];
    let exportUrlRequested = '';

    await setupAdminAuthRoutes(page);

    await page.route('**/api/workspaces/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ id: 1, name: 'Фінансова грамотність' }]),
    }));

    await page.route('**/api/chats/logs/export/**', async (route) => {
      exportUrlRequested = route.request().url();
      return route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="chats.csv"',
        },
        body: 'id,prompt\n101,Test\n',
      });
    });

    await page.route('**/api/chats/logs/?*', async (route) => {
      const url = route.request().url();
      requestedUrls.push(url);
      const isTelegram = url.includes('channel=telegram');
      const items = isTelegram
        ? [
            {
              id: 202,
              workspace: 1,
              workspace_name: 'Фінансова грамотність',
              sent_by: '@tg_student',
              channel: 'telegram',
              prompt: 'Питання з Telegram',
              response: 'Відповідь з Telegram',
              needs_handoff: true,
              is_resolved: false,
              feedback: '',
              created_at: '2026-12-22T10:00:00Z',
            },
          ]
        : [
            {
              id: 101,
              workspace: 1,
              workspace_name: 'Фінансова грамотність',
              sent_by: 'web_student',
              channel: 'web',
              prompt: 'Питання з Web',
              response: 'Відповідь з Web',
              needs_handoff: false,
              is_resolved: false,
              feedback: 'up',
              created_at: '2026-12-22T09:00:00Z',
            },
          ];

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ results: items, total: items.length }),
      });
    });

    await page.goto('/admin/chats');
    await dismissTourIfVisible(page);

    await expect(page.getByText('Питання з Web')).toBeVisible();

    await page.locator('#filter_channel').selectOption('telegram');
    await expect(page.getByText('Питання з Telegram')).toBeVisible();
    expect(requestedUrls.some((u) => u.includes('channel=telegram'))).toBe(true);

    await page.getByRole('button', { name: 'Експорт ▾' }).click();
    await page.getByRole('menuitem').first().click();

    await expect.poll(() => exportUrlRequested).toContain('/api/chats/logs/export/');
  });

  test('uploads RAG document in workspace editor and deletes it via ConfirmDialog', async ({ page }) => {
    let documents = [];
    let deleteCalled = false;

    await setupAdminAuthRoutes(page);

    await page.route('**/api/auth/users/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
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
          updated_at: '2026-12-22T10:00:00Z',
        },
      ]),
    }));
    await page.route('**/api/workspaces/1/widget-tokens/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    }));
    await page.route('**/api/workspaces/1/rag-stats/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        documents_ready: documents.length,
        documents_total: documents.length,
        chunks_total: documents.length * 4,
        documents_failed: 0,
      }),
    }));
    await page.route('**/api/workspaces/1/rag-golden/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    }));
    await page.route('**/api/workspaces/1/analytics/**', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ totals: {}, timeline: [], topics: [], gaps: [] }),
    }));

    await page.route('**/api/workspaces/1/documents/', async (route) => {
      if (route.request().method() === 'POST') {
        const created = {
          id: 55,
          original_filename: 'rag-guide.txt',
          status: 'ready',
          chunk_count: 4,
          created_at: '2026-12-22T12:00:00Z',
        };
        documents = [created];
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(documents),
      });
    });

    await page.route('**/api/workspaces/1/documents/55/', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteCalled = true;
        documents = [];
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/admin/workspaces');
    await dismissTourIfVisible(page);

    await page.getByRole('button', { name: 'Редагувати' }).first().click();
    await expect(page.locator('#documents-rag-section')).toBeVisible();

    await page.locator('#workspace_document_upload').setInputFiles({
      name: 'rag-guide.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('ZROZUMILOAI RAG E2E guide content'),
    });

    await expect(page.getByText('rag-guide.txt')).toBeVisible();
    await expect(page.getByText('RAG: 1/1 готово, 4 фрагментів')).toBeVisible();

    const docRow = page.locator('tr', { hasText: 'rag-guide.txt' });
    await docRow.getByRole('button', { name: 'Видалити' }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Видалити документ "rag-guide.txt"?');
    await dialog.getByRole('button', { name: 'Видалити' }).click();

    await expect.poll(() => deleteCalled).toBe(true);
    await expect(page.getByText('Ще немає документів для RAG.')).toBeVisible();
  });
});
