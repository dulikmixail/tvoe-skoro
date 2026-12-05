import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type Response } from '@playwright/test';
import { QUESTIONS, QUESTION_SET_VERSION } from '@soon/shared';
import type { Account, SessionState } from '@soon/shared';
import { deferred } from '../support/deferred';

// Controlled responses exercise real Angular effects without account codes or guest cookies.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

function readyRoom(sessionId: string): SessionState {
  return {
    sessionId,
    status: 'ready',
    expiresAt: '2026-11-01T12:00:00.000Z',
    questionSetVersion: QUESTION_SET_VERSION,
    questions: QUESTIONS.map((question) => ({ ...question })),
    self: {
      slot: 1,
      status: 'submitted',
      answers: QUESTIONS.map((question) => ({
        questionId: question.id,
        minMinutes: 0,
        maxMinutes: 0,
      })),
    },
    partnerStatus: 'submitted',
  };
}

async function rendered(page: Page, reply: Promise<Response>): Promise<void> {
  await (await reply).finished();
  await page.clock.runFor(32);
}

test('save page checks access before private requests and recovers after a failed access check', async ({
  page,
}) => {
  const roomId = randomUUID();
  const account = { id: randomUUID(), email: 'access-save@integration.invalid' } satisfies Account;
  const accessStarted = deferred();
  const accessResponse = deferred();
  let checks = 0;
  let claims = 0;
  let rooms = 0;
  const pageErrors: Error[] = [];
  page.on('pageerror', (error) => pageErrors.push(error));
  await page.route('**/api/account', async (route) => {
    checks += 1;
    if (checks === 1) {
      accessStarted.resolve();
      await accessResponse.promise;
      await route.fulfill({ status: 503, json: { code: 'SERVICE_UNAVAILABLE' } });
    } else await route.fulfill({ status: 200, json: { account } });
  });
  await page.route(`**/api/sessions/${roomId}/personal-answers`, (route) => {
    claims += 1;
    return route.fulfill({ status: 200, json: { status: 'available' } });
  });
  await page.route(`**/api/sessions/${roomId}`, (route) => {
    rooms += 1;
    return route.fulfill({ status: 200, json: readyRoom(roomId) });
  });
  try {
    await page.goto(`/save/${roomId}`);
    await accessStarted.promise;
    await expect(page.locator('.save-answers-page .loading-state')).toBeVisible();
    expect(claims).toBe(0);
    expect(rooms).toBe(0);
    accessResponse.resolve();
    await expect(page.getByRole('alert')).toContainText('Не удалось связаться с сервером');
    await page.getByRole('button', { name: 'Повторить проверку', exact: true }).click();
    await expect(page.getByRole('checkbox')).toBeVisible();
    await expect(page.locator('.account-email-line')).toContainText(account.email);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(checks).toBe(2);
    expect(claims).toBe(1);
    expect(rooms).toBe(1);
    expect(pageErrors).toEqual([]);
  } finally {
    accessResponse.resolve();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});

for (const outcome of ['saved', 'available'] as const) {
  test(`a lost save response is reconciled as ${outcome} before another explicit save`, async ({
    page,
  }) => {
    const roomId = randomUUID();
    const account: Account = { id: randomUUID(), email: 'uncertain-save@integration.invalid' };
    let saves = 0;
    let claims = 0;
    let saved = false;
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    await page.route('**/api/account', (route) =>
      route.fulfill({ status: 200, json: { account } }),
    );
    await page.route(`**/api/sessions/${roomId}`, (route) =>
      route.fulfill({ status: 200, json: readyRoom(roomId) }),
    );
    await page.route(`**/api/sessions/${roomId}/personal-answers`, (route) => {
      if (route.request().method() === 'POST') {
        saves += 1;
        saved = saves > 1 || outcome === 'saved';
        if (saves === 1) return route.abort('failed');
      } else claims += 1;
      return route.fulfill({
        status: 200,
        json: saved ? { status: 'saved', entryId: roomId } : { status: 'available' },
      });
    });
    try {
      await page.goto(`/save/${roomId}`);
      const consent = page.getByRole('checkbox');
      const submit = page.locator('.save-answers-page button[type="submit"]');
      await consent.check();
      await submit.click();
      if (outcome === 'available') {
        await expect(page.getByRole('alert')).toContainText('Ответы ещё не сохранены');
        await expect(submit).toBeEnabled();
        await expect(consent).toBeChecked();
        expect(saves).toBe(1);
        expect(claims).toBe(2);
        await submit.click();
      }
      await expect(page.locator('.save-answers-page h1')).toContainText('с тобой');
      await expect(page.getByRole('checkbox')).toHaveCount(0);
      expect(saves).toBe(outcome === 'saved' ? 1 : 2);
      expect(pageErrors).toEqual([]);
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });
}

test('leaving a save page discards its pending private response', async ({ page }) => {
  const roomId = randomUUID();
  const started = deferred();
  const response = deferred();
  let roomRequests = 0;
  const pageErrors: Error[] = [];
  page.on('pageerror', (error) => pageErrors.push(error));
  await page.route('**/api/account', (route) =>
    route.fulfill({
      status: 200,
      json: { account: { id: randomUUID(), email: 'leaving-save@integration.invalid' } },
    }),
  );
  await page.route(`**/api/sessions/${roomId}/personal-answers`, async (route) => {
    started.resolve();
    await response.promise;
    await route.fulfill({ status: 200, json: { status: 'available' } });
  });
  await page.route(`**/api/sessions/${roomId}`, (route) => {
    roomRequests += 1;
    return route.fulfill({ status: 200, json: readyRoom(roomId) });
  });
  try {
    await page.goto(`/save/${roomId}`);
    await started.promise;
    await page.getByRole('link', { name: 'Твоё скоро — на главную', exact: true }).click();
    await expect(page).toHaveURL('/');
    const replied = page.waitForResponse((reply) =>
      new URL(reply.url()).pathname.endsWith('/personal-answers'),
    );
    response.resolve();
    await (await replied).finished();
    await expect(page.locator('.save-answers-page')).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(roomRequests).toBe(0);
    expect(pageErrors).toEqual([]);
  } finally {
    response.resolve();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});

for (const change of ['same-owner refresh', 'room navigation'] as const) {
  test(`a pending save-page read is discarded after ${change}`, async ({ page }) => {
    const firstId = randomUUID();
    const currentId = change === 'room navigation' ? randomUUID() : firstId;
    const account: Account = { id: randomUUID(), email: 'fresh-save@integration.invalid' };
    const started = deferred();
    const response = deferred();
    let claims = 0;
    const rooms: string[] = [];
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    await page.route('**/api/account', (route) =>
      route.fulfill({ status: 200, json: { account } }),
    );
    await page.route('**/api/sessions/*/personal-answers', async (route) => {
      claims += 1;
      if (claims === 1) {
        started.resolve();
        await response.promise;
        await route.fulfill({ status: 200, json: { status: 'saved', entryId: firstId } });
      } else await route.fulfill({ status: 200, json: { status: 'available' } });
    });
    await page.route('**/api/sessions/*', (route) => {
      const id = new URL(route.request().url()).pathname.split('/').at(-1)!;
      rooms.push(id);
      return route.fulfill({ status: 200, json: readyRoom(id) });
    });
    try {
      await page.clock.install({ time: new Date('2026-10-30T12:00:00.000Z') });
      await page.goto(`/save/${firstId}`);
      await started.promise;
      if (change === 'same-owner refresh')
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      else
        await page.evaluate((path) => {
          // Browser history navigation reuses the same Angular route/component.
          history.pushState(null, '', path);
          window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
        }, `/save/${currentId}`);
      await expect(page.getByRole('checkbox')).toBeVisible();
      await expect(page.locator('.save-answers-page .back-link')).toHaveAttribute(
        'href',
        `/s/${currentId}`,
      );
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
      const replied = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === `/api/sessions/${firstId}/personal-answers`,
      );
      response.resolve();
      await rendered(page, replied);
      await expect(page.getByRole('checkbox')).toBeVisible();
      await expect(page.locator('.save-answers-page h1')).toContainText('Оставим своё');
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(claims).toBe(2);
      expect(rooms).toEqual([currentId]);
      expect(pageErrors).toEqual([]);
    } finally {
      response.resolve();
      await page.clock.resume().catch(() => {});
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });
}

for (const previous of ['save failure', 'save success', 'reconcile failure'] as const) {
  test(`a late ${previous} does not release or replace the next owner's pending save`, async ({
    page,
  }) => {
    const roomId = randomUUID();
    const endpoint = `/api/sessions/${roomId}/personal-answers`;
    const oldAccount = {
      id: randomUUID(),
      email: 'old-save@integration.invalid',
    } satisfies Account;
    const nextAccount = {
      id: randomUUID(),
      email: 'next-save@integration.invalid',
    } satisfies Account;
    let account = oldAccount;
    let saved = false;
    let saves = 0;
    let reconcileOld = false;
    const oldStarted = deferred();
    const oldResponse = deferred();
    const nextStarted = deferred();
    const nextResponse = deferred();
    let pageErrors = 0;
    page.on('pageerror', () => {
      pageErrors += 1;
    });
    await page.route('**/api/account', (route) =>
      route.fulfill({ status: 200, json: { account } }),
    );
    await page.route(`**/api/sessions/${roomId}`, (route) =>
      route.fulfill({ status: 200, json: readyRoom(roomId) }),
    );
    await page.route(`**${endpoint}`, async (route) => {
      if (route.request().method() === 'GET') {
        if (reconcileOld && account.id === oldAccount.id) {
          reconcileOld = false;
          oldStarted.resolve();
          await oldResponse.promise;
          await route.fulfill({
            status: 400,
            json: { code: 'VALIDATION_ERROR', message: 'Старая проверка завершилась ошибкой.' },
          });
        } else {
          await route.fulfill({
            status: 200,
            json: saved ? { status: 'saved', entryId: roomId } : { status: 'available' },
          });
        }
        return;
      }
      saves += 1;
      if (saves === 1) {
        if (previous === 'reconcile failure') {
          reconcileOld = true;
          await route.abort('failed');
          return;
        }
        oldStarted.resolve();
        await oldResponse.promise;
        await route.fulfill(
          previous === 'save success'
            ? { status: 200, json: { status: 'saved', entryId: randomUUID() } }
            : {
                status: 400,
                json: {
                  code: 'VALIDATION_ERROR',
                  message: 'Старое сохранение завершилось ошибкой.',
                },
              },
        );
        return;
      }
      nextStarted.resolve();
      await nextResponse.promise;
      saved = true;
      await route.fulfill({ status: 200, json: { status: 'saved', entryId: roomId } });
    });
    try {
      await page.clock.install({ time: new Date('2026-10-29T12:00:00.000Z') });
      await page.goto(`/save/${roomId}`);
      const consent = page.getByRole('checkbox');
      const submit = page.locator('.save-answers-page button[type="submit"]');
      await expect(consent).toBeVisible();
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
      await consent.check();
      await page.clock.runFor(32);
      await submit.click();
      await oldStarted.promise;
      account = nextAccount;
      const refreshed = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === '/api/account',
      );
      const nextClaim = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === endpoint && reply.request().method() === 'GET',
      );
      const nextRoom = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === `/api/sessions/${roomId}`,
      );
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await rendered(page, refreshed);
      await rendered(page, nextClaim);
      await rendered(page, nextRoom);
      await expect(page.locator('.account-email-line')).toContainText(nextAccount.email);
      await expect(consent).not.toBeChecked();
      await consent.check();
      await page.clock.runFor(32);
      await submit.click();
      await nextStarted.promise;
      await page.clock.runFor(32);
      await expect(submit).toBeDisabled();
      const oldReply = page.waitForResponse(
        (reply) =>
          new URL(reply.url()).pathname === endpoint &&
          reply.status() === (previous === 'save success' ? 200 : 400) &&
          reply.request().method() === (previous === 'reconcile failure' ? 'GET' : 'POST'),
      );
      oldResponse.resolve();
      await rendered(page, oldReply);
      await expect(page.locator('.account-email-line')).toContainText(nextAccount.email);
      await expect(submit).toHaveText(/Сохраняем/);
      await expect(submit).toBeDisabled();
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(saves).toBe(2);
      const nextReply = page.waitForResponse(
        (reply) =>
          new URL(reply.url()).pathname === endpoint && reply.request().method() === 'POST',
      );
      const savedClaim = page.waitForResponse(
        (reply) => new URL(reply.url()).pathname === endpoint && reply.request().method() === 'GET',
      );
      nextResponse.resolve();
      await rendered(page, nextReply);
      await rendered(page, savedClaim);
      await expect(page.locator('.save-answers-page h1')).toContainText('с тобой');
      expect(pageErrors).toBe(0);
    } finally {
      oldResponse.resolve();
      nextResponse.resolve();
      await page.clock.resume().catch(() => {});
      await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    }
  });
}

