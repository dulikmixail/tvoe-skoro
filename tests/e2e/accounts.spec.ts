import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test, type Page } from '@playwright/test';
import { WALK_THEME } from '@soon/shared';
import type { PersonalAnswers, PersonalDictionaryPage } from '@soon/shared';
import { deferred } from '../support/deferred';

// The optional account scenario sends real SMTP to a local Mailpit, never to a public inbox.
// Disable artifacts containing one-time codes, cookies or email message bodies.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
const mailpitUrl = process.env.TEST_MAILPIT_URL;
const screenshotDirectory = process.env.SOON_THEME_QA_DIR;
const dictionaryScreenshotDirectory = process.env.SOON_DICTIONARY_QA_DIR;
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
const walkingPhrases = [
  '«Сейчас выйду»',
  '«Буду через пару минут»',
  '«Давай ненадолго»',
  '«На минутку»',
  '«Скоро вернёмся»',
];

async function expectWalkingDictionary(page: Page, saved: PersonalAnswers): Promise<void> {
  await expect(
    page.getByRole('heading', { name: 'Мой словарик времени', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.dictionary-round')).toHaveCount(1);
  await expect(page.locator('.dictionary-card')).toHaveCount(5);
  await expect(page.locator('.comparison-card')).toHaveCount(0);
  for (let index = 0; index < saved.questions.length; index++) {
    const card = page.locator('.dictionary-card').nth(index);
    const answer = saved.answers[index];
    const range =
      answer.minMinutes === answer.maxMinutes
        ? `${answer.minMinutes} мин`
        : `${answer.minMinutes}–${answer.maxMinutes} мин`;
    await expect(card.locator('.dictionary-phrase')).toHaveText(walkingPhrases[index]);
    await expect(card.locator('.dictionary-theme')).toHaveText(WALK_THEME.title);
    await expect(card.locator('.dictionary-context')).toHaveText(saved.questions[index].context);
    await expect(card.locator('.dictionary-question')).toHaveText(saved.questions[index].text);
    await expect(card.locator('.dictionary-range')).toHaveText(range);
    await expect(card.locator('.dictionary-date')).toHaveAttribute('datetime', saved.completedAt);
    await expect(card.locator('.dictionary-date')).not.toBeEmpty();
    await expect(card.locator('.dictionary-date')).toContainText('Раунд завершён');
  }
  const source = page.getByRole('link', { name: 'Открыть личную запись', exact: true });
  expect(
    new URL((await source.getAttribute('href'))!, page.url()).pathname ===
      `/account/answers/${saved.id}`,
  ).toBe(true);
  await expect(page.getByRole('button', { name: 'Показать ещё раунды', exact: true })).toHaveCount(
    0,
  );
}

async function inspectDictionaryWidths(page: Page): Promise<void> {
  for (const width of [320, 360, 800, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('.dictionary-card')).toHaveCount(5);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    if (dictionaryScreenshotDirectory) {
      await page.locator('.dictionary-intro img').evaluateAll(async (images) => {
        await Promise.all(images.map((image) => (image as HTMLImageElement).decode()));
      });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await page.locator('.dictionary-intro').screenshot({
        path: join(dictionaryScreenshotDirectory, `dictionary-intro-${width}.png`),
        animations: 'disabled',
      });
      await page.locator('.dictionary-board').screenshot({
        path: join(dictionaryScreenshotDirectory, `dictionary-walk-${width}.png`),
        animations: 'disabled',
      });
    }
  }
  await page.setViewportSize({ width: 360, height: 800 });
}

async function expectDictionaryPagingRecovery(page: Page, saved: PersonalAnswers): Promise<void> {
  // Keep the real authenticated account, but control page boundaries and network failure.
  // Distinct saved rounds must retain their own snapshot even when all five phrases match.
  const entries: PersonalAnswers[] = Array.from({ length: 11 }, (_, index) => ({
    ...saved,
    id: randomUUID(),
    sourceSessionId: randomUUID(),
    questions: saved.questions.map((question) => ({
      ...question,
      context: `${question.context} Сохранённая ситуация раунда ${index + 1}.`,
      text: `${question.text} Формулировка раунда ${index + 1}.`,
    })),
    answers: saved.answers.map((answer) => ({ ...answer })),
    completedAt: new Date(Date.UTC(2026, 9, 1, 12, 0, index)).toISOString(),
  }));
  const firstPage: PersonalDictionaryPage = {
    entries: entries.slice(0, 10),
    nextCursor: entries[9].id,
  };
  const lastPage: PersonalDictionaryPage = { entries: entries.slice(10), nextCursor: null };
  const pattern = '**/api/account/dictionary*';
  let pageAttempts = 0;
  const { promise: held, resolve: release } = deferred();
  await page.route(pattern, async (route) => {
    const before = new URL(route.request().url()).searchParams.get('before');
    if (before === null) {
      await route.fulfill({ status: 200, json: firstPage });
      return;
    }
    expect(before === entries[9].id).toBe(true);
    pageAttempts += 1;
    if (pageAttempts === 1) await route.abort('internetdisconnected');
    else {
      await held;
      await route.fulfill({ status: 200, json: lastPage });
    }
  });
  try {
    await page.getByRole('link', { name: 'Открыть словарик времени', exact: true }).click();
    const heading = page.getByRole('heading', { name: 'Мой словарик времени', exact: true });
    await expect(heading).toBeFocused();
    await expect(page.locator('.dictionary-round')).toHaveCount(10);
    await expect(page.locator('.dictionary-card')).toHaveCount(50);
    await expect(
      page.locator('.dictionary-round').first().locator('.dictionary-context').first(),
    ).toHaveText(entries[0].questions[0].context);
    await expect(
      page.locator('.dictionary-round').last().locator('.dictionary-question').first(),
    ).toHaveText(entries[9].questions[0].text);
    await page.getByRole('button', { name: 'Показать ещё раунды', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Проверь подключение');
    await expect(page.locator('.dictionary-card')).toHaveCount(50);
    const retry = page.getByRole('button', { name: 'Повторить загрузку', exact: true });
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('button', { name: 'Загружаем раунды…', exact: true }),
    ).toBeDisabled();
    await expect(page.locator('.dictionary-card')).toHaveCount(50);
    await expect.poll(() => pageAttempts).toBe(2);
    release();
    await expect(page.locator('.dictionary-round')).toHaveCount(11);
    await expect(page.locator('.dictionary-card')).toHaveCount(55);
    await expect(page.locator('.dictionary-source-link')).toHaveCount(11);
    await expect(page.locator('.dictionary-count')).toHaveAttribute('role', 'status');
    await expect(page.locator('.dictionary-count')).toHaveAttribute('aria-atomic', 'true');
    await expect(page.locator('.dictionary-count')).toContainText('Загружено раундов: 11');
    await expect(page.locator('.dictionary-count')).toContainText('карточек: 55');
    await expect(
      page.locator('.dictionary-round').last().locator('.dictionary-context').first(),
    ).toHaveText(entries[10].questions[0].context);
    await expect(
      page.getByRole('button', { name: 'Показать ещё раунды', exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(
      page.locator('.dictionary-round').nth(10).getByRole('heading', { level: 2 }),
    ).toBeFocused();
  } finally {
    release();
    await page.unroute(pattern);
  }
  await page.getByRole('link', { name: '← Все мои ответы', exact: true }).click();
}

async function expectStaleDictionaryDenialIgnored(
  page: Page,
  saved: PersonalAnswers,
): Promise<void> {
  const pattern = '**/api/account/dictionary';
  let holdFirst = true;
  const { promise: held, resolve: release } = deferred();
  const { promise: firstRead, resolve: read } = deferred();
  await page.route(pattern, async (route) => {
    if (!holdFirst) {
      await route.continue();
      return;
    }
    holdFirst = false;
    const authorized = await route.fetch();
    expect(authorized.status()).toBe(200);
    read();
    await held;
    await route.fulfill({
      status: 401,
      json: { code: 'ACCOUNT_SESSION_REQUIRED', message: 'Войди в аккаунт.' },
    });
  });
  try {
    await page.getByRole('link', { name: 'Открыть словарик времени', exact: true }).click();
    await firstRead;
    await expect(page.locator('.dictionary-card')).toHaveCount(0);
    await page.evaluate(() => {
      const channel = new BroadcastChannel('soon-account-changed');
      channel.postMessage({ changed: true });
      channel.close();
    });
    await expectWalkingDictionary(page, saved);
    const source = page.getByRole('link', { name: 'Открыть личную запись', exact: true });
    await source.focus();
    const staleReply = page.waitForResponse(
      (reply) =>
        new URL(reply.url()).pathname === '/api/account/dictionary' && reply.status() === 401,
    );
    release();
    await (await staleReply).finished();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expectWalkingDictionary(page, saved);
    await expect(source).toBeFocused();
    await expect(
      page.getByRole('heading', { name: 'Войди, чтобы открыть свой словарик', exact: true }),
    ).toHaveCount(0);
    expect(
      (await page.request.get(new URL('/api/account/dictionary', page.url()).href)).status(),
    ).toBe(200);
  } finally {
    release();
    await page.unroute(pattern);
  }
}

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
  const email = `e2e-${randomUUID()}@integration.invalid`;
  if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
  if (dictionaryScreenshotDirectory)
    await mkdir(dictionaryScreenshotDirectory, { recursive: true });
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
    const pageErrors: Error[] = [];
    for (const context of [ownerContext, partnerContext, otherContext])
      context.on('page', (page) => page.on('pageerror', (error) => pageErrors.push(error)));
    for (const page of [owner, partner, otherDevice])
      page.on('pageerror', (error) => pageErrors.push(error));
    const { roomUrl, sessionId, originalGuest } =
      await test.step('Complete a guest round in two independent browsers', async () => {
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
        await expect(
          owner.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
        ).toBeVisible({ timeout: 15_000 });
        await expect(owner.locator('.comparison-card')).toHaveCount(5);
        const originalGuest = (await ownerContext.cookies()).find((cookie) =>
          /soon_guest/.test(cookie.name),
        )?.value;
        expect(originalGuest !== undefined).toBe(true);
        return { roomUrl, sessionId, originalGuest };
      });

    const { draftRoomUrl, draftKey, originalDraft } =
      await test.step('Keep a separate unfinished guest draft', async () => {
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
        return { draftRoomUrl, draftKey, originalDraft };
      });

    const { firstChallenge, consent } =
      await test.step('Sign in by email without saving answers before consent', async () => {
        await owner.goto(roomUrl);
        await owner.getByRole('link', { name: 'Сохранить мои ответы', exact: true }).click();
        await owner.getByRole('link', { name: 'Продолжить со входом', exact: true }).click();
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
        const emptyDictionary = await ownerContext.newPage();
        await emptyDictionary.goto(`${baseURL}/account/dictionary`);
        await expect(
          emptyDictionary.getByRole('heading', { name: 'Мой словарик времени', exact: true }),
        ).toBeFocused();
        await expect(
          emptyDictionary.getByRole('heading', {
            name: 'В словарике пока нет ответов',
            exact: true,
          }),
        ).toBeVisible();
        await expect(emptyDictionary.locator('.dictionary-card')).toHaveCount(0);
        const emptyPage: PersonalDictionaryPage = await (
          await emptyDictionary.request.get(`${baseURL}/api/account/dictionary`)
        ).json();
        expect(emptyPage).toEqual({ entries: [], nextCursor: null });
        await emptyDictionary.close();
        expect(
          (await ownerContext.cookies()).find((cookie) => /soon_guest/.test(cookie.name))?.value ===
            originalGuest,
        ).toBe(true);
        expect(
          (await owner.evaluate((key) => localStorage.getItem(key), draftKey)) === originalDraft,
        ).toBe(true);
        return { firstChallenge, consent };
      });

    const { entryUrl, saved } =
      await test.step('Save only the owner answers after explicit consent', async () => {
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
        const saved: PersonalAnswers = await (
          await owner.request.get(`${baseURL}/api/account/answers/${entryId}`)
        ).json();
        expect(saved.questionSetVersion).toBe('walk-ru-v1');
        expect(
          saved.answers.map((answer: { minMinutes: number; maxMinutes: number }) => [
            answer.minMinutes,
            answer.maxMinutes,
          ]),
        ).toEqual(ownerAnswers);
        return { entryUrl, saved };
      });

    await test.step('Sign in on a second device and open the saved dictionary', async () => {
      await otherDevice.goto(`${baseURL}/account/dictionary`);
      await expect(
        otherDevice.getByRole('heading', {
          name: 'Войди, чтобы открыть свой словарик',
          exact: true,
        }),
      ).toBeVisible();
      await otherDevice.getByRole('main').getByRole('link', { name: 'Войти', exact: true }).click();
      const cooldown = Math.max(0, Date.parse(firstChallenge.resendAt) - Date.now() + 100);
      if (cooldown) await delay(cooldown);
      await requestCode(otherDevice, email);
      await verifyCode(otherDevice, await mailCode(email, seenMessages));
      await expect
        .poll(() => new URL(otherDevice.url()).pathname === '/account/dictionary')
        .toBe(true);
      await expectWalkingDictionary(otherDevice, saved);
      await inspectDictionaryWidths(otherDevice);
    });

    const search = await test.step('Filter saved cards by phrase and theme', async () => {
      const search = otherDevice.getByRole('searchbox', { name: 'Поиск по фразе', exact: true });
      await search.fill('«НА  МИНУТКУ»');
      const filteredReply = otherDevice.waitForResponse((reply) => {
        const url = new URL(reply.url());
        return (
          url.pathname === '/api/account/dictionary' &&
          url.searchParams.get('q') === 'на минутку' &&
          url.searchParams.get('themeId') === 'walk'
        );
      });
      await otherDevice.getByRole('radio', { name: WALK_THEME.title, exact: true }).check();
      const filteredResponse = await filteredReply;
      expect(filteredResponse.status()).toBe(200);
      const filteredSnapshot: PersonalDictionaryPage = await filteredResponse.json();
      expect(filteredSnapshot).toEqual({ entries: [saved], nextCursor: null });
      await expect(otherDevice.locator('.dictionary-card')).toHaveCount(1);
      await expect(otherDevice.locator('.dictionary-phrase')).toHaveText('«На минутку»');
      await expect(otherDevice.locator('.dictionary-context')).toHaveText(
        saved.questions[3].context,
      );
      await expect(otherDevice.locator('.dictionary-question')).toHaveText(saved.questions[3].text);
      await expect(otherDevice.locator('.dictionary-range')).toHaveText('5–15 мин');
      await expect(otherDevice.locator('.dictionary-date')).toHaveAttribute(
        'datetime',
        saved.completedAt,
      );
      await expect(otherDevice.locator('.dictionary-count')).toContainText('карточек: 1');
      return search;
    });

    await test.step('Navigate between dictionary, history and source while restoring focus', async () => {
      const historyAction = otherDevice.locator(
        `[data-history-entry="${saved.id}"][data-history-question="walk_coffee_stop"]`,
      );
      await expect(historyAction).toHaveAccessibleName('История этой ситуации');
      await historyAction.focus();
      await historyAction.press('Enter');
      await expect(otherDevice.locator('.history-page h1')).toBeFocused();
      await expect(otherDevice.locator('.history-record')).toHaveCount(1);
      await expect(otherDevice.locator('.history-context')).toContainText(
        saved.questions[3].context,
      );
      await expect(otherDevice.locator('.history-context')).toContainText(saved.questions[3].text);
      await expect(otherDevice.locator('.history-theme')).toHaveText(WALK_THEME.title);
      await expect(otherDevice.locator('.history-range')).toHaveText('5–15 мин');
      await expect(otherDevice.locator('.history-date')).toHaveAttribute(
        'datetime',
        saved.completedAt,
      );
      await expect(otherDevice.locator('.history-date')).toContainText('Раунд завершён');
      await expect(otherDevice.locator('.comparison-card')).toHaveCount(0);
      const historySource = otherDevice.getByRole('link', {
        name: 'Открыть личную запись',
        exact: true,
      });
      expect(new URL((await historySource.getAttribute('href'))!, otherDevice.url()).pathname).toBe(
        `/account/answers/${saved.id}`,
      );
      await historySource.click();
      await expect(otherDevice.locator('.detail-answer-list .personal-answer-row')).toHaveCount(5);
      await otherDevice.getByRole('link', { name: '← К истории ситуации', exact: true }).click();
      await expect(otherDevice.locator('.history-record')).toHaveCount(1);
      await expect(historySource).toBeFocused();
      await otherDevice.getByRole('link', { name: '← К словарику', exact: true }).click();
      await expect(otherDevice.locator('.dictionary-card')).toHaveCount(1);
      await expect(search).toHaveValue('«НА  МИНУТКУ»');
      await expect(
        otherDevice.getByRole('radio', { name: WALK_THEME.title, exact: true }),
      ).toBeChecked();
      await expect(historyAction).toBeFocused();
      await otherDevice.getByRole('radio', { name: 'Повседневное «скоро»', exact: true }).check();
      await expect(
        otherDevice.getByRole('heading', { name: 'Ничего не найдено', exact: true }),
      ).toBeVisible();
      await otherDevice.getByRole('button', { name: 'Показать все фразы', exact: true }).click();
      await expectWalkingDictionary(otherDevice, saved);
      await expect(search).toHaveValue('');
      await expect(search).toBeFocused();
    });

    const { liveAccountOnlyTab, liveDictionaryTab, liveHistoryTab } =
      await test.step('Recover pagination and open live archive views on another device', async () => {
        await otherDevice.getByRole('link', { name: '← Все мои ответы', exact: true }).click();
        await expect(otherDevice).toHaveURL(/\/account$/);
        await expect(otherDevice.locator('.archive-card')).toHaveCount(1);
        await expect(otherDevice.locator('.archive-card h2')).toHaveText(WALK_THEME.title);
        await inspectArchiveWidths(otherDevice, '.archive-list', 'archive-list-walk');
        expect(
          (await otherContext.cookies()).some((cookie) => /soon_guest/.test(cookie.name)),
        ).toBe(false);
        await expectDictionaryPagingRecovery(otherDevice, saved);
        await expectStaleDictionaryDenialIgnored(otherDevice, saved);
        await otherDevice.getByRole('link', { name: 'Открыть личную запись', exact: true }).click();
        await expect(otherDevice.locator('.detail-answer-list .personal-answer-row')).toHaveCount(
          5,
        );
        await expect(otherDevice.locator('.personal-theme strong')).toHaveText(WALK_THEME.title);
        await otherDevice.getByRole('link', { name: '← Все мои ответы', exact: true }).click();
        await otherDevice.locator('.archive-card').click();
        await expect(otherDevice.locator('.detail-answer-list .personal-answer-row')).toHaveCount(
          5,
        );
        await expect(otherDevice.locator('.personal-theme strong')).toHaveText(WALK_THEME.title);
        await otherDevice
          .getByRole('link', { name: 'Открыть общее сравнение', exact: true })
          .click();
        await expect(
          otherDevice.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
        ).toBeVisible();
        const liveAccountOnlyTab = await otherContext.newPage();
        await liveAccountOnlyTab.goto(roomUrl);
        await expect(
          liveAccountOnlyTab.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
        ).toBeVisible();
        const liveDictionaryTab = await otherContext.newPage();
        await liveDictionaryTab.goto(`${baseURL}/account/dictionary`);
        await expectWalkingDictionary(liveDictionaryTab, saved);
        const liveHistoryTab = await otherContext.newPage();
        await liveHistoryTab.goto(
          `${baseURL}/account/dictionary/history/${saved.id}/walk_coffee_stop`,
        );
        await expect(liveHistoryTab.locator('.history-record')).toHaveCount(1);
        return { liveAccountOnlyTab, liveDictionaryTab, liveHistoryTab };
      });

    await test.step('Log out without accepting a late private reply or changing the guest draft', async () => {
      // A successful server read captured before logout must never restore private cards later.
      const staleDictionaryTab = await ownerContext.newPage();
      let holdFirstDictionary = true;
      const { promise: heldDictionary, resolve: releaseDictionary } = deferred();
      const { promise: dictionaryRead, resolve: readDictionary } = deferred();
      await staleDictionaryTab.route('**/api/account/dictionary', async (route) => {
        if (!holdFirstDictionary) {
          await route.continue();
          return;
        }
        holdFirstDictionary = false;
        const authorized = await route.fetch();
        expect(authorized.status()).toBe(200);
        readDictionary();
        await heldDictionary;
        await route.fulfill({ response: authorized });
      });
      try {
        await staleDictionaryTab.goto(`${baseURL}/account/dictionary`);
        await dictionaryRead;
        await owner.goto(`${baseURL}/account`);
        await owner.getByRole('button', { name: 'Выйти', exact: true }).click();
        await expect(
          staleDictionaryTab.getByRole('heading', {
            name: 'Войди, чтобы открыть свой словарик',
            exact: true,
          }),
        ).toBeVisible();
        const staleReply = staleDictionaryTab.waitForResponse(
          (reply) =>
            new URL(reply.url()).pathname === '/api/account/dictionary' && reply.status() === 200,
        );
        releaseDictionary();
        await (await staleReply).finished();
        await staleDictionaryTab.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        await expect(staleDictionaryTab.locator('.dictionary-card')).toHaveCount(0);
        await expect(
          staleDictionaryTab.getByRole('heading', {
            name: 'Войди, чтобы открыть свой словарик',
            exact: true,
          }),
        ).toBeVisible();
      } finally {
        releaseDictionary();
        await staleDictionaryTab.close();
      }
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
    });

    await test.step('Delete a saved answer and update all open archive views', async () => {
      await otherDevice.goto(entryUrl);
      await otherDevice
        .getByRole('button', { name: 'Удалить эту личную запись', exact: true })
        .click();
      await otherDevice.getByRole('button', { name: 'Да, удалить запись', exact: true }).click();
      await expect(otherDevice).toHaveURL(/\/account$/);
      await expect(otherDevice.locator('.archive-card')).toHaveCount(0);
      await expect(liveDictionaryTab.locator('.dictionary-card')).toHaveCount(0);
      await expect(liveHistoryTab.locator('.history-record')).toHaveCount(0);
      await expect(liveHistoryTab.locator('.history-context')).toHaveCount(0);
      await expect(
        liveHistoryTab.getByRole('heading', { name: 'Эта история недоступна', exact: true }),
      ).toBeVisible();
      expect(
        (
          await otherDevice.request.get(
            `${baseURL}/api/account/answers/${saved.id}/history/walk_coffee_stop`,
          )
        ).status(),
      ).toBe(404);
      await expect(
        liveDictionaryTab.getByRole('heading', {
          name: 'В словарике пока нет ответов',
          exact: true,
        }),
      ).toBeVisible();
      const removedDictionary: PersonalDictionaryPage = await (
        await otherDevice.request.get(`${baseURL}/api/account/dictionary`)
      ).json();
      expect(removedDictionary).toEqual({ entries: [], nextCursor: null });
    });

    await test.step('Delete the account and revoke access in all open tabs', async () => {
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
      await expect(
        liveDictionaryTab.getByRole('heading', {
          name: 'Войди, чтобы открыть свой словарик',
          exact: true,
        }),
      ).toBeVisible();
      await expect(liveDictionaryTab.locator('.dictionary-card')).toHaveCount(0);
      expect((await otherDevice.request.get(`${baseURL}/api/account/dictionary`)).status()).toBe(
        401,
      );
      await expect(
        liveHistoryTab.getByRole('heading', { name: 'Войди, чтобы открыть историю', exact: true }),
      ).toBeVisible();
      await expect(liveHistoryTab.locator('.history-record')).toHaveCount(0);
      expect(
        (
          await otherDevice.request.get(
            `${baseURL}/api/account/answers/${saved.id}/history/walk_coffee_stop`,
          )
        ).status(),
      ).toBe(401);
    });

    await test.step('Retain guest drafts and room access after account deletion', async () => {
      await owner.goto(draftRoomUrl);
      await owner.getByRole('button', { name: '← Назад', exact: true }).click();
      await expect(owner.getByLabel('От', { exact: true })).toHaveValue('3');
      await expect(owner.getByLabel('До', { exact: true })).toHaveValue('7');
      expect(
        (await owner.evaluate((key) => localStorage.getItem(key), draftKey)) === originalDraft,
      ).toBe(true);
      expect(
        (await owner.request.get(`${baseURL}/api/sessions/${sessionId}/results`)).status(),
      ).toBe(200);
      expect(pageErrors.length).toBe(0);
    });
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
