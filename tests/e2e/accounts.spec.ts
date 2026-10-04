import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test, type Page } from '@playwright/test';
import { WALK_THEME } from '@soon/shared';

// The optional account scenario sends real SMTP to a local Mailpit, never to a public inbox.
// Disable artifacts containing one-time codes, cookies or email message bodies.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
const mailpitUrl = process.env.TEST_MAILPIT_URL;
const screenshotDirectory = process.env.SOON_THEME_QA_DIR;
test.skip(!mailpitUrl, 'Set TEST_MAILPIT_URL explicitly for the isolated account/SMTP scenario.');

const ownerAnswers = [
  [10, 20],
  [5, 10],
  [30, 60],
  [5, 15],
  [3, 10],
];
const partnerAnswers = [
  [10, 20],
  [10, 20],
  [90, 120],
  [10, 20],
  [0, 0],
];

async function inspectArchiveWidths(page: Page, selector: string, prefix: string): Promise<void> {
  for (const width of [320, 360, 800, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator(selector)).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    if (screenshotDirectory)
      await page.locator(selector).screenshot({
        path: join(screenshotDirectory, `${prefix}-${width}.png`),
        animations: 'disabled',
      });
  }
  await page.setViewportSize({ width: 360, height: 800 });
}

async function completeQuestions(page: Page, answers: number[][]): Promise<void> {
  for (let index = 0; index < answers.length; index++) {
    await page.getByLabel('От', { exact: true }).fill(String(answers[index][0]));
    await page.getByLabel('До', { exact: true }).fill(String(answers[index][1]));
    await page
      .getByRole('button', { name: index === 4 ? 'Проверить ответы' : 'Далее', exact: true })
      .click();
  }
  await page.getByRole('button', { name: 'Отправить ответы', exact: true }).click();
}

async function mailCode(email: string, seenMessages: Set<string>): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const list = await fetch(new URL('/api/v1/messages?limit=100', mailpitUrl), {
      signal: AbortSignal.timeout(3000),
    });
    if (!list.ok) throw new Error('The isolated Mailpit inbox is unavailable.');
    const summaries = (await list.json()) as {
      messages: { ID: string; To: { Address: string }[] }[];
    };
    const message = summaries.messages.find(
      (item) =>
        !seenMessages.has(item.ID) && item.To.some((to) => to.Address.toLowerCase() === email),
    );
    if (message) {
      seenMessages.add(message.ID);
      const detail = await fetch(
        new URL(`/api/v1/message/${encodeURIComponent(message.ID)}`, mailpitUrl),
        { signal: AbortSignal.timeout(3000) },
      );
      if (!detail.ok) throw new Error('The isolated Mailpit message is unavailable.');
      const body = (await detail.json()) as { Text: string };
      const code = body.Text.match(/\b\d{6}\b/)?.[0];
      if (!code) throw new Error('The isolated email does not contain a six-digit code.');
      return code;
    }
    await delay(100);
  }
  throw new Error('Mailpit did not receive the expected isolated test email.');
}

