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
    body: JSON.stringify([{ id: 1, name: 'Курс лідерства', model_names: ['gemma3'] }]),
  }));
}

async function dismissTourIfVisible(page) {
  const skipBtn = page.getByRole('button', { name: 'Пропустити' });
  if (await skipBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
    await skipBtn.click();
  }
}

test.describe('Admin Users CRUD & Profile Logout', () => {
  test('admin creates user, views one-time API key, and deletes user via ConfirmDialog', async ({ page }) => {
    let users = [
      {
        id: 1,
        username: 'e2e_admin',
        email: 'admin@example.com',
        first_name: 'Адмін',
        last_name: '',
        is_staff: true,
        is_curator: false,
        api_key_prefix: 'ak_adm',
      },
    ];
    let deletedUserId = null;

    await setupAdminAuthRoutes(page);

    await page.route('**/api/auth/users/', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        const created = {
          id: 2,
          username: body.username,
          email: body.email,
          first_name: body.first_name || '',
          last_name: body.last_name || '',
          is_staff: Boolean(body.is_staff),
          is_curator: false,
          api_key_prefix: 'zai_ne',
          api_key: 'zai_one_time_e2e_key_999',
        };
        users = [...users, created];
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(users),
      });
    });

    await page.route('**/api/auth/users/2/', async (route) => {
      if (route.request().method() === 'DELETE') {
        deletedUserId = 2;
        users = users.filter((u) => u.id !== 2);
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/admin/users');
    await dismissTourIfVisible(page);

    await expect(page.getByRole('main').getByText('e2e_admin')).toBeVisible();

    await page.getByRole('button', { name: 'Додати користувача' }).click();
    await page.getByLabel("Ім'я користувача").fill('student_e2e');
    await page.getByLabel('Email').fill('student@example.com');
    await page.getByLabel('Пароль').fill('StrongPass123!');
    await page.getByRole('button', { name: 'Створити' }).click();

    await expect(page.getByText('zai_one_time_e2e_key_999')).toBeVisible();
    await expect(page.getByRole('main').getByText('student_e2e')).toBeVisible();

    const studentRow = page.locator('tr', { hasText: 'student_e2e' });
    await studentRow.getByRole('button', { name: 'Видалити' }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Видалити користувача "student_e2e"?');
    await dialog.getByRole('button', { name: 'Видалити' }).click();

    await expect.poll(() => deletedUserId).toBe(2);
    await expect(page.getByRole('main').getByText('student_e2e')).toBeHidden();
  });

  test('user opens profile appearance and logs out to /login', async ({ page }) => {
    let logoutCalled = false;
    await setupAdminAuthRoutes(page);

    await page.route('**/api/auth/logout/', async (route) => {
      logoutCalled = true;
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/profile/appearance');
    await dismissTourIfVisible(page);

    await expect(page.getByRole('link', { name: 'Оформлення' })).toBeVisible();
    await page.getByRole('button', { name: 'Вийти' }).click();

    await expect(page).toHaveURL(/\/login$/);
    await expect.poll(() => logoutCalled).toBe(true);
  });
});
