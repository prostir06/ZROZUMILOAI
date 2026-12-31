import { expect, test } from '@playwright/test';
import { dismissTourIfVisible, mockCommonAuthRoutes } from './fixtures.js';

test.describe('Mobile Drawer & Fullscreen Embed Widget', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('burger menu opens mobile drawer with focus trap and Escape closes it', async ({ page }) => {
    const adminUser = {
      id: 1,
      username: 'e2e_admin',
      email: 'admin@example.com',
      is_staff: true,
      is_superuser: true,
      is_curator: false,
    };

    await mockCommonAuthRoutes(page, adminUser, {
      chats: [{ id: 11, title: 'Мобільний чат', workspace: 1, is_pinned: false }],
      workspaces: [{ id: 1, name: 'Курс лідерства', model_names: ['gemma3'] }],
    });

    await page.route('**/api/ollama/models/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ models: [{ name: 'gemma3', provider: 'ollama' }] }),
    }));

    await page.goto('/');
    await dismissTourIfVisible(page);

    const menuBtn = page.locator('.header__menu-btn');
    await expect(menuBtn).toBeVisible();
    await menuBtn.click();

    const sidebar = page.locator('#main-sidebar');
    await expect(sidebar).toHaveClass(/sidebar--open/);

    await expect.poll(async () => page.evaluate(() => {
      const sb = document.getElementById('main-sidebar');
      return Boolean(sb && sb.contains(document.activeElement));
    })).toBe(true);

    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => {
        const sb = document.getElementById('main-sidebar');
        return Boolean(sb && sb.contains(document.activeElement));
      });
      expect(inside).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(sidebar).not.toHaveClass(/sidebar--open/);
  });

  test('embed widget <480px opens fullscreen, auto-focuses input, shows sources, and clears history', async ({ page }) => {
    await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({
      status: 200,
      contentType: 'text/css',
      body: '',
    }));

    await page.route('**/api/widget/config/', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        workspace: { id: 1, name: 'Demo WS' },
        model: 'gemma3',
        greeting: 'Вітаю у мобільному віджеті!',
        faq_questions: ['Як почати?'],
      }),
    }));

    await page.route('**/api/widget/chat/', (route) => route.fulfill({
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
      body: [
        'data: {"sources":[{"title":"Syllabus.pdf","url":"https://example.com/syllabus"}]}\n\n',
        'data: {"message":{"content":"Відповідь із джерелами"}}\n\n',
        'data: {"done":true,"log_id":99,"feedback_token":"tok_99"}\n\n',
      ].join(''),
    }));

    await page.route('**/e2e-mobile-host.html', (route) => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html>
<html lang="uk">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Mobile Host</title>
  </head>
  <body>
    <main><h1>Mobile Host Page</h1></main>
    <script src="/widget.js" data-widget-token="wt_mobile" data-title="Підтримка" data-color="#0D9E96"></script>
  </body>
</html>`,
    }));

    await page.goto('/e2e-mobile-host.html');

    const launcher = page.locator('#zrozumiloai-widget-root >> .launcher');
    await expect(launcher).toBeVisible();
    await launcher.click();

    const iframe = page.locator('#zrozumiloai-widget-root >> iframe.panel');
    await expect(iframe).toBeVisible();

    const panelMetrics = await iframe.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return {
        width: rect.width,
        height: rect.height,
        borderRadius: style.borderRadius,
      };
    });
    expect(panelMetrics.width).toBeGreaterThanOrEqual(388);
    expect(panelMetrics.height).toBeGreaterThanOrEqual(840);
    expect(panelMetrics.borderRadius).toBe('0px');

    const frame = page.frameLocator('#zrozumiloai-widget-root >> iframe.panel');
    const embedInput = frame.locator('#embed-input');
    await expect(embedInput).toBeEnabled();
    await expect(embedInput).toBeFocused();

    await embedInput.fill('Питання з мобільного');
    await frame.locator('button[type="submit"]').click();

    await expect(frame.locator('.embed__messages')).toContainText('Відповідь із джерелами');
    await expect(frame.locator('.embed__sources')).toContainText('Джерела (1)');

    const clearBtn = frame.locator('.embed__clear');
    await expect(clearBtn).toBeVisible();
    await clearBtn.click();

    await expect(frame.locator('#embed-greeting')).toBeVisible();
    await expect(frame.locator('.embed__messages')).not.toContainText('Відповідь із джерелами');
  });
});
