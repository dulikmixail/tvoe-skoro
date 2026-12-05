import { expect, test, type Page } from '@playwright/test';

async function createInvitation(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
  await expect(page).toHaveURL(/\/s\/[^/?#]+$/);
  return page.getByRole('textbox', { name: 'Ссылка приглашения' }).inputValue();
}

test('a mobile browser without Web Share offers Telegram and copy actions', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined });
  });
  await context.route('https://t.me/share/url?*', (route) => route.fulfill({ body: 'Telegram' }));
  const invitation = await createInvitation(page);
  const roomUrl = page.url();
  const share = page.getByRole('link', { name: 'Поделиться в Telegram', exact: true });
  await expect(share).toBeVisible();
  await expect(page.getByRole('button', { name: 'Скопировать ссылку', exact: true })).toBeVisible();
  const box = await share.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const [popup] = await Promise.all([page.waitForEvent('popup'), share.click()]);
  const shared = new URL(popup.url());
  expect(shared.origin + shared.pathname).toBe('https://t.me/share/url');
  expect(shared.searchParams.get('url') === invitation).toBe(true);
  await expect(page).toHaveURL(roomUrl);
});

test('a regular browser with Web Share sends the room invitation to the system menu', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { value: () => true });
    Object.defineProperty(navigator, 'share', {
      value: (data: ShareData) => {
        (window as Window & { sharedInvitation?: string }).sharedInvitation = data.url;
        return Promise.resolve();
      },
    });
  });
  const invitation = await createInvitation(page);
  await page.getByRole('button', { name: 'Поделиться', exact: true }).click();
  const shared = await page.evaluate(
    () => (window as Window & { sharedInvitation?: string }).sharedInvitation,
  );
  expect(shared === invitation).toBe(true);
});
