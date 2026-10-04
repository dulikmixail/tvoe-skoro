import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  CreatedSession,
  CreateSessionRequest,
  Question,
  SessionResults,
  SessionState,
} from '@soon/shared';

// Invitation links and guest cookies must not appear in failure artifacts.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const walkQuestions = [
  { id: 'walk_leave_home', phrase: '«Сейчас выйду»', maxMinutes: 60, step: 1 },
  { id: 'walk_arrive_at_park', phrase: '«Буду через пару минут»', maxMinutes: 90, step: 1 },
  { id: 'walk_duration', phrase: '«Давай ненадолго»', maxMinutes: 240, step: 5 },
  { id: 'walk_coffee_stop', phrase: '«На минутку»', maxMinutes: 60, step: 1 },
  { id: 'walk_return_home', phrase: '«Скоро вернёмся»', maxMinutes: 180, step: 1 },
];
const ownerAnswers = [
  [0, 0],
  [1, 3],
  [30, 60],
  [1, 3],
  [1, 3],
];
const partnerAnswers = [
  [0, 0],
  [3, 5],
  [90, 120],
  [2, 4],
  [5, 8],
];
const walkPrompt =
  'Как заранее назвать длительность всей прогулки, включая остановки и возвращение домой?';
const screenshotDirectory = process.env.SOON_THEME_QA_DIR;

async function navigate(page: Page, url: string): Promise<void> {
  try {
    await page.goto(url);
  } catch {
    throw new Error('Не удалось открыть страницу сценария темы.');
  }
}

async function ensureGuest(page: Page, origin: string): Promise<void> {
  const response = await page.request.post(`${origin}/api/guest`, {
    headers: { Origin: origin },
    data: {},
  });
  expect(response.status()).toBe(204);
  const guest = (await page.context().cookies()).find((cookie) => /soon_guest/.test(cookie.name));
  expect(guest?.httpOnly === true).toBe(true);
}

async function createSession(
  page: Page,
  origin: string,
  data: CreateSessionRequest,
): Promise<CreatedSession> {
  await ensureGuest(page, origin);
  const response = await page.request.post(`${origin}/api/sessions`, {
    headers: { Origin: origin },
    data,
  });
  expect(response.status()).toBe(201);
  return response.json();
}

async function state(page: Page, origin: string, sessionId: string): Promise<SessionState> {
  const response = await page.request.get(`${origin}/api/sessions/${sessionId}`);
  expect(response.status()).toBe(200);
  return response.json();
}