async function requestCode(page: Page, email: string): Promise<{ resendAt: string }> {
  await page.getByLabel('Твой email', { exact: true }).fill(email);
  const response = page.waitForResponse(
    (reply) =>
      reply.url().endsWith('/api/auth/request-code') && reply.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Получить код', exact: true }).click();
  const sent = await response;
  expect(sent.status()).toBe(200);
  await expect(page.getByLabel('Код из письма', { exact: true })).toBeVisible();
  return (await sent.json()) as { resendAt: string };
}

async function verifyCode(page: Page, code: string): Promise<void> {
  await page.getByLabel('Код из письма', { exact: true }).fill(code);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
}

test('guest result → optional email account → explicit own archive → second device → deletion preserves guest drafts', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(150_000); // A second device observes the real server's 60-second email cooldown.
  const inbox = new URL(mailpitUrl!);
  expect(['http:', 'https:'].includes(inbox.protocol)).toBe(true);
  expect(['localhost', '127.0.0.1', '[::1]'].includes(inbox.hostname)).toBe(true);
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl || new URL(databaseUrl).pathname !== '/soon_test') {
    throw new Error(
      'Account E2E requires TEST_DATABASE_URL explicitly set to the isolated soon_test database.',
    );
  }
  const email = `e2e-${randomUUID()}@integration.invalid`;
  if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
  const seenMessages = new Set<string>();
  const ownerContext = await browser.newContext({
    viewport: { width: 360, height: 800 },
    isMobile: true,
    hasTouch: true,
  });
  const partnerContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const otherContext = await browser.newContext({
    viewport: { width: 360, height: 800 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const owner = await ownerContext.newPage();
    const partner = await partnerContext.newPage();
    const otherDevice = await otherContext.newPage();
    await owner.goto(baseURL!);
    await owner.getByRole('radio', { name: WALK_THEME.title, exact: true }).check();
    await owner.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
    await expect(owner).toHaveURL(/\/s\/[^/?#]+$/);
    const roomUrl = owner.url();
    const sessionId = new URL(roomUrl).pathname.split('/').pop()!;
    await expect(owner.locator('.room-sidebar .theme-badge')).toHaveText(WALK_THEME.title);
    const invitation = await owner
      .getByRole('textbox', { name: 'Ссылка приглашения', exact: true })
      .inputValue();
    await completeQuestions(owner, ownerAnswers);
    await expect(
      owner.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
    ).toBeVisible();
    await expect(
      owner.getByRole('link', { name: 'Сохранить мои ответы', exact: true }),
    ).toHaveCount(0);
    await partner.goto(invitation);
    await partner.getByRole('button', { name: 'Присоединиться', exact: true }).click();
    await completeQuestions(partner, partnerAnswers);
    await expect(owner.getByRole('heading', { name: 'Теперь понятнее.', exact: true })).toBeVisible(
      { timeout: 15_000 },
    );
    await expect(owner.locator('.comparison-card')).toHaveCount(5);
    const originalGuest = (await ownerContext.cookies()).find((cookie) =>
      /soon_guest/.test(cookie.name),
    )?.value;
    expect(originalGuest !== undefined).toBe(true);

    // A separate unfinished room must survive registration, logout and account deletion.
    await owner.goto(baseURL!);
    await owner.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
    await expect(owner.getByLabel('От', { exact: true })).toBeVisible();
    const draftRoomUrl = owner.url();
    const draftRoomId = new URL(draftRoomUrl).pathname.split('/').pop()!;
    await owner.getByLabel('От', { exact: true }).fill('3');
    await owner.getByLabel('До', { exact: true }).fill('7');
    const draftKey = `soon:draft:${draftRoomId}:time-ru-v1`;
    const originalDraft = await owner.evaluate((key) => localStorage.getItem(key), draftKey);
    expect(originalDraft !== null).toBe(true);

    await owner.goto(roomUrl);
    await owner.getByRole('link', { name: 'Сохранить мои ответы', exact: true }).click();
    await owner.getByRole('link', { name: 'Продолжить по email', exact: true }).click();
    const firstChallenge = await requestCode(owner, email);
    const code = await mailCode(email, seenMessages);
    await verifyCode(owner, code === '000000' ? '000001' : '000000');
    await expect(owner.getByRole('alert')).toContainText('Код не подошёл или истёк');
    await verifyCode(owner, code);
    await expect(owner).toHaveURL(/\/save\/[^/?#]+$/);
    const consent = owner.getByRole('checkbox', {
      name: 'Сохранить только мои пять ответов до удаления мной личной записи или аккаунта.',
      exact: true,
    });
    await expect(consent).not.toBeChecked();
    await expect(
      owner.getByRole('button', { name: 'Сохранить мои ответы', exact: true }),
    ).toBeDisabled();
    expect((await owner.request.get(`${baseURL}/api/account/answers`)).status()).toBe(200);
    expect(
      (await (await owner.request.get(`${baseURL}/api/account/answers`)).json()).entries.length,
    ).toBe(0);
    expect(
      (await ownerContext.cookies()).find((cookie) => /soon_guest/.test(cookie.name))?.value ===
        originalGuest,
    ).toBe(true);
    expect(
      (await owner.evaluate((key) => localStorage.getItem(key), draftKey)) === originalDraft,
    ).toBe(true);
    await consent.check();
    await owner.getByRole('button', { name: 'Сохранить мои ответы', exact: true }).click();
    await owner.getByRole('link', { name: 'Открыть мои ответы', exact: true }).click();
    await expect(owner).toHaveURL(/\/account\/answers\/[^/?#]+$/);
    const entryUrl = owner.url();
    await expect(owner.locator('.detail-answer-list .personal-answer-row')).toHaveCount(5);
    await expect(owner.locator('.personal-theme strong')).toHaveText(WALK_THEME.title);
    await inspectArchiveWidths(owner, '.personal-theme', 'archive-detail-walk');
    await expect(owner.locator('.comparison-card')).toHaveCount(0);
    const entryId = new URL(entryUrl).pathname.split('/').pop()!;
    const saved = await (
      await owner.request.get(`${baseURL}/api/account/answers/${entryId}`)
    ).json();
    expect(saved.questionSetVersion).toBe('walk-ru-v1');
    expect(
      saved.answers.map((answer: { minMinutes: number; maxMinutes: number }) => [
        answer.minMinutes,
        answer.maxMinutes,
      ]),
    ).toEqual(ownerAnswers);

    await otherDevice.goto(`${baseURL}/login`);
    const cooldown = Math.max(0, Date.parse(firstChallenge.resendAt) - Date.now() + 100);
    if (cooldown) await delay(cooldown);
    await requestCode(otherDevice, email);
    await verifyCode(otherDevice, await mailCode(email, seenMessages));
    await expect(otherDevice).toHaveURL(/\/account$/);
    await expect(otherDevice.locator('.archive-card')).toHaveCount(1);
    await expect(otherDevice.locator('.archive-card h2')).toHaveText(WALK_THEME.title);
    await inspectArchiveWidths(otherDevice, '.archive-list', 'archive-list-walk');
    expect((await otherContext.cookies()).some((cookie) => /soon_guest/.test(cookie.name))).toBe(
      false,
    );
    await otherDevice.locator('.archive-card').click();
    await expect(otherDevice.locator('.detail-answer-list .personal-answer-row')).toHaveCount(5);
    await expect(otherDevice.locator('.personal-theme strong')).toHaveText(WALK_THEME.title);
    await otherDevice.getByRole('link', { name: 'Открыть общее сравнение', exact: true }).click();
    await expect(
      otherDevice.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
    ).toBeVisible();
    const liveAccountOnlyTab = await otherContext.newPage();
    await liveAccountOnlyTab.goto(roomUrl);
    await expect(
      liveAccountOnlyTab.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
    ).toBeVisible();

    await owner.goto(`${baseURL}/account`);
    await owner.getByRole('button', { name: 'Выйти', exact: true }).click();
    await expect(owner).toHaveURL(`${baseURL}/`);
    expect(
      (await owner.evaluate((key) => localStorage.getItem(key), draftKey)) === originalDraft,
    ).toBe(true);
    expect(
      (await ownerContext.cookies()).find((cookie) => /soon_guest/.test(cookie.name))?.value ===
        originalGuest,
    ).toBe(true);
    await owner.goto(roomUrl);
    await expect(
      owner.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
    ).toBeVisible();

    await otherDevice.goto(entryUrl);
    await otherDevice
      .getByRole('button', { name: 'Удалить эту личную запись', exact: true })
      .click();
    await otherDevice.getByRole('button', { name: 'Да, удалить запись', exact: true }).click();
    await expect(otherDevice).toHaveURL(/\/account$/);
    await expect(otherDevice.locator('.archive-card')).toHaveCount(0);
    await otherDevice
      .getByRole('button', { name: 'Удалить аккаунт и мои личные ответы', exact: true })
      .click();
    await otherDevice.getByRole('button', { name: 'Да, удалить аккаунт', exact: true }).click();
    await expect(otherDevice).toHaveURL(`${baseURL}/`);
    expect((await (await otherDevice.request.get(`${baseURL}/api/account`)).json()).account).toBe(
      null,
    );
    await expect(
      liveAccountOnlyTab.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
    ).toHaveCount(0);
    await expect(liveAccountOnlyTab.locator('.comparison-card')).toHaveCount(0);
    await owner.goto(draftRoomUrl);
    await owner.getByRole('button', { name: '← Назад', exact: true }).click();
    await expect(owner.getByLabel('От', { exact: true })).toHaveValue('3');
    await expect(owner.getByLabel('До', { exact: true })).toHaveValue('7');
    expect(
      (await owner.evaluate((key) => localStorage.getItem(key), draftKey)) === originalDraft,
    ).toBe(true);
    expect((await owner.request.get(`${baseURL}/api/sessions/${sessionId}/results`)).status()).toBe(
      200,
    );
  } finally {
    // Remove only this test's disposable account and captured messages; never wipe an inbox.
    for (const context of [ownerContext, otherContext]) {
      try {
        const state = await (await context.request.get(`${baseURL}/api/account`)).json();
        if (state.account?.email === email)
          await context.request.delete(`${baseURL}/api/account`, {
            headers: { Origin: baseURL! },
            data: { confirmation: 'delete-account' },
          });
      } catch {
        /* The failure report remains the original UI failure. */
      }
    }
    if (seenMessages.size) {
      await fetch(new URL('/api/v1/messages', mailpitUrl), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ IDs: [...seenMessages] }),
        signal: AbortSignal.timeout(3000),
      }).catch(() => {});
    }
    await ownerContext.close();
    await partnerContext.close();
    await otherContext.close();
  }
});
