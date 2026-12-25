import { expect, test } from '@playwright/test';

test.describe('Embed Widget (Shadow DOM + iframe + postMessage)', () => {
  test('mounts launcher, opens iframe, completes config handshake, and streams reply', async ({ page }) => {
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
        greeting: 'Вітаю у віджеті!',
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
        'data: {"message":{"content":"Відповідь віджета"}}\n\n',
        'data: {"done":true,"log_id":99,"feedback_token":"tok_99"}\n\n',
      ].join(''),
    }));

    await page.route('**/e2e-host.html', (route) => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html>
<html lang="uk">
  <head><meta charset="UTF-8"><title>E2E Host</title></head>
  <body>
    <main><h1>Host Page</h1></main>
    <script src="/widget.js" data-widget-token="wt_e2e" data-title="Підтримка" data-color="#0D9E96"></script>
  </body>
</html>`,
    }));

    await page.goto('/e2e-host.html');

    const launcher = page.locator('#zrozumiloai-widget-root >> .launcher');
    await expect(launcher).toBeVisible();
    await launcher.click();

    const iframe = page.locator('#zrozumiloai-widget-root >> iframe.panel');
    await expect(iframe).toBeVisible();

    const frame = page.frameLocator('#zrozumiloai-widget-root >> iframe.panel');
    await expect(frame.locator('#embed-greeting')).toContainText('Вітаю у віджеті!');
    await expect(frame.getByRole('button', { name: 'Як почати?' })).toBeVisible();
    const embedInput = frame.locator('#embed-input');
    await expect(embedInput).toBeEnabled();

    await embedInput.fill('Тестове питання');
    await frame.locator('button[type="submit"]').click();

    await expect(frame.locator('.embed__messages')).toContainText('Відповідь віджета');
  });
});