async function expectEmptyAnswer(page: Page): Promise<void> {
  await expect(page.getByLabel('От', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('До', { exact: true })).toHaveValue('');
  await expect(page.locator('.answer-preview .preview-value')).toHaveCount(0);
  await expect(
    page.locator('.answer-preview .ribbon-fill, .answer-preview .ribbon-point'),
  ).toHaveCount(0);
  await expect(page.locator('.range-presets button[aria-pressed="true"]')).toHaveCount(0);
}

async function fillAnswer(page: Page, answer: number[]): Promise<void> {
  await page.getByLabel('От', { exact: true }).fill(String(answer[0]));
  await page.getByLabel('До', { exact: true }).fill(String(answer[1]));
  await expect(page.locator('.answer-preview .preview-value')).toHaveText(
    answer[0] === answer[1] ? `${answer[0]} мин` : `${answer[0]}–${answer[1]} мин`,
  );
}

async function expectQuestion(
  page: Page,
  index: number,
  snapshot: readonly Question[],
): Promise<void> {
  const expected = walkQuestions[index];
  await expect(page.getByText(`${index + 1} из 5`, { exact: true })).toBeVisible();
  await expect(page.locator('.question-sheet h1')).toHaveText(expected.phrase);
  await expect(page.locator('#question-context')).toHaveText(snapshot[index].context);
  await expect(page.locator('#question-text')).toHaveText(snapshot[index].text);
  for (const label of ['От', 'До', 'От, ползунок', 'До, ползунок']) {
    const input = page.getByLabel(label, { exact: true });
    await expect(input).toHaveAttribute('min', '0');
    await expect(input).toHaveAttribute('max', String(expected.maxMinutes));
    await expect(input).toHaveAttribute('step', String(expected.step));
  }
}

async function completeWalk(
  page: Page,
  answers: number[][],
  snapshot: readonly Question[],
  restoredFirstAnswer = false,
  checkResponsive = false,
): Promise<void> {
  for (let index = 0; index < walkQuestions.length; index++) {
    await expectQuestion(page, index, snapshot);
    if (index !== 0 || !restoredFirstAnswer) await expectEmptyAnswer(page);
    // The actual controls accept zero and the exact maximum of every pinned question.
    await fillAnswer(page, [0, 0]);
    await expect(page.locator('.answer-preview .ribbon-point')).toBeVisible();
    await fillAnswer(page, [walkQuestions[index].maxMinutes, walkQuestions[index].maxMinutes]);
    await expect(page.locator('.answer-preview .ribbon-point')).toBeVisible();
    if (index === 2) {
      // Only the total walk has five-minute steps; a draft with 1 minute cannot advance.
      await page.getByLabel('От', { exact: true }).fill('1');
      await page.getByLabel('До', { exact: true }).fill('5');
      await expect(page.locator('.answer-preview .preview-value')).toHaveCount(0);
      await page.getByRole('button', { name: 'Далее', exact: true }).click();
      await expect(page.locator('#range-error')).not.toBeEmpty();
      await expect(page.locator('.question-sheet h1')).toHaveText(walkQuestions[index].phrase);
    }
    await fillAnswer(page, answers[index]);
    await expect(page.locator('.answer-preview .preview-phrase')).toHaveText(
      `Для меня ${walkQuestions[index].phrase} —`,
    );
    if (checkResponsive) {
      for (const width of [320, 360, 800, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await expectQuestion(page, index, snapshot);
        await expect(page.locator('.answer-preview .preview-value')).toBeVisible();
        await expect
          .poll(() =>
            page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          )
          .toBe(true);
        if (screenshotDirectory)
          await page.locator('.question-sheet').screenshot({
            path: join(screenshotDirectory, `question-${index + 1}-${width}.png`),
            animations: 'disabled',
          });
      }
      await page.setViewportSize({ width: 360, height: 780 });
    }
    await page
      .getByRole('button', { name: index === 4 ? 'Проверить ответы' : 'Далее', exact: true })
      .click();
  }
  await expect(page.getByRole('heading', { name: 'Всё так?', exact: true })).toBeVisible();
  for (const question of walkQuestions)
    await expect(
      page.locator('.review-panel').getByText(question.phrase, { exact: true }),
    ).toBeVisible();
  await page.getByRole('button', { name: 'Отправить ответы', exact: true }).click();
}

test('walking rooms keep their questions through drafts, both submissions and a new round', async ({
  browser,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
  const ownerContext = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const partnerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const owner = await ownerContext.newPage();
    const partner = await partnerContext.newPage();
    const pageErrors: Error[] = [];
    owner.on('pageerror', (error) => pageErrors.push(error));
    partner.on('pageerror', (error) => pageErrors.push(error));
    const created = await createSession(owner, origin, { themeId: 'walk' });
    expect(created.questionSetVersion).toBe('walk-ru-v1');
    expect(new URL(created.inviteUrl).pathname.startsWith('/join/')).toBe(true);
    const roomUrl = `${origin}/s/${created.sessionId}`;
    const initial = await state(owner, origin, created.sessionId);
    expect(initial.questionSetVersion).toBe('walk-ru-v1');
    expect(
      initial.questions.map(({ id, minMinutes, maxMinutes, step }) => ({
        id,
        minMinutes,
        maxMinutes,
        step,
      })),
    ).toEqual(
      walkQuestions.map(({ id, maxMinutes, step }) => ({ id, minMinutes: 0, maxMinutes, step })),
    );
    expect(initial.self).toEqual({ slot: 1, status: 'answering', answers: null });
    expect(initial.partnerStatus).toBe('not_joined');
    await navigate(owner, roomUrl);
    await expectQuestion(owner, 0, initial.questions);
    await expectEmptyAnswer(owner);

    // A zero-valued draft survives reload under the walking version, without filling question 2.
    await fillAnswer(owner, ownerAnswers[0]);
    await owner.getByRole('button', { name: 'Далее', exact: true }).click();
    await expectQuestion(owner, 1, initial.questions);
    await expectEmptyAnswer(owner);
    await owner.reload();
    await expectQuestion(owner, 1, initial.questions);
    await expectEmptyAnswer(owner);
    await owner.getByRole('button', { name: '← Назад', exact: true }).click();
    await expectQuestion(owner, 0, initial.questions);
    await expect(owner.getByLabel('От', { exact: true })).toHaveValue('0');
    await expect(owner.getByLabel('До', { exact: true })).toHaveValue('0');
    await expect(owner.locator('.answer-preview .preview-value')).toHaveText('0 мин');
    const draftKey = `soon:draft:${created.sessionId}:walk-ru-v1`;
    expect(await owner.evaluate((key) => localStorage.getItem(key) !== null, draftKey)).toBe(true);

    // Finishing before the invite is opened keeps the other person's answers unavailable.
    await completeWalk(owner, ownerAnswers, initial.questions, true, true);
    await expect(
      owner.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
    ).toBeVisible();
    const waiting = await state(owner, origin, created.sessionId);
    expect(waiting.status).toBe('waiting_for_partner');
    expect(waiting.partnerStatus).toBe('not_joined');
    expect(waiting.self.answers).toEqual(
      walkQuestions.map(({ id }, index) => ({
        questionId: id,
        minMinutes: ownerAnswers[index][0],
        maxMinutes: ownerAnswers[index][1],
      })),
    );
    const early = await owner.request.get(`${origin}/api/sessions/${created.sessionId}/results`);
    expect(early.status()).toBe(409);
    const earlyBody = await early.json();
    expect(earlyBody.code).toBe('RESULTS_NOT_READY');
    expect('comparisons' in earlyBody).toBe(false);

    await ensureGuest(partner, origin);
    const ownerGuest = (await ownerContext.cookies()).find((cookie) =>
      /soon_guest/.test(cookie.name),
    );
    const partnerGuest = (await partnerContext.cookies()).find((cookie) =>
      /soon_guest/.test(cookie.name),
    );
    expect(
      ownerGuest !== undefined &&
        partnerGuest !== undefined &&
        ownerGuest.value !== partnerGuest.value,
    ).toBe(true);
    await navigate(partner, created.inviteUrl);
    await expect(
      partner.getByRole('button', { name: 'Присоединиться', exact: true }),
    ).toBeVisible();
    expect((await state(owner, origin, created.sessionId)).partnerStatus).toBe('not_joined');
    await partner.getByRole('button', { name: 'Присоединиться', exact: true }).click();
    await expect.poll(() => partner.url() === roomUrl).toBe(true);
    const joined = await state(partner, origin, created.sessionId);
    expect(joined.questions).toEqual(initial.questions);
    expect(joined.questionSetVersion).toBe('walk-ru-v1');
    expect(joined.self).toEqual({ slot: 2, status: 'answering', answers: null });
    await expectQuestion(partner, 0, initial.questions);
    await expectEmptyAnswer(partner);
    const partnerEarly = await partner.request.get(
      `${origin}/api/sessions/${created.sessionId}/results`,
    );
    expect(partnerEarly.status()).toBe(409);
    expect((await partnerEarly.json()).code).toBe('RESULTS_NOT_READY');
    await completeWalk(partner, partnerAnswers, initial.questions);

    for (const page of [owner, partner]) {
      await expect(
        page.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('.comparison-card')).toHaveCount(5);
      const response = await page.request.get(
        `${origin}/api/sessions/${created.sessionId}/results`,
      );
      expect(response.status()).toBe(200);
      const result: SessionResults = await response.json();
      expect(result.questionSetVersion).toBe('walk-ru-v1');
      expect(result.questions).toEqual(initial.questions);
      expect(result.comparisons.map(({ questionId }) => questionId)).toEqual(
        walkQuestions.map(({ id }) => id),
      );
      expect(result.comparisons.map(({ relation }) => relation)).toEqual([
        'identical',
        'overlap',
        'disjoint',
        'overlap',
        'disjoint',
      ]);
      expect(result.comparisons[1].intersection).toEqual({ minMinutes: 3, maxMinutes: 3 });
      for (let index = 0; index < walkQuestions.length; index++) {
        await expect(page.locator('.comparison-card').nth(index).locator('h2')).toHaveText(
          walkQuestions[index].phrase,
        );
        const yours = page === owner ? ownerAnswers[index] : partnerAnswers[index];
        const theirs = page === owner ? partnerAnswers[index] : ownerAnswers[index];
        expect(result.comparisons[index].yourRange).toEqual({
          minMinutes: yours[0],
          maxMinutes: yours[1],
        });
        expect(result.comparisons[index].partnerRange).toEqual({
          minMinutes: theirs[0],
          maxMinutes: theirs[1],
        });
      }
      await expect(page.locator('.result-opening .opening-phrase')).toHaveText('«Давай ненадолго»');
      await expect(page.locator('.result-opening .conversation-prompt')).toHaveText(walkPrompt);
      if (page === owner) {
        for (const width of [320, 360, 800, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          await expect(page.locator('.result-opening .conversation-prompt')).toBeVisible();
          await expect
            .poll(() =>
              page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            )
            .toBe(true);
          if (screenshotDirectory)
            await page.locator('.results-page').screenshot({
              path: join(screenshotDirectory, `results-${width}.png`),
              animations: 'disabled',
            });
        }
        await page.setViewportSize({ width: 360, height: 780 });
      }
    }

    // Repeating uses the pinned theme and creates a separate empty room.
    const repeatedResponse = owner.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/sessions' &&
        response.request().method() === 'POST',
    );
    await owner
      .getByRole('button', { name: 'Попробовать с другим человеком', exact: true })
      .click();
    const repeatResponse = await repeatedResponse;
    expect(repeatResponse.status()).toBe(201);
    expect(repeatResponse.request().postDataJSON()).toEqual({ themeId: 'walk' });
    const repeated: CreatedSession = await repeatResponse.json();
    expect(repeated.questionSetVersion).toBe('walk-ru-v1');
    expect(repeated.sessionId !== created.sessionId).toBe(true);
    await expect
      .poll(() => new URL(owner.url()).pathname === `/s/${repeated.sessionId}`)
      .toBe(true);
    await expectQuestion(owner, 0, initial.questions);
    await expectEmptyAnswer(owner);
    await expect(owner.locator('.result-opening, .comparison-card')).toHaveCount(0);
    const repeatState = await state(owner, origin, repeated.sessionId);
    expect(repeatState.questionSetVersion).toBe('walk-ru-v1');
    expect(repeatState.questions).toEqual(initial.questions);
    expect(repeatState.status).toBe('waiting_for_partner');
    expect(repeatState.self).toEqual({ slot: 1, status: 'answering', answers: null });
    expect(repeatState.partnerStatus).toBe('not_joined');
    await owner.goBack();
    await expect.poll(() => owner.url() === roomUrl).toBe(true);
    await expect(
      owner.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
    ).toBeVisible();
    await expect(owner.locator('.comparison-card')).toHaveCount(5);
    await expect(owner.locator('.result-opening .conversation-prompt')).toHaveText(walkPrompt);

    // The existing empty POST contract still creates the original five-question room.
    const base = await ownerContext.newPage();
    const basic = await createSession(base, origin, {});
    expect(basic.questionSetVersion).toBe('time-ru-v1');
    const basicState = await state(base, origin, basic.sessionId);
    expect(basicState.questionSetVersion).toBe('time-ru-v1');
    expect(basicState.questions.map(({ id }) => id)).toEqual([
      'call_soon',
      'late_a_little',
      'short_visit',
      'get_ready_quickly',
      'free_in_a_bit',
    ]);
    expect(basicState.questions.map(({ maxMinutes }) => maxMinutes)).toEqual([
      180, 60, 240, 60, 60,
    ]);
    await navigate(base, `${origin}/s/${basic.sessionId}`);
    await expect(base.locator('.question-sheet h1')).toHaveText('«Скоро перезвоню»');
    await expectEmptyAnswer(base);
    await expect(base.getByLabel('До', { exact: true })).toHaveAttribute('max', '180');
    await expect(owner.locator('.comparison-card')).toHaveCount(5);
    expect((await state(owner, origin, created.sessionId)).questionSetVersion).toBe('walk-ru-v1');
    expect(pageErrors.length === 0).toBe(true);
  } finally {
    await ownerContext.close();
    await partnerContext.close();
  }
});
