import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { WALK_THEME } from '@soon/shared';
import type {
  AccountState,
  PersonalAnswers,
  PersonalHistoryEntry,
  PersonalHistoryPage,
  Question,
} from '@soon/shared';
import { deferred } from '../support/deferred';
import { personalAnswers } from '../support/personal-answers-fixture';

// These controlled HTTP scenarios never request email codes or create guest rooms.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
const screenshotDirectory = process.env.SOON_HISTORY_QA_DIR;

function snapshots(): PersonalAnswers[] {
  return Array.from({ length: 11 }, (_, index) =>
    personalAnswers(WALK_THEME, {
      savedAt: '2026-10-05T12:30:00.000Z',
      completedAt: new Date(Date.UTC(2026, 9, 5, 12, 0, 10 - index)).toISOString(),
      roomExpiresAt: '2026-10-04T12:00:00.000Z',
      answers: WALK_THEME.questions.map((question) => ({
        questionId:
          index === 2 && question.id === 'walk_coffee_stop' ? 'missing_saved_answer' : question.id,
        minMinutes: index === 0 && question.id === 'walk_coffee_stop' ? 5 : 0,
        maxMinutes: index === 0 && question.id === 'walk_coffee_stop' ? 15 : 0,
      })),
    }),
  );
}

function historyEntries(entries: PersonalAnswers[], questionId: string): PersonalHistoryEntry[] {
  return entries.map((entry) => {
    const answer = entry.answers.find((value) => value.questionId === questionId);
    return {
      entryId: entry.id,
      completedAt: entry.completedAt,
      answer: answer ? { minMinutes: answer.minMinutes, maxMinutes: answer.maxMinutes } : null,
    };
  });
}

