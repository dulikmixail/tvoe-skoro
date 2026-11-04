import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Response } from '@playwright/test';
import { EVERYDAY_THEME, WALK_THEME } from '@soon/shared';
import type {
  AccountState,
  PersonalAnswers,
  PersonalDictionaryPage,
  RoomTheme,
} from '@soon/shared';
import { deferred } from '../support/deferred';
import { personalAnswers } from '../support/personal-answers-fixture';

// Controlled HTTP scenarios contain no email codes, guest cookies or invitation links.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
const screenshotDirectory = process.env.SOON_DICTIONARY_QA_DIR;

function snapshot(theme: RoomTheme, index: number): PersonalAnswers {
  return personalAnswers(theme, {
    questions: theme.questions.map((question) => ({
      ...question,
      context: `${question.context} Сохранённый раунд ${index + 1}.`,
    })),
  });
}

test('dictionary search and theme filters keep query, focus and page boundaries across retries and late replies', async ({
  page,
  baseURL,
}) => {
  const walking = Array.from({ length: 11 }, (_, index) => snapshot(WALK_THEME, index));
  const historical = snapshot(EVERYDAY_THEME, 11);
  historical.questions[0].context = 'В сохранённой ситуации сказали «Через мгновение».';
  const literal = snapshot(EVERYDAY_THEME, 12);
  literal.questions[0].context = "В сохранённой ситуации сказали «Пауза 50%_Soon's».";
  const unknown = snapshot(EVERYDAY_THEME, 13);
  unknown.questionSetVersion = 'retired-ru-v7';
  unknown.questions[0].context = 'В старой ситуации не было цитаты.';
  unknown.questions[0].text = 'Старая фраза с особым смыслом';
  const entries = [historical, literal, ...walking, unknown];
  const account = { id: randomUUID(), email: 'dictionary-fixture@integration.invalid' };
  let accountState: AccountState = { account };
  const requests: { q: string | null; themeId: string | null; before: string | null }[] = [];
  let offlineMore = false;
  let slowMore: 'stale' | 'retry' | undefined;
  let slowAccount = false;
  const { promise: staleGate, resolve: releaseStale } = deferred();
  const { promise: staleRead, resolve: staleStarted } = deferred();
  const { promise: retryGate, resolve: releaseRetry } = deferred();
  const { promise: retryRead, resolve: retryStarted } = deferred();
  const { promise: accountGate, resolve: releaseAccount } = deferred();
  const { promise: accountRead, resolve: accountStarted } = deferred();
  let pageErrors = 0;
  page.on('pageerror', () => {
    pageErrors += 1;
  });

  await page.route('**/api/account', async (route) => {
    if (slowAccount) {
      slowAccount = false;
      accountStarted();
      await accountGate;
    }
    await route.fulfill({ status: 200, json: accountState });
  });
  await page.route('**/api/account/dictionary*', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const q = query.get('q');
    const themeId = query.get('themeId');
    const before = query.get('before');
    requests.push({ q, themeId, before });
    if (!accountState.account) {
      await route.fulfill({
        status: 401,
        json: { code: 'ACCOUNT_SESSION_REQUIRED', message: 'Войди в аккаунт.' },
      });
      return;
    }
    // Return whole snapshots. The UI must show only matching saved cards within each round.
    let matching =
      q === null
        ? entries
        : q === 'на минутку'
          ? walking
          : q === 'через мгновение'
            ? [historical]
            : q === "%_soon's"
              ? [literal]
              : q === 'старая фраза'
                ? [unknown]
                : [];
    if (themeId !== null)
      matching = matching.filter(
        (entry) =>
          entry.questionSetVersion ===
          (themeId === 'walk' ? WALK_THEME.questionSetVersion : EVERYDAY_THEME.questionSetVersion),
      );
    const start = before === null ? 0 : matching.findIndex((entry) => entry.id === before) + 1;
    const selected = matching.slice(start, start + 10);
    const result: PersonalDictionaryPage = {
      entries: selected,
      nextCursor: matching.length > start + 10 ? selected.at(-1)!.id : null,
    };
    if (before !== null && offlineMore) {
      offlineMore = false;
      await route.abort('internetdisconnected');
      return;
    }
    if (before !== null && slowMore === 'stale') {
      slowMore = undefined;
      staleStarted();
      await staleGate;
    } else if (before !== null && slowMore === 'retry') {
      slowMore = undefined;
      retryStarted();
      await retryGate;
    }
    await route.fulfill({ status: 200, json: result });
  });
  const waitForDictionary = (
    q: string | null = null,
    themeId: string | null = null,
    before: string | null = null,
  ): Promise<Response> =>
    page.waitForResponse((reply) => {
      const url = new URL(reply.url());
      return (
        url.pathname === '/api/account/dictionary' &&
        url.searchParams.get('q') === q &&
        url.searchParams.get('themeId') === themeId &&
        url.searchParams.get('before') === before
      );
    });
  const receive = async (reply: Promise<Response>): Promise<void> => {
    await (await reply).finished();
    await page.clock.runFor(32);
  };
  const broadcast = async (): Promise<void> => {
    await page.evaluate(() => {
      const channel = new BroadcastChannel('soon-account-changed');
      channel.postMessage({ changed: true });
      channel.close();
    });
    await page.clock.runFor(32);
  };

  try {
    const { search, all, everyday, walk, reset } =
      await test.step('Open the dictionary with default filters', async () => {
        await page.clock.install({ time: new Date('2026-10-05T12:00:00.000Z') });
        await page.goto(`${baseURL}/account/dictionary`);
        await expect(page.locator('.dictionary-round')).toHaveCount(10);
        await expect(page.locator('.dictionary-card')).toHaveCount(50);
        await expect(
          page.getByRole('heading', { name: 'Мой словарик времени', exact: true }),
        ).toBeFocused();
        const search = page.getByRole('searchbox', { name: 'Поиск по фразе', exact: true });
        const all = page.getByRole('radio', { name: 'Все темы', exact: true });
        const everyday = page.getByRole('radio', { name: EVERYDAY_THEME.title, exact: true });
        const walk = page.getByRole('radio', { name: WALK_THEME.title, exact: true });
        const reset = page.getByRole('button', { name: 'Сбросить фильтры', exact: true });
        await expect(search).toHaveAttribute('maxlength', '80');
        await expect(all).toBeChecked();
        await expect(reset).toBeDisabled();
        await page.clock.pauseAt(new Date('2026-10-05T13:00:00.000Z'));
        return { search, all, everyday, walk, reset };
      });

    await test.step('Debounce normalized search without losing focus', async () => {
      const initialRequests = requests.length;
      await search.fill('НА МИНУТКУ');
      await page.clock.runFor(299);
      await expect(page.locator('.dictionary-card')).toHaveCount(0);
      expect(requests.length).toBe(initialRequests);
      const debounced = waitForDictionary('на минутку');
      await page.clock.runFor(1);
      await receive(debounced);
      await expect(page.locator('.dictionary-round')).toHaveCount(10);
      await expect(page.locator('.dictionary-card')).toHaveCount(10);
      await expect(search).toBeFocused();
      await expect(page.locator('.dictionary-phrase').first()).toHaveText('«На минутку»');
      await expect(page.locator('.dictionary-range').first()).toHaveText('0 мин');
      await expect(page.locator('.dictionary-count')).toContainText(
        'Загружено подходящих раундов: 10',
      );
      await expect(page.locator('.dictionary-count')).toContainText('карточек: 10');
    });

    await test.step('Change themes with the keyboard', async () => {
      await all.focus();
      const everydayReply = waitForDictionary('на минутку', 'everyday');
      await page.keyboard.press('ArrowRight');
      await receive(everydayReply);
      await expect(everyday).toBeChecked();
      await expect(everyday).toBeFocused();
      await expect(
        page.getByRole('heading', { name: 'Ничего не найдено', exact: true }),
      ).toBeVisible();
      const walkReply = waitForDictionary('на минутку', 'walk');
      await page.keyboard.press('ArrowRight');
      await receive(walkReply);
      await expect(walk).toBeChecked();
      await expect(walk).toBeFocused();
      await expect(page.locator('.dictionary-card')).toHaveCount(10);
    });

    await test.step('Discard an old page while the draft changes and Enter applies it', async () => {
      // Discard an older page as soon as the draft changes, even before the debounce sends it.
      slowMore = 'stale';
      const staleReply = waitForDictionary('на минутку', 'walk', walking[9].id);
      await page.getByRole('button', { name: 'Показать ещё раунды', exact: true }).click();
      await staleRead;
      const beforeEdit = requests.length;
      await search.fill('Через мгновение');
      await page.clock.runFor(16);
      await expect(page.locator('.dictionary-card')).toHaveCount(0);
      releaseStale();
      await receive(staleReply);
      await expect(page.locator('.dictionary-card')).toHaveCount(0);
      expect(requests.length).toBe(beforeEdit);
      const entered = waitForDictionary('через мгновение', 'walk');
      await search.press('Enter');
      await receive(entered);
      await expect(search).toBeFocused();
      await expect(
        page.getByRole('heading', { name: 'Ничего не найдено', exact: true }),
      ).toBeVisible();
      const afterEnter = requests.length;
      await page.clock.runFor(500);
      expect(requests.length).toBe(afterEnter);
      expect(requests.at(-1)?.before).toBe(null);
    });

    await test.step('Reset filters and search for literal punctuation', async () => {
      const resetReply = waitForDictionary();
      await page.getByRole('button', { name: 'Показать все фразы', exact: true }).click();
      await receive(resetReply);
      await expect(search).toHaveValue('');
      await expect(search).toBeFocused();
      await expect(all).toBeChecked();
      await expect(reset).toBeDisabled();
      await expect(page.locator('.dictionary-card')).toHaveCount(50);

      const literalReply = waitForDictionary("%_soon's");
      await search.fill('"%_Soon\'s"');
      await search.press('Enter');
      await receive(literalReply);
      await expect(page.locator('.dictionary-card')).toHaveCount(1);
      await expect(page.locator('.dictionary-phrase')).toHaveText("«Пауза 50%_Soon's»");
      await expect(search).toBeFocused();
      await expect(page.locator('.dictionary-context')).toHaveText(literal.questions[0].context);
      await expect(page.locator('.dictionary-question')).toHaveText(literal.questions[0].text);
    });

    await test.step('Apply the unsent draft when selecting a theme', async () => {
      // Selecting a theme flushes the latest unsent draft and cancels its old timer.
      await search.fill('«ЧЕРЕЗ  МГНОВЕНИЕ»');
      const themed = waitForDictionary('через мгновение', 'everyday');
      await everyday.check();
      await receive(themed);
      await expect(everyday).toBeFocused();
      await expect(page.locator('.dictionary-card')).toHaveCount(1);
      await expect(page.locator('.dictionary-phrase')).toHaveText('«Через мгновение»');
      const afterTheme = requests.length;
      await page.clock.runFor(500);
      expect(requests.length).toBe(afterTheme);
    });

    await test.step('Search saved wording from a retired theme', async () => {
      const clearReply = waitForDictionary();
      await reset.click();
      await receive(clearReply);
      const oldReply = waitForDictionary('старая фраза');
      await search.fill('СТАРАЯ ФРАЗА');
      await search.press('Enter');
      await receive(oldReply);
      await expect(page.locator('.dictionary-theme')).toHaveText('Сохранённая тема');
      await expect(page.locator('.dictionary-phrase')).toHaveText(unknown.questions[0].text);
      const unknownThemeReply = waitForDictionary('старая фраза', 'everyday');
      await everyday.check();
      await receive(unknownThemeReply);
      await expect(
        page.getByRole('heading', { name: 'Ничего не найдено', exact: true }),
      ).toBeVisible();
    });

    await test.step('Retry the same page without taking focus from search', async () => {
      const filteredReply = waitForDictionary('на минутку', 'walk');
      await search.fill('На минутку');
      await walk.check();
      await receive(filteredReply);
      offlineMore = true;
      const disconnected = page.waitForEvent('requestfailed', (request) => {
        const url = new URL(request.url());
        return (
          url.pathname === '/api/account/dictionary' &&
          url.searchParams.get('before') === walking[9].id
        );
      });
      await page.getByRole('button', { name: 'Показать ещё раунды', exact: true }).click();
      await disconnected;
      await page.clock.runFor(32);
      await expect(page.getByRole('alert')).toContainText('Проверь подключение');
      await expect(page.locator('.dictionary-card')).toHaveCount(10);
      slowMore = 'retry';
      const retryReply = waitForDictionary('на минутку', 'walk', walking[9].id);
      await page.getByRole('button', { name: 'Повторить загрузку', exact: true }).click();
      await retryRead;
      await search.focus();
      releaseRetry();
      await receive(retryReply);
      await expect(page.locator('.dictionary-round')).toHaveCount(11);
      await expect(page.locator('.dictionary-card')).toHaveCount(11);
      await expect(search).toBeFocused();
      await expect(
        page.getByRole('button', { name: 'Показать ещё раунды', exact: true }),
      ).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
    });

    await test.step('Recheck access and replay both loaded pages', async () => {
      slowAccount = true;
      await broadcast();
      await accountRead;
      await page.clock.runFor(32);
      await expect(search).toHaveValue('На минутку');
      await expect(walk).toBeChecked();
      await expect(page.locator('.dictionary-card')).toHaveCount(0);
      const confirmed = waitForDictionary('на минутку', 'walk');
      const confirmedLast = waitForDictionary('на минутку', 'walk', walking[9].id);
      const accountConfirmed = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === '/api/account',
      );
      releaseAccount();
      // The freshness check replays both opened pages, then the paused clock renders them.
      await receive(accountConfirmed);
      await receive(confirmed);
      await receive(confirmedLast);
      await expect(search).toBeFocused();
      await expect(walk).toBeChecked();
      await expect(page.locator('.dictionary-round')).toHaveCount(11);
      await expect(page.locator('.dictionary-card')).toHaveCount(11);
      for (const type of ['online', 'focus']) {
        const freshnessStart = requests.length;
        const fresh = waitForDictionary('на минутку', 'walk');
        const freshLast = waitForDictionary('на минутку', 'walk', walking[9].id);
        const accessRefreshed = page.waitForResponse(
          (reply) => new URL(reply.url()).pathname === '/api/account',
        );
        await page.evaluate((type) => window.dispatchEvent(new Event(type)), type);
        await receive(accessRefreshed);
        await receive(fresh);
        await receive(freshLast);
        await expect(search).toHaveValue('На минутку');
        await expect(search).toBeFocused();
        await expect(walk).toBeChecked();
        await expect(page.locator('.dictionary-round')).toHaveCount(11);
        await expect(page.locator('.dictionary-card')).toHaveCount(11);
        expect(requests.slice(freshnessStart)).toEqual([
          { q: 'на минутку', themeId: 'walk', before: null },
          { q: 'на минутку', themeId: 'walk', before: walking[9].id },
        ]);
      }
    });

    await test.step('Keep controls usable at supported viewport widths', async () => {
      if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
      await page.clock.resume();
      for (const width of [320, 360, 800, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.clock.runFor(32);
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
          .toBe(true);
        for (const target of await page
          .locator('.dictionary-theme-option, .dictionary-reset')
          .all()) {
          const box = await target.boundingBox();
          expect(box !== null && box.width >= 44 && box.height >= 44).toBe(true);
        }
        if (screenshotDirectory) {
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
              ),
          );
          await page.locator('.dictionary-filters').screenshot({
            path: join(screenshotDirectory, `dictionary-filters-${width}.png`),
            animations: 'disabled',
          });
          await page
            .locator('.dictionary-card')
            .first()
            .screenshot({
              path: join(screenshotDirectory, `dictionary-filtered-card-${width}.png`),
              animations: 'disabled',
            });
        }
      }
    });

    await test.step('Clear private data and filters after logout, then start fresh on login', async () => {
      // Confirmed revocation cancels a pending search and resets filters before a later login.
      await page.clock.pauseAt(new Date('2026-10-05T14:00:00.000Z'));
      await search.fill('Неприменённая фраза');
      accountState = { account: null };
      const revoked = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === '/api/account',
      );
      await broadcast();
      await receive(revoked);
      await expect(
        page.getByRole('heading', { name: 'Войди, чтобы открыть свой словарик', exact: true }),
      ).toBeVisible();
      await expect(page.locator('.dictionary-filters')).toHaveCount(0);
      await expect(page.locator('.dictionary-card')).toHaveCount(0);
      const revokedRequests = requests.length;
      await page.clock.runFor(500);
      expect(requests.length).toBe(revokedRequests);
      accountState = { account };
      const restored = waitForDictionary();
      const restoredAccess = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === '/api/account',
      );
      await broadcast();
      await receive(restoredAccess);
      await receive(restored);
      await expect(search).toHaveValue('');
      await expect(all).toBeChecked();
      await expect(reset).toBeDisabled();
      await expect(page.locator('.dictionary-card')).toHaveCount(50);
      expect(pageErrors).toBe(0);
    });
  } finally {
    releaseStale();
    releaseRetry();
    releaseAccount();
    // Preserve the original assertion/timeout if Playwright has already closed the page.
    await page.clock.resume().catch(() => {});
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
  }
});
