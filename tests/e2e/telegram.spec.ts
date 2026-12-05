import { createHash, randomInt, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { integrationDatabaseUrl } from '../../scripts/lib/test-environment.mjs';
import { signedTelegramInitData } from '../support/telegram-init-data';

const botToken = process.env.TELEGRAM_BOT_TOKEN;
test.skip(!botToken, 'Runs against the local isolated Telegram test fixture.');

test('the Mini App shares through Telegram and keeps its account session', async ({ page }) => {
  const userId = randomInt(2 ** 46, 2 ** 47);
  const initData = signedTelegramInitData(botToken!, {
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: randomUUID(),
    user: JSON.stringify({ id: userId, first_name: 'Тест' }),
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      value: () => {
        throw new Error('Expected Telegram sharing inside the Mini App.');
      },
    });
    Object.defineProperty(navigator, 'canShare', { value: () => true });
  });
  await page.context().route('https://t.me/share/**', (route) => route.abort());
  await page.route('https://telegram.org/js/telegram-web-app.js?65', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.Telegram = { WebApp: {
        initData: ${JSON.stringify(initData)},
        ready() {},
        openTelegramLink(url) { window.sharedTelegramLink = url; }
      } };`,
    }),
  );
  const proofHash = createHash('sha256')
    .update(new URLSearchParams(initData).get('hash')!)
    .digest('hex');
  const database = new pg.Pool({ connectionString: integrationDatabaseUrl().href });
  try {
    await page.goto('/mini-app');
    await expect(page).toHaveURL('/');
    await page.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
    await expect(page).toHaveURL(/\/s\/[^/?#]+$/);
    const roomUrl = page.url();
    const invitation = await page.getByRole('textbox', { name: 'Ссылка приглашения' }).inputValue();
    await page.getByRole('link', { name: 'Поделиться в Telegram', exact: true }).click();
    const telegramLink = await page.evaluate(
      () => (window as Window & { sharedTelegramLink?: string }).sharedTelegramLink,
    );
    if (!telegramLink) throw new Error('The Mini App did not request the Telegram share picker.');
    const shared = new URL(telegramLink);
    expect(shared.origin + shared.pathname).toBe('https://t.me/share/url');
    expect(shared.searchParams.get('url') === invitation).toBe(true);
    await expect(page).toHaveURL(roomUrl);
    await page.getByRole('link', { name: 'Мои ответы', exact: true }).click();
    await expect(page.locator('.account-email')).toHaveText('Telegram');
    await page.reload();
    await expect(page.locator('.account-email')).toHaveText('Telegram');
    expect(errors).toEqual([]);
  } finally {
    try {
      await database.query('DELETE FROM accounts WHERE telegram_user_id = $1 AND email IS NULL', [
        userId,
      ]);
      await database.query('DELETE FROM telegram_login_proofs WHERE proof_hash = $1', [proofHash]);
    } finally {
      await database.end();
    }
  }
});

test('the website opens Telegram Login with the registered callback and original destination', async ({
  page,
  baseURL,
}) => {
  await page.route('**/api/auth/telegram/start?*', async (route) => {
    // Keep the real application response and state cookie; simulate a canceled provider prompt.
    const response = await route.fetch({ maxRedirects: 0 });
    expect(response.status()).toBe(303);
    const url = new URL(response.headers()['location']);
    expect(url.origin).toBe('https://oauth.telegram.org');
    expect(url.pathname).toBe('/auth');
    expect(url.searchParams.get('redirect_uri')).toBe(`${baseURL}/api/auth/telegram/callback`);
    expect(url.searchParams.get('scope')).toBe('openid profile');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const params = new URLSearchParams({
      error: 'access_denied',
      state: url.searchParams.get('state')!,
    });
    return route.fulfill({
      response,
      headers: {
        ...response.headers(),
        location: `${baseURL}/api/auth/telegram/callback?${params}`,
      },
    });
  });
  await page.goto('/login?returnTo=%2Faccount%2Fdictionary');
  await page.getByRole('link', { name: 'Войти через Telegram', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Не удалось войти через Telegram. Попробуй ещё раз.',
  );
  await expect(page.getByRole('textbox', { name: 'Твой email' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/account/dictionary');
});