async function paint(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

async function broadcast(page: Page): Promise<void> {
  await page.evaluate(() => {
    const channel = new BroadcastChannel('soon-account-changed');
    channel.postMessage({ changed: true });
    channel.close();
  });
}

async function inspectHistoryWidths(
  page: Page,
  question: Question,
  prefix = 'history-own',
): Promise<void> {
  if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
  for (const width of [320, 360, 800, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    for (const target of await page
      .locator('.history-page a:visible, .history-page button:visible')
      .all()) {
      const box = await target.boundingBox();
      expect(box !== null && box.width >= 44 && box.height >= 44).toBe(true);
    }
    for (const track of await page.locator('.history-scale').all()) {
      await expect(track).toHaveAttribute('data-scale-min', String(question.minMinutes));
      await expect(track).toHaveAttribute('data-scale-max', String(question.maxMinutes));
      await expect(track).toHaveAttribute('data-scale-step', String(question.step));
    }
    if (screenshotDirectory) {
      const active = await page.evaluateHandle(() => document.activeElement);
      try {
        await page.evaluate(async () => {
          scrollTo(0, 0);
          await Promise.all([...document.images].map((image) => image.decode()));
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
        });
        const clip = await page.locator('.history-page').boundingBox();
        expect(clip).not.toBeNull();
        if (clip)
          await page.screenshot({
            path: join(screenshotDirectory, `${prefix}-${width}.png`),
            fullPage: true,
            clip,
            animations: 'disabled',
          });
        expect(await active.evaluate((element) => element === document.activeElement)).toBe(true);
        expect(await page.evaluate(() => scrollY)).toBe(0);
      } finally {
        await active.dispose();
      }
    }
  }
  await page.setViewportSize({ width: 360, height: 900 });
}

for (const action of ['focus search', 'leave page'] as const) {
  test(`returning after cache expiry respects a user who chooses to ${action} during page replay`, async ({
    page,
  }) => {
    const saved = snapshots();
    const anchor = saved[10];
    const question = anchor.questions[3];
    const replayStarted = deferred();
    const replayResponse = deferred();
    const reads: (string | null)[] = [];
    let holdReplay = false;
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    await page.route('**/api/account', (route) =>
      route.fulfill({
        status: 200,
        json: { account: { id: 'position-owner', email: 'position@integration.invalid' } },
      }),
    );
    await page.route('**/api/account/dictionary*', async (route) => {
      const before = new URL(route.request().url()).searchParams.get('before');
      reads.push(before);
      if (holdReplay && before !== null) {
        replayStarted.resolve();
        await replayResponse.promise;
      }
      const start = before === null ? 0 : saved.findIndex((entry) => entry.id === before) + 1;
      const entries = saved.slice(start, start + 10);
      await route.fulfill({
        status: 200,
        json: { entries, nextCursor: start === 0 ? saved[9].id : null },
      });
    });
    await page.route('**/api/account/answers/*/history/*', (route) =>
      route.fulfill({
        status: 200,
        json: {
          questionSetVersion: anchor.questionSetVersion,
          question,
          entries: historyEntries(saved, question.id).slice(0, 10),
          nextCursor: null,
        } satisfies PersonalHistoryPage,
      }),
    );
    try {
      await test.step('Open history after loading and focusing the second dictionary page', async () => {
        await page.clock.install({ time: new Date('2026-10-30T12:00:00.000Z') });
        await page.goto('/account/dictionary');
        await expect(page.locator('.dictionary-round')).toHaveCount(10);
        await page.getByRole('button', { name: 'Показать ещё раунды', exact: true }).click();
        await expect(page.locator('.dictionary-round')).toHaveCount(11);
        const source = page.locator(
          `[data-history-entry="${anchor.id}"][data-history-question="${question.id}"]`,
        );
        await source.scrollIntoViewIfNeeded();
        await source.focus();
        expect(await page.evaluate(() => scrollY)).toBeGreaterThan(500);
        await source.press('Enter');
        await expect(page.locator('.history-record')).toHaveCount(10);
      });

      const { search, home, position } =
        await test.step('Change focus or leave while expired pages are replayed', async () => {
          await page.clock.fastForward(300_001);
          holdReplay = true;
          await page.getByRole('link', { name: '← К словарику', exact: true }).click();
          await replayStarted.promise;
          const search = page.getByRole('searchbox', { name: 'Поиск по фразе', exact: true });
          const home = page.getByRole('link', { name: 'Твоё скоро — на главную', exact: true });
          if (action === 'focus search') await search.focus();
          else {
            await home.click();
            await expect(page).toHaveURL('/');
            await home.focus();
          }
          const position = await page.evaluate(() => scrollY);
          await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
          return { search, home, position };
        });

      await test.step('Finish replay without overriding the user action', async () => {
        const reply = page.waitForResponse((response) => {
          const url = new URL(response.url());
          return url.pathname === '/api/account/dictionary' && url.searchParams.has('before');
        });
        replayResponse.resolve();
        await (await reply).finished();
        await page.clock.runFor(250);
        if (action === 'focus search') {
          await expect(page.locator('.dictionary-round')).toHaveCount(11);
          await expect(search).toBeFocused();
        } else {
          await expect(page.locator('.dictionary-page')).toHaveCount(0);
          await expect(home).toBeFocused();
        }
        expect(Math.abs((await page.evaluate(() => scrollY)) - position)).toBeLessThan(3);
        expect(reads).toEqual([null, saved[9].id, null, saved[9].id]);
        expect(pageErrors).toEqual([]);
      });
    } finally {
      replayResponse.resolve();
      await page.clock.resume().catch(() => {});
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });
}

test('history keeps distinct own rounds, source focus and filtered dictionary pages while expired memory is fetched again', async ({
  page,
  baseURL,
}) => {
  const saved = snapshots();
  const question = saved[0].questions[3];
  const anchor = saved[10];
  const routePath = `/account/dictionary/history/${anchor.id}/${question.id}`;
  const account = { id: randomUUID(), email: 'history-fixture@integration.invalid' };
  let collection = [...saved];
  let records = historyEntries(collection, question.id);
  let failAppend = false;
  let holdAccount = false;
  const accessGate = deferred();
  const accessRead = deferred();
  let pageErrors = 0;
  const dictionaryReads: { q: string | null; themeId: string | null; before: string | null }[] = [];
  const historyReads: (string | null)[] = [];
  page.on('pageerror', () => {
    pageErrors += 1;
  });
  await page.route('**/api/account', async (route) => {
    if (holdAccount) {
      holdAccount = false;
      accessRead.resolve();
      await accessGate.promise;
    }
    await route.fulfill({ status: 200, json: { account } });
  });
  await page.route('**/api/account/answers', (route) =>
    route.fulfill({ status: 200, json: { entries: collection, nextCursor: null } }),
  );
  await page.route('**/api/account/dictionary*', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const before = query.get('before');
    dictionaryReads.push({ q: query.get('q'), themeId: query.get('themeId'), before });
    const start = before === null ? 0 : collection.findIndex((entry) => entry.id === before) + 1;
    const entries = collection.slice(start, start + 10);
    await route.fulfill({
      status: 200,
      json: { entries, nextCursor: collection.length > start + 10 ? entries.at(-1)!.id : null },
    });
  });
  await page.route('**/api/account/answers/*/history/*', async (route) => {
    const before = new URL(route.request().url()).searchParams.get('before');
    historyReads.push(before);
    if (before !== null && failAppend) {
      failAppend = false;
      await route.abort('internetdisconnected');
      return;
    }
    const start = before === null ? 0 : records.findIndex((entry) => entry.entryId === before) + 1;
    const entries =
      before === null
        ? records.slice(start, start + 10)
        : [records[start - 1], ...records.slice(start, start + 10)];
    const result: PersonalHistoryPage = {
      questionSetVersion: WALK_THEME.questionSetVersion,
      question,
      entries,
      nextCursor: records.length > start + 10 ? entries.at(-1)!.entryId : null,
    };
    await route.fulfill({ status: 200, json: result });
  });
  await page.route('**/api/account/answers/*', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1);
    if (route.request().method() === 'DELETE') {
      collection = collection.filter((entry) => entry.id !== id);
      records = historyEntries(collection, question.id);
      await route.fulfill({ status: 204 });
      return;
    }
    const entry = collection.find((value) => value.id === id);
    if (entry) await route.fulfill({ status: 200, json: entry });
    else
      await route.fulfill({
        status: 404,
        json: { code: 'PERSONAL_ANSWERS_NOT_FOUND', message: 'Личная запись недоступна.' },
      });
  });
  try {
    const { search, action, position } =
      await test.step('Open history from the second filtered dictionary page', async () => {
        await page.clock.install({ time: new Date('2026-10-05T13:00:00.000Z') });
        await page.goto(`${baseURL}/account/dictionary`);
        await expect(page.locator('.dictionary-round')).toHaveCount(10);
        const search = page.getByRole('searchbox', { name: 'Поиск по фразе', exact: true });
        await search.fill('«НА  МИНУТКУ»');
        await page.getByRole('radio', { name: WALK_THEME.title, exact: true }).check();
        await expect(page.locator('.dictionary-card')).toHaveCount(10);
        await page.getByRole('button', { name: 'Показать ещё раунды', exact: true }).click();
        await expect(page.locator('.dictionary-round')).toHaveCount(11);
        const action = page.locator(
          `[data-history-entry="${anchor.id}"][data-history-question="${question.id}"]`,
        );
        await action.scrollIntoViewIfNeeded();
        await action.focus();
        const position = await page.evaluate(() => scrollY);
        await action.press('Enter');
        await expect.poll(() => new URL(page.url()).pathname).toBe(routePath);
        await expect(page.locator('.history-page h1')).toBeFocused();
        return { search, action, position };
      });

    await test.step('Show saved context, exact zero and missing answers honestly', async () => {
      await expect(page.locator('.history-context')).toContainText(question.context);
      await expect(page.locator('.history-context')).toContainText(question.text);
      await expect(page.locator('.history-record')).toHaveCount(10);
      await expect(page.locator('.history-record').nth(1).locator('.history-range')).toHaveText(
        '0 мин',
      );
      await expect(page.locator('.history-record').nth(1).locator('.range-point')).toHaveCount(1);
      await expect(page.locator('.history-record').nth(2).locator('.history-range')).toHaveText(
        'Ответ недоступен',
      );
      await expect(page.locator('.history-record').nth(2).locator('.history-scale')).toHaveCount(0);
      for (let index = 0; index < 10; index++) {
        await expect(page.locator('.history-record').nth(index)).toHaveAttribute(
          'data-entry-id',
          saved[index].id,
        );
        await expect(page.locator('.history-date').nth(index)).toHaveAttribute(
          'datetime',
          saved[index].completedAt,
        );
        await expect(page.locator('.history-record').nth(index)).toContainText('Раунд завершён');
      }
    });

    await test.step('Retry the same history cursor without duplicate records', async () => {
      failAppend = true;
      await page.getByRole('button', { name: 'Показать ещё ответы', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText('Проверь подключение');
      await expect(page.locator('.history-record')).toHaveCount(10);
      const retry = page.getByRole('button', { name: 'Повторить загрузку', exact: true });
      await retry.focus();
      await retry.press('Enter');
      await expect(page.locator('.history-record')).toHaveCount(11);
      expect(
        await page
          .locator('.history-record')
          .evaluateAll(
            (rows) => new Set(rows.map((row) => row.getAttribute('data-entry-id'))).size,
          ),
      ).toBe(11);
      await expect(
        page.locator('.history-record').nth(10).getByRole('heading', { level: 2 }),
      ).toBeFocused();
      expect(historyReads).toEqual([null, saved[9].id, saved[9].id]);
      await expect(page.locator('.history-count')).toHaveAttribute('role', 'status');
      await expect(page.locator('.history-count')).toContainText('11');
      await expect(
        page.getByRole('button', { name: 'Показать ещё ответы', exact: true }),
      ).toHaveCount(0);
    });

    const source =
      await test.step('Open a personal answer and return focus to its history record', async () => {
        const source = page
          .locator(`.history-record[data-entry-id="${saved[0].id}"]`)
          .getByRole('link', { name: 'Открыть личную запись', exact: true });
        await source.click();
        await expect(page.locator('.detail-answer-list .personal-answer-row')).toHaveCount(5);
        await expect(page.locator('.detail-answer-list')).toContainText(question.context);
        await expect(page.locator('.comparison-card')).toHaveCount(0);
        await page.getByRole('link', { name: '← К истории ситуации', exact: true }).click();
        await expect(page.locator('.history-record')).toHaveCount(11);
        await expect(source).toBeFocused();
        return source;
      });

    await test.step('Replay expired dictionary pages and restore filters, focus and scroll', async () => {
      // Cache expiry keeps navigation metadata but forces fresh pages from the first cursor.
      await page.clock.fastForward(300_001);
      const dictionaryBoundary = dictionaryReads.length;
      await page.getByRole('link', { name: '← К словарику', exact: true }).click();
      await expect(page.locator('.dictionary-round')).toHaveCount(11);
      await expect(search).toHaveValue('«НА  МИНУТКУ»');
      await expect(page.getByRole('radio', { name: WALK_THEME.title, exact: true })).toBeChecked();
      await expect(action).toBeFocused();
      await expect
        .poll(async () => Math.abs((await page.evaluate(() => scrollY)) - position) < 3)
        .toBe(true);
      expect(dictionaryReads.slice(dictionaryBoundary)).toEqual([
        { q: 'на минутку', themeId: 'walk', before: null },
        { q: 'на минутку', themeId: 'walk', before: saved[9].id },
      ]);
      await action.click();
      await expect(page.locator('.history-record')).toHaveCount(11);
      await source.click();
    });

    await test.step('Refresh history and wait for a pending access check before showing it', async () => {
      const fresh = {
        ...saved[0],
        id: randomUUID(),
        sourceSessionId: randomUUID(),
        completedAt: '2026-10-05T12:00:11.000Z',
      };
      collection = [fresh, ...collection];
      records = historyEntries(collection, question.id);
      const checked = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === '/api/account',
      );
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await (await checked).finished();
      await paint(page);
      await expect(page.locator('.detail-answer-list .personal-answer-row')).toHaveCount(5);
      const historyBoundary = historyReads.length;
      await page.getByRole('link', { name: '← К истории ситуации', exact: true }).click();
      await expect(page.locator('.history-record')).toHaveCount(12);
      expect(historyReads.slice(historyBoundary)).toEqual([null, saved[8].id]);
      await expect(page.locator('.history-record').first()).toHaveAttribute(
        'data-entry-id',
        fresh.id,
      );
      await expect(source).toBeFocused();
      await source.click();
      await expect(page.locator('.detail-answer-list .personal-answer-row')).toHaveCount(5);
      holdAccount = true;
      await broadcast(page);
      await accessRead.promise;
      const pendingBoundary = historyReads.length;
      await page.goBack();
      await expect.poll(() => new URL(page.url()).pathname).toBe(routePath);
      await expect(page.locator('.history-record')).toHaveCount(0);
      await expect(page.locator('.history-context')).toHaveCount(0);
      accessGate.resolve();
      await expect(page.locator('.history-record')).toHaveCount(12);
      expect(historyReads.slice(pendingBoundary)).toEqual([null, saved[8].id]);
      await expect(source).toBeFocused();
    });

    await test.step('Keep history responsive and remove a deleted source record', async () => {
      await inspectHistoryWidths(page, question);
      await source.click();
      await expect(page.locator('.detail-answer-list .personal-answer-row')).toHaveCount(5);
      await page.getByRole('button', { name: 'Удалить эту личную запись', exact: true }).click();
      await page.getByRole('button', { name: 'Да, удалить запись', exact: true }).click();
      await expect.poll(() => new URL(page.url()).pathname).toBe(routePath);
      await expect(page.locator('.history-record')).toHaveCount(11);
      await expect(page.locator(`.history-record[data-entry-id="${saved[0].id}"]`)).toHaveCount(0);
      await expect(page.locator('.history-page h1')).toBeFocused();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await page.getByRole('link', { name: '← К словарику', exact: true }).click();
      await expect(page.locator('.dictionary-round')).toHaveCount(11);
      await expect(search).toHaveValue('«НА  МИНУТКУ»');
      await expect(action).toBeFocused();
    });

    await test.step('Clear private page memory when leaving the dictionary journey', async () => {
      // Leaving the dictionary/history/source chain purges filters and private page memory.
      await page.getByRole('link', { name: 'Твоё скоро — на главную', exact: true }).click();
      await page.locator('.header-account-link').click();
      await page.getByRole('link', { name: 'Открыть словарик времени', exact: true }).click();
      await expect(page.locator('.dictionary-round')).toHaveCount(10);
      await expect(search).toHaveValue('');
      await expect(page.getByRole('radio', { name: 'Все темы', exact: true })).toBeChecked();
      const stored = await page.evaluate(() =>
        [...Object.values(localStorage), ...Object.values(sessionStorage)].join(' '),
      );
      expect(stored.includes(anchor.id) || stored.includes(question.context)).toBe(false);
      expect(pageErrors).toBe(0);
    });
  } finally {
    accessGate.resolve();
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
  }
});

test('history rejects deleted cursors and late replies after a same-owner freshness check, logout and route destruction', async ({
  page,
  baseURL,
}) => {
  const saved = snapshots();
  const anchor = saved[10];
  const question: Question = {
    ...anchor.questions[3],
    id: 'retired_pause_ёжика',
    context: 'Старый контекст «Через мгновение».',
    text: 'Сколько ждать в этой сохранённой ситуации?',
    minMinutes: 10,
    maxMinutes: 40,
    step: 5,
  };
  const path = `/account/dictionary/history/${anchor.id}/${encodeURIComponent(question.id)}`;
  const apiPath = `/api/account/answers/${anchor.id}/history/${encodeURIComponent(question.id)}`;
  const account = { id: randomUUID(), email: 'history-races@integration.invalid' };
  let accountState: AccountState = { account };
  const records = historyEntries(saved, 'walk_coffee_stop').map((entry, index) => ({
    ...entry,
    answer:
      index === 2 ? null : { minMinutes: index === 0 ? 20 : 10, maxMinutes: index === 0 ? 35 : 10 },
  }));
  let heldStatus: 200 | 401 | undefined = 401;
  let deletedCursor = false;
  let unavailable = false;
  let currentGate = deferred();
  let started = deferred();
  const releases: (() => void)[] = [];
  let pageErrors = 0;
  page.on('pageerror', () => {
    pageErrors += 1;
  });
  await page.route('**/api/account', (route) => route.fulfill({ status: 200, json: accountState }));
  await page.route('**/api/account/dictionary*', (route) =>
    route.fulfill({ status: 200, json: { entries: [], nextCursor: null } }),
  );
  await page.route('**/api/account/answers/*/history/*', async (route) => {
    const before = new URL(route.request().url()).searchParams.get('before');
    const status = heldStatus;
    if (status !== undefined) {
      heldStatus = undefined;
      const gate = currentGate;
      releases.push(gate.resolve);
      started.resolve();
      await gate.promise;
    }
    if (status === 401) {
      await route.fulfill({
        status: 401,
        json: { code: 'ACCOUNT_SESSION_REQUIRED', message: 'Войди в аккаунт.' },
      });
      return;
    }
    if (unavailable || (before !== null && deletedCursor)) {
      await route.fulfill({
        status: 404,
        json: { code: 'PERSONAL_ANSWERS_NOT_FOUND', message: 'Личная запись недоступна.' },
      });
      return;
    }
    const start = before === null ? 0 : records.findIndex((entry) => entry.entryId === before) + 1;
    const entries = records.slice(start, start + 10);
    const result: PersonalHistoryPage = {
      questionSetVersion: 'archived-ru-v9',
      question,
      entries,
      nextCursor: records.length > start + 10 ? entries.at(-1)!.entryId : null,
    };
    await route.fulfill({ status: 200, json: result });
  });
  try {
    await test.step('Recheck the same owner and display the saved scale', async () => {
      await page.goto(`${baseURL}${path}`);
      await started.promise;
      await expect(page.locator('.history-record')).toHaveCount(0);
      const verified = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === '/api/account',
      );
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await (await verified).finished();
      await expect(page.locator('.history-record')).toHaveCount(10);
      await expect(page.locator('.history-page')).toContainText('Сохранённая тема');
      await expect(page.locator('.history-context')).toContainText(question.context);
      await expect(page.locator('.history-record').first().locator('.history-range')).toHaveText(
        '20–35 мин',
      );
      const track = page.locator('.history-record').first().locator('.history-scale');
      await expect(track).toHaveAttribute('data-scale-min', '10');
      await expect(track).toHaveAttribute('data-scale-max', '40');
      await expect(track).toHaveAttribute('data-scale-step', '5');
      const geometry = await track.locator('.scale-track').evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const range = element.querySelector('.range-fill')!.getBoundingClientRect();
        return {
          left: (range.left - bounds.left) / bounds.width,
          width: range.width / bounds.width,
        };
      });
      expect(Math.abs(geometry.left - 1 / 3) < 0.01).toBe(true);
      expect(Math.abs(geometry.width - 0.5) < 0.01).toBe(true);
      await expect(track.locator('.scale-labels span')).toHaveText(['10', '20', '25', '35', '40']);
      const tickPositions = await track.locator('.scale-labels').evaluate((labels) => {
        const bounds = labels.getBoundingClientRect();
        return [...labels.children].slice(1, -1).map((label) => {
          const rect = label.getBoundingClientRect();
          return ((rect.left + rect.right) / 2 - bounds.left) / bounds.width;
        });
      });
      for (const [index, expected] of [1 / 3, 0.5, 5 / 6].entries())
        expect(Math.abs(tickPositions[index] - expected) < 0.02).toBe(true);
    });

    const active =
      await test.step('Ignore an earlier denial without losing focus or current records', async () => {
        const active = page.getByRole('link', { name: '← К словарику', exact: true });
        await active.focus();
        const denied = page.waitForResponse(
          (reply) => new URL(reply.url()).pathname === apiPath && reply.status() === 401,
        );
        currentGate.resolve();
        await (await denied).finished();
        await paint(page);
        await expect(page.locator('.history-record')).toHaveCount(10);
        await expect(active).toBeFocused();
        await expect(page.locator('.header-account-link')).toContainText('Мои ответы');
        await inspectHistoryWidths(page, question, 'history-unknown');
        return active;
      });

    await test.step('Reset deleted cursors and hide unavailable history', async () => {
      deletedCursor = true;
      await page.getByRole('button', { name: 'Показать ещё ответы', exact: true }).click();
      await expect(
        page.getByRole('button', { name: 'Обновить историю', exact: true }),
      ).toBeVisible();
      await expect(page.locator('.history-record')).toHaveCount(0);
      await expect(page.locator('.history-context')).toHaveCount(0);
      deletedCursor = false;
      await page.getByRole('button', { name: 'Обновить историю', exact: true }).click();
      await expect(page.locator('.history-record')).toHaveCount(10);
      unavailable = true;
      const checked = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === '/api/account',
      );
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await (await checked).finished();
      await expect(page.locator('.history-record')).toHaveCount(0);
      await expect(page.locator('.history-context')).toHaveCount(0);
      await expect(page.locator('.history-page')).not.toContainText(question.context);
      unavailable = false;
    });

    await test.step('Reject a late successful reply after logout', async () => {
      heldStatus = 200;
      currentGate = deferred();
      started = deferred();
      await broadcast(page);
      await started.promise;
      accountState = { account: null };
      const loggedOut = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === '/api/account',
      );
      await broadcast(page);
      await (await loggedOut).finished();
      await expect(page.locator('.history-record')).toHaveCount(0);
      await expect(page.locator('.history-context')).toHaveCount(0);
      const late = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === apiPath && reply.status() === 200,
      );
      currentGate.resolve();
      await (await late).finished();
      await paint(page);
      await expect(page.locator('.history-record')).toHaveCount(0);
      await expect(page.locator('.history-page')).not.toContainText(question.context);
      await expect(
        page.getByRole('heading', { name: 'Войди, чтобы открыть историю', exact: true }),
      ).toBeVisible();
      const login = page.getByRole('main').getByRole('link', { name: 'Войти', exact: true });
      await expect(login).toBeVisible();
      const loginUrl = new URL((await login.getAttribute('href'))!, page.url());
      expect(loginUrl.searchParams.get('returnTo')).toBe(path);
    });

    await test.step('Keep another account outside the previous history', async () => {
      accountState = { account: { id: randomUUID(), email: 'other-fixture@integration.invalid' } };
      unavailable = true;
      await broadcast(page);
      await expect(
        page.getByRole('heading', { name: 'Эта история недоступна', exact: true }),
      ).toBeVisible();
      await expect(page.locator('.history-page')).not.toContainText(question.context);
      await active.click();
      await expect(page.locator('.dictionary-card')).toHaveCount(0);
      await expect(
        page.getByRole('searchbox', { name: 'Поиск по фразе', exact: true }),
      ).toHaveValue('');
    });

    await test.step('Discard a pending reply after leaving the history route', async () => {
      accountState = { account };
      unavailable = false;
      heldStatus = 200;
      currentGate = deferred();
      started = deferred();
      await page.goto(`${baseURL}${path}`);
      await started.promise;
      await page.getByRole('link', { name: 'Твоё скоро — на главную', exact: true }).click();
      currentGate.resolve();
      await paint(page);
      await expect(page.locator('.history-page')).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText(question.context);
      expect(pageErrors).toBe(0);
    });
  } finally {
    for (const release of releases) release();
    currentGate.resolve();
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
  }
});
