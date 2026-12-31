export async function mockCommonAuthRoutes(page, user, options = {}) {
  const {
    handoffCount = 0,
    chats = [],
    workspaces = [{ id: 1, name: 'Фінансова грамотність', model_names: ['gemma3'] }],
  } = options;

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
    body: JSON.stringify({ count: handoffCount }),
  }));

  await page.route('**/api/chats/', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(chats),
  }));

  await page.route('**/api/workspaces/my/', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(workspaces),
  }));
}

export async function dismissTourIfVisible(page) {
  const skipBtn = page.getByRole('button', { name: 'Пропустити' });
  if (await skipBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
    await skipBtn.click();
  }
}