test('a focus recheck during Retry-After leaves a visible retry instead of an idle loading screen', async ({
  page,
}) => {
  const roomId = randomUUID();
  const endpoint = `/api/sessions/${roomId}/personal-answers`;
  const account: Account = { id: randomUUID(), email: 'cooldown-save@integration.invalid' };
  const rateLimitStarted = deferred();
  const rateLimitResponse = deferred();
  const accessStarted = deferred();
  const accessResponse = deferred();
  let holdAccess = false;
  let claims = 0;
  let pageErrors = 0;
  page.on('pageerror', () => {
    pageErrors += 1;
  });
  await page.route('**/api/account', async (route) => {
    if (holdAccess) {
      holdAccess = false;
      accessStarted.resolve();
      await accessResponse.promise;
    }
    await route.fulfill({ status: 200, json: { account } });
  });
  await page.route(`**/api/sessions/${roomId}`, (route) =>
    route.fulfill({ status: 200, json: readyRoom(roomId) }),
  );
  await page.route(`**${endpoint}`, async (route) => {
    claims += 1;
    if (claims === 1) {
      rateLimitStarted.resolve();
      await rateLimitResponse.promise;
      await route.fulfill({
        status: 429,
        headers: { 'Retry-After': '60' },
        json: { code: 'RATE_LIMITED', message: 'Подожди перед повтором.' },
      });
    } else await route.fulfill({ status: 200, json: { status: 'available' } });
  });
  try {
    await page.clock.install({ time: new Date('2026-10-29T12:00:00.000Z') });
    await page.goto(`/save/${roomId}`);
    await rateLimitStarted.promise;
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
    const rateLimited = page.waitForResponse(
      (reply) => new URL(reply.url()).pathname === endpoint && reply.status() === 429,
    );
    rateLimitResponse.resolve();
    await rendered(page, rateLimited);
    const retry = page.getByRole('button', { name: 'Повторить проверку', exact: true });
    await expect(retry).toBeDisabled();
    await expect(page.getByRole('alert')).toContainText('Слишком много запросов');
    holdAccess = true;
    const refreshed = page.waitForResponse(
      (reply) => new URL(reply.url()).pathname === '/api/account',
    );
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await accessStarted.promise;
    await page.clock.runFor(32);
    await expect(page.locator('.save-answers-page .loading-state')).toBeVisible();
    accessResponse.resolve();
    await rendered(page, refreshed);
    await expect(page.locator('.save-answers-page .loading-state')).toHaveCount(0);
    await expect(retry).toBeVisible();
    await expect(retry).toBeDisabled();
    expect(claims).toBe(1);
    await page.clock.runFor(59000);
    await expect(retry).toBeDisabled();
    expect(claims).toBe(1);
    await page.clock.runFor(1001);
    await expect(retry).toBeEnabled();
    const available = page.waitForResponse((reply) => new URL(reply.url()).pathname === endpoint);
    const restoredRoom = page.waitForResponse(
      (reply) => new URL(reply.url()).pathname === `/api/sessions/${roomId}`,
    );
    await retry.click();
    await rendered(page, available);
    await rendered(page, restoredRoom);
    await expect(page.getByRole('checkbox')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(claims).toBe(2);
    expect(pageErrors).toBe(0);
  } finally {
    rateLimitResponse.resolve();
    accessResponse.resolve();
    await page.clock.resume().catch(() => {});
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
  }
});
