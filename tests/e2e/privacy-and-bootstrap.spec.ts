import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { QUESTIONS } from '@soon/shared';
import type { AccountState, PersonalAnswersSummary } from '@soon/shared';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('enforced CSP permits Angular lazy styles and native range geometry without violations', async ({
  page,
}) => {
  const roomId = randomUUID();
  await page.addInitScript(() => {
    const state = window as unknown as { __soonCspViolations: string[] };
    state.__soonCspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      state.__soonCspViolations.push(event.violatedDirective);
    });
  });
  await page.route('**/api/account', (route) =>
    route.fulfill({ status: 200, json: { account: null } }),
  );
  await page.route(`**/api/sessions/${roomId}`, (route) =>
    route.fulfill({
      status: 200,
      json: {
        sessionId: roomId,
        questionSetVersion: 'time-ru-v1',
        status: 'in_progress',
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
        questions: QUESTIONS,
        self: { slot: 1, status: 'answering', answers: null },
        partnerStatus: 'not_joined',
      },
    }),
  );
  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toContain('nonce-');
  await page.getByRole('link', { name: 'Войти', exact: false }).click();
  await expect(page.getByLabel('Твой email', { exact: true })).toBeVisible();
  await page.goto(`/s/${roomId}`);
  await expect(page.getByLabel('От', { exact: true })).toBeVisible();
  await page.getByLabel('От', { exact: true }).fill('10');
  await page.getByLabel('До', { exact: true }).fill('20');
  const geometry = await page.locator('.range-track').evaluate((element) => ({
    width: element.getBoundingClientRect().width,
    chosenStart: getComputedStyle(element).getPropertyValue('--range-start'),
  }));
  expect(geometry.width).toBeGreaterThan(100);
  expect(Number.parseFloat(geometry.chosenStart)).toBeGreaterThan(0);
  expect(
    await page.evaluate(
      () => (window as unknown as { __soonCspViolations: string[] }).__soonCspViolations,
    ),
  ).toEqual([]);
});

