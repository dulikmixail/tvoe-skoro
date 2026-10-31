import { expect, test, type Page } from '@playwright/test';
import { QUESTIONS } from '@soon/shared';

const answers = [
  [10, 20],
  [5, 10],
  [30, 60],
  [5, 15],
  [3, 10],
];

async function createRoom(
  page: Page,
): Promise<{ roomUrl: string; sessionId: string; draftKey: string }> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
  await expect(page).toHaveURL(/\/s\/[^/?#]+$/);
  await expect(page.getByLabel('От', { exact: true })).toBeVisible();
  const sessionId = new URL(page.url()).pathname.split('/').pop()!;
  return { roomUrl: page.url(), sessionId, draftKey: `soon:draft:${sessionId}:time-ru-v1` };
}

async function reviewAnswers(page: Page): Promise<void> {
  for (let index = 0; index < answers.length; index++) {
    await page.getByLabel('От', { exact: true }).fill(String(answers[index][0]));
    await page.getByLabel('До', { exact: true }).fill(String(answers[index][1]));
    await page
      .getByRole('button', { name: index === 4 ? 'Проверить ответы' : 'Далее', exact: true })
      .click();
  }
  await expect(page.getByRole('heading', { name: 'Всё так?', exact: true })).toBeVisible();
}

test('offline edits survive closing the tab and reopening the saved room', async ({
  page,
  context,
}) => {
  const { roomUrl } = await createRoom(page);
  await context.setOffline(true);
  await expect(page.getByText('Сейчас нет сети.', { exact: false })).toBeVisible();
  await page.getByLabel('От', { exact: true }).fill('11');
  await page.getByLabel('До', { exact: true }).fill('21');
  await expect(page.locator('.answer-preview .preview-value')).toHaveText('11–21 мин');
  await page.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(page.getByLabel('От', { exact: true })).toHaveValue('');
  await expect(page.locator('.answer-preview .preview-value')).toHaveCount(0);
  await expect(
    page.locator('.answer-preview .ribbon-fill, .answer-preview .ribbon-point'),
  ).toHaveCount(0);
  await page.close();

  await context.setOffline(false);
  const reopened = await context.newPage();
  await reopened.goto('/');
  await reopened.getByRole('link', { name: 'Продолжить ответы', exact: false }).click();
  await expect(reopened).toHaveURL(roomUrl);
  await expect(reopened.getByText('2 из 5', { exact: true })).toBeVisible();
  await expect(reopened.locator('.answer-preview .preview-value')).toHaveCount(0);
  await reopened.getByRole('button', { name: '← Назад', exact: true }).click();
  await expect(reopened.getByLabel('От', { exact: true })).toHaveValue('11');
  await expect(reopened.getByLabel('До', { exact: true })).toHaveValue('21');
  await expect(reopened.locator('.answer-preview .preview-value')).toHaveText('11–21 мин');
});

test('a lost submit response preserves the draft until the server confirms the saved answers', async ({
  page,
  context,
}) => {
  const { sessionId, draftKey } = await createRoom(page);
  await reviewAnswers(page);
  const draftBefore = await page.evaluate((key) => localStorage.getItem(key), draftKey);
  expect(draftBefore).not.toBeNull();
  const stateUrl = `**/api/sessions/${sessionId}`;
  let submitRequests = 0;
  await page.route(stateUrl, (route) => route.abort('failed'));
  await page.route(`**/api/sessions/${sessionId}/submit`, async (route) => {
    submitRequests++;
    // Commit to the real API, then lose only the response seen by the browser.
    const committed = await route.fetch();
    expect(committed.status()).toBe(200);
    await route.abort('failed');
  });
  await page.getByRole('button', { name: 'Отправить ответы', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Проверить отправку', exact: true })).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Проверяем отправку…', exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('.review-panel .companion-message')).toHaveText(
    'Пока не знаем, дошли ли ответы. Сначала проверим отправку.',
  );
  expect(await page.evaluate((key) => localStorage.getItem(key), draftKey)).toBe(draftBefore);

  await context.setOffline(true);
  await expect(page.locator('.review-panel .companion-message')).toHaveText(
    'Подтверждение ждёт сети. Повторно отправлять пока не нужно.',
  );
  expect(await page.evaluate((key) => localStorage.getItem(key), draftKey)).toBe(draftBefore);

  await page.unroute(stateUrl);
  let releaseState = () => {};
  const stateGate = new Promise<void>((resolve) => {
    releaseState = resolve;
  });
  await page.route(stateUrl, async (route) => {
    await stateGate;
    await route.continue();
  });
  try {
    await context.setOffline(false);
    await expect(page.locator('.review-panel .companion-message')).toHaveText(
      'Проверяем отправку. Подождём подтверждения.',
    );
    await expect(
      page.getByRole('button', { name: 'Проверяем отправку…', exact: true }),
    ).toBeDisabled();
    expect(await page.evaluate((key) => localStorage.getItem(key), draftKey)).toBe(draftBefore);
  } finally {
    releaseState();
  }
  await expect(
    page.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Отправка подтверждена. Ваши ответы сохранены.', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('.own-answers .answer-summary').first()).toContainText('10–20 мин');
  expect(await page.evaluate((key) => localStorage.getItem(key), draftKey)).toBeNull();
  expect(submitRequests).toBe(1);
});

test('another tab accepts server answers and locks its stale editor after submission', async ({
  page,
  context,
}) => {
  const { roomUrl, draftKey } = await createRoom(page);
  const second = await context.newPage();
  await second.goto(roomUrl);
  await second.getByLabel('От', { exact: true }).fill('80');
  await second.getByLabel('До', { exact: true }).fill('90');
  await expect(second.locator('.answer-preview .preview-value')).toHaveText('80–90 мин');
  await reviewAnswers(page);
  await page.getByRole('button', { name: 'Отправить ответы', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
  ).toBeVisible();

  await second.bringToFront();
  await expect(
    second.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
  ).toBeVisible();
  await expect(
    second.getByText('Ответы отправлены из другой вкладки. Показываем сохранённую версию.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(second.getByLabel('От', { exact: true })).toHaveCount(0);
  await expect(second.locator('figure.answer-preview')).toHaveCount(0);
  await expect(second.locator('.own-answers .answer-summary').first()).toContainText('10–20 мин');
  expect(await second.evaluate((key) => localStorage.getItem(key), draftKey)).toBeNull();
});

test('blocked local storage explains the limitation while allowing completion on the open page', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Storage is blocked', 'SecurityError');
      },
    });
  });
  await createRoom(page);
  await expect(
    page.getByText('Браузер не разрешает локальное сохранение.', { exact: false }),
  ).toBeVisible();
  await reviewAnswers(page);
  await expect(
    page.getByText('Черновик хранится только на открытой странице', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Отправить ответы', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.own-answers .answer-summary')).toHaveCount(5);
});

test('a sibling submission received during a rate-limited submit is checked after Retry-After', async ({
  page,
  context,
}) => {
  await page.clock.install();
  const { roomUrl, sessionId } = await createRoom(page);
  await reviewAnswers(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  const statusPath = `/api/sessions/${sessionId}`;
  let statusRequests = 0;
  page.on('request', (request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname === statusPath)
      statusRequests += 1;
  });
  let releaseSubmit = (): void => {};
  let markStarted = (): void => {};
  const submitGate = new Promise<void>((resolve) => {
    releaseSubmit = resolve;
  });
  const submitStarted = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  let submissions = 0;
  await page.route(`**${statusPath}/submit`, async (route) => {
    submissions += 1;
    markStarted();
    await submitGate;
    await route.fulfill({
      status: 429,
      headers: { 'Retry-After': '60' },
      json: {
        code: 'RATE_LIMITED',
        message: 'Подожди перед повторной попыткой.',
      },
    });
  });
  let sibling: Page | undefined;
  try {
    await page.evaluate((id) => {
      const state = window as unknown as { __peerSubmitted: boolean };
      state.__peerSubmitted = false;
      window.addEventListener('storage', (event) => {
        if (event.key !== 'soon:rooms:v1' || !event.newValue) return;
        const rooms = JSON.parse(event.newValue) as Array<{ sessionId: string; status: string }>;
        if (rooms.some((room) => room.sessionId === id && room.status === 'waiting'))
          state.__peerSubmitted = true;
      });
    }, sessionId);
    await page.getByRole('button', { name: 'Отправить ответы', exact: true }).click();
    await submitStarted;
    // Commit the same browser's answers while the first tab is still waiting for its response.
    const committed = await context.request.post(`${statusPath}/submit`, {
      headers: { Origin: new URL(roomUrl).origin },
      data: {
        questionSetVersion: 'time-ru-v1',
        answers: QUESTIONS.map((question, index) => ({
          questionId: question.id,
          minMinutes: answers[index]![0],
          maxMinutes: answers[index]![1],
        })),
      },
    });
    expect(committed.status()).toBe(200);
    sibling = await context.newPage();
    sibling.on('pageerror', (error) => errors.push(error.name));
    await page.bringToFront();
    expect(await page.evaluate(() => document.visibilityState)).toBe('visible');
    await sibling.goto(roomUrl);
    await expect(
      sibling.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __peerSubmitted: boolean }).__peerSubmitted),
      )
      .toBe(true);
    await sibling.close();
    sibling = undefined;
    expect(statusRequests).toBe(0);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
    const rateLimited = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `${statusPath}/submit` && response.status() === 429,
    );
    releaseSubmit();
    await (await rateLimited).finished();
    await page.clock.runFor(32);
    await expect(page.getByText('Слишком много запросов.', { exact: false })).toBeVisible();
    await page.clock.runFor(59000);
    expect(statusRequests).toBe(0);
    await page.clock.runFor(1001);
    await expect.poll(() => statusRequests).toBe(1);
    await page.clock.resume();
    await expect(
      page.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('Ответы отправлены из другой вкладки.', { exact: false }),
    ).toBeVisible();
    await expect(page.getByLabel('От', { exact: true })).toHaveCount(0);
    expect(submissions).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    releaseSubmit();
    await page.clock.resume();
    await page.unrouteAll({ behavior: 'wait' });
    await sibling?.close();
  }
});