function deferred() {
  let release = (): void => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function bootstrapQueue(page: Page) {
  return page.evaluate(
    () =>
      new Promise<Array<{ key: number; fields: string[]; expiresAt: number }>>(
        (resolve, reject) => {
          const request = indexedDB.open('soon:guest-bootstrap', 1);
          request.onerror = () => reject(new Error('Cannot inspect bootstrap metadata.'));
          request.onsuccess = () => {
            const database = request.result;
            const transaction = database.transaction('queue', 'readonly');
            const store = transaction.objectStore('queue');
            const values = store.getAll();
            const keys = store.getAllKeys();
            transaction.oncomplete = () => {
              database.close();
              resolve(
                values.result.map((value: { expiresAt: number }, index) => ({
                  key: Number(keys.result[index]),
                  fields: Object.keys(value).sort(),
                  expiresAt: value.expiresAt,
                })),
              );
            };
            transaction.onabort = () => {
              database.close();
              reject(new Error('Cannot read bootstrap metadata.'));
            };
          };
        },
      ),
  );
}

test('archive paginates, retries the current cursor and redacts during a failed focus recheck', async ({
  page,
}) => {
  const account = { id: randomUUID(), email: 'privacy-fixture@integration.invalid' };
  const entries: PersonalAnswersSummary[] = Array.from({ length: 11 }, (_, index) => ({
    id: randomUUID(),
    sourceSessionId: randomUUID(),
    questionSetVersion: 'time-ru-v1',
    savedAt: new Date(Date.UTC(2026, 9, 10, 12, 0, 11 - index)).toISOString(),
    completedAt: '2026-10-10T12:00:00Z',
    roomExpiresAt: '2026-10-13T12:00:00Z',
  }));
  const accessGate = deferred();
  const accessStarted = deferred();
  let slowAccess = false;
  let failNextPage = true;
  const cursors: Array<string | null> = [];
  await page.route('**/api/account', async (route) => {
    if (slowAccess) {
      slowAccess = false;
      accessStarted.release();
      await accessGate.promise;
      await route.abort('failed');
    } else await route.fulfill({ status: 200, json: { account } });
  });
  await page.route('**/api/account/answers*', async (route) => {
    const before = new URL(route.request().url()).searchParams.get('before');
    cursors.push(before);
    if (before && failNextPage) {
      failNextPage = false;
      await route.abort('failed');
      return;
    }
    await route.fulfill({
      status: 200,
      json: before
        ? { entries: entries.slice(10), nextCursor: null }
        : { entries: entries.slice(0, 10), nextCursor: entries[9].id },
    });
  });
  try {
    await page.goto('/account');
    await expect(page.locator('.archive-card')).toHaveCount(10);
    await page.getByRole('button', { name: 'Показать ещё раунды', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('.archive-card')).toHaveCount(10);
    await page.getByRole('button', { name: 'Повторить проверку', exact: true }).click();
    await expect(page.locator('.archive-card')).toHaveCount(11);
    await expect(page.locator('#archive-entry-' + entries[10].id)).toBeFocused();
    expect(cursors.slice(-2)).toEqual([entries[9].id, entries[9].id]);
    slowAccess = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await accessStarted.promise;
    await expect(page.locator('.archive-card')).toHaveCount(0);
    accessGate.release();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('.archive-card')).toHaveCount(0);
    await page.getByRole('button', { name: 'Повторить проверку', exact: true }).click();
    await expect(page.locator('.archive-card')).toHaveCount(10);
  } finally {
    accessGate.release();
  }
});

test('leaving a pending account switch and logging out rejects the late verification', async ({
  page,
}) => {
  const oldAccount = { id: randomUUID(), email: 'old-fixture@integration.invalid' };
  const newAccount = { id: randomUUID(), email: 'new-fixture@integration.invalid' };
  let state: AccountState = { account: oldAccount };
  const verificationGate = deferred();
  const verificationStarted = deferred();
  await page.route('**/api/account', (route) => route.fulfill({ status: 200, json: state }));
  await page.route('**/api/account/answers*', (route) =>
    route.fulfill({ status: 200, json: { entries: [], nextCursor: null } }),
  );
  await page.route('**/api/auth/request-code', (route) =>
    route.fulfill({
      status: 200,
      json: {
        challengeId: randomUUID(),
        expiresAt: new Date(Date.now() + 600000).toISOString(),
        resendAt: new Date(Date.now() + 60000).toISOString(),
      },
    }),
  );
  await page.route('**/api/auth/verify-code', async (route) => {
    verificationStarted.release();
    await verificationGate.promise;
    await route.fulfill({ status: 200, json: { account: newAccount } });
  });
  await page.route('**/api/auth/logout', (route) => {
    state = { account: null };
    return route.fulfill({ status: 204 });
  });
  try {
    await page.goto('/login');
    await page.getByLabel('Твой email', { exact: true }).fill(newAccount.email);
    await page.getByRole('button', { name: 'Получить код', exact: true }).click();
    await page.getByLabel('Код из письма', { exact: true }).fill('123456');
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await verificationStarted.promise;
    await page.getByRole('link', { name: 'Мои ответы', exact: false }).click();
    await page.getByRole('button', { name: 'Выйти', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    const completedVerification = page.waitForResponse((response) =>
      response.url().endsWith('/api/auth/verify-code'),
    );
    verificationGate.release();
    await completedVerification;
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(page.getByRole('link', { name: 'Войти', exact: false })).toBeVisible();
    await page.goto('/account');
    await expect(
      page.getByRole('heading', { name: 'Войди, чтобы открыть свои ответы.', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.account-email')).toHaveCount(0);
  } finally {
    verificationGate.release();
  }
});

for (const bootstrapMode of [
  'Web Locks',
  'IndexedDB fallback',
  'denied Web Locks',
  'IndexedDB without localStorage',
] as const) {
  test(`simultaneous first rooms in two tabs share one guest with ${bootstrapMode} and both remain accessible`, async ({
    page,
    context,
  }) => {
    if (bootstrapMode !== 'Web Locks') {
      await context.addInitScript((mode) => {
        Object.defineProperty(navigator, 'locks', {
          configurable: true,
          value:
            mode === 'denied Web Locks'
              ? { request: () => Promise.reject(new DOMException('Denied', 'SecurityError')) }
              : undefined,
        });
        Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined });
        if (mode === 'IndexedDB without localStorage')
          Object.defineProperty(window, 'localStorage', {
            configurable: true,
            get: () => {
              throw new DOMException('Denied', 'SecurityError');
            },
          });
      }, bootstrapMode);
    }
    const second = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.name));
    second.on('pageerror', (error) => errors.push(error.name));
    const firstBootstrap = deferred();
    const bootstrapStarted = deferred();
    let bootstraps = 0;
    await context.route('**/api/guest', async (route) => {
      bootstraps += 1;
      bootstrapStarted.release();
      // Hold every contender so an overlapping bootstrap cannot navigate away and hide the race.
      await firstBootstrap.promise;
      await route.continue();
    });
    try {
      await Promise.all([page.goto('/'), second.goto('/')]);
      await Promise.all([
        page.getByRole('button', { name: 'Пригласить друга', exact: true }).click(),
        second.getByRole('button', { name: 'Пригласить друга', exact: true }).click(),
      ]);
      await bootstrapStarted.promise;
      await expect(
        page.getByRole('button', { name: 'Создаём приглашение…', exact: false }),
      ).toBeDisabled();
      await expect(
        second.getByRole('button', { name: 'Создаём приглашение…', exact: false }),
      ).toBeDisabled();
      await page.waitForTimeout(100);
      expect(bootstraps).toBe(1);
      if (bootstrapMode !== 'Web Locks') {
        const queue = await bootstrapQueue(page);
        expect(queue).toHaveLength(2);
        expect(queue.map((ticket) => ticket.fields)).toEqual([['expiresAt'], ['expiresAt']]);
        expect(queue.every((ticket) => Number.isSafeInteger(ticket.key))).toBe(true);
        expect(queue[0]!.key).toBeLessThan(queue[1]!.key);
      }
      firstBootstrap.release();
      await expect(page).toHaveURL(/\/s\/[^/?#]+$/);
      await expect(second).toHaveURL(/\/s\/[^/?#]+$/);
      expect(page.url()).not.toBe(second.url());
      await Promise.all([page.reload(), second.reload()]);
      await expect(page.getByLabel('От', { exact: true })).toBeVisible();
      await expect(second.getByLabel('От', { exact: true })).toBeVisible();
      expect(bootstraps).toBe(2);
      if (bootstrapMode !== 'Web Locks') expect(await bootstrapQueue(page)).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      firstBootstrap.release();
      await context.unrouteAll({ behavior: 'wait' });
      await second.close();
    }
  });
}

test('IndexedDB fallback discards abandoned tickets and releases the queue after a failed bootstrap', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
  });
  await page.goto('/');
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('soon:guest-bootstrap', 1);
        request.onupgradeneeded = () =>
          request.result.createObjectStore('queue', { autoIncrement: true });
        request.onerror = () => reject(new Error('Cannot prepare abandoned tickets.'));
        request.onsuccess = () => {
          const database = request.result;
          const transaction = database.transaction('queue', 'readwrite');
          const store = transaction.objectStore('queue');
          store.add({ expiresAt: 0 });
          store.add({ expiresAt: 'invalid' });
          transaction.oncomplete = () => {
            database.close();
            resolve();
          };
          transaction.onabort = () => {
            database.close();
            reject(new Error('Cannot seed queue.'));
          };
        };
      }),
  );
  let bootstraps = 0;
  await page.route('**/api/guest', async (route) => {
    bootstraps += 1;
    if (bootstraps === 1) await route.abort('failed');
    else await route.continue();
  });
  await page.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Не удалось связаться с сервером');
  expect(bootstraps).toBe(1);
  expect(await bootstrapQueue(page)).toEqual([]);
  await page.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
  await expect(page).toHaveURL(/\/s\/[^/?#]+$/);
  await page.reload();
  await expect(page.getByLabel('От', { exact: true })).toBeVisible();
  expect(bootstraps).toBe(2);
  expect(await bootstrapQueue(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('IndexedDB fallback renews its ticket while waiting for the cookie response', async ({
  page,
}) => {
  const gate = deferred();
  const started = deferred();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
  });
  await page.clock.install();
  await page.route('**/api/guest', async (route) => {
    started.release();
    await gate.promise;
    await route.continue();
  });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
    await started.promise;
    const original = await bootstrapQueue(page);
    expect(original).toHaveLength(1);
    await page.clock.runFor(5100);
    await expect
      .poll(async () => (await bootstrapQueue(page))[0]?.expiresAt ?? 0)
      .toBeGreaterThan(original[0]!.expiresAt);
    gate.release();
    await expect(page).toHaveURL(/\/s\/[^/?#]+$/);
    expect(await bootstrapQueue(page)).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    gate.release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('one tab can create and reload a room when Web Locks and browser storage are unavailable', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined });
    for (const property of ['indexedDB', 'localStorage'])
      Object.defineProperty(window, property, {
        configurable: true,
        get: () => {
          throw new DOMException('Denied', 'SecurityError');
        },
      });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
  await expect(page).toHaveURL(/\/s\/[^/?#]+$/);
  await page.reload();
  await expect(page.getByLabel('От', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an aborted IndexedDB enqueue sends no guest request and permits an explicit retry', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    const original = IDBDatabase.prototype.transaction;
    let abortNext = true;
    IDBDatabase.prototype.transaction = function (...args) {
      const transaction = original.apply(this, args);
      if (this.name === 'soon:guest-bootstrap' && args[1] === 'readwrite' && abortNext) {
        abortNext = false;
        queueMicrotask(() => transaction.abort());
      }
      return transaction;
    };
  });
  let bootstraps = 0;
  await page.route('**/api/guest', async (route) => {
    bootstraps += 1;
    await route.continue();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Не удалось связаться с сервером');
  expect(bootstraps).toBe(0);
  await page.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
  await expect(page).toHaveURL(/\/s\/[^/?#]+$/);
  await expect(page.getByLabel('От', { exact: true })).toBeVisible();
  expect(bootstraps).toBe(1);
  expect(await bootstrapQueue(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('IndexedDB cleanup denial preserves an accepted cookie without repeating bootstrap', async ({
  page,
}) => {
  const gate = deferred();
  const started = deferred();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
  });
  let bootstraps = 0;
  await page.route('**/api/guest', async (route) => {
    bootstraps += 1;
    started.release();
    await gate.promise;
    await route.continue();
  });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
    await started.promise;
    await page.evaluate(() => {
      const original = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        if (this.name === 'soon:guest-bootstrap' && args[1] === 'readwrite')
          throw new DOMException('Denied', 'SecurityError');
        return original.apply(this, args);
      };
    });
    gate.release();
    await expect(page).toHaveURL(/\/s\/[^/?#]+$/);
    await expect(page.getByLabel('От', { exact: true })).toBeVisible();
    expect(bootstraps).toBe(1);
    const remaining = await bootstrapQueue(page);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.fields).toEqual(['expiresAt']);
    expect(Number.isFinite(remaining[0]!.expiresAt)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    gate.release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});
