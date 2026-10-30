import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type Response } from '@playwright/test';
import { QUESTIONS, QUESTION_SET_VERSION } from '@soon/shared';
import type { Account, SessionState } from '@soon/shared';

// Controlled responses exercise real Angular effects without account codes or guest cookies.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

function gate() {
  let release = (): void => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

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

for (const previous of ['save failure', 'save success', 'reconcile failure'] as const) {
  test(`a late ${previous} does not release or replace the next owner's pending save`, async ({
    page,
  }) => {
    const roomId = randomUUID();
    const endpoint = `/api/sessions/${roomId}/personal-answers`;
    const oldAccount: Account = { id: randomUUID(), email: 'old-save@integration.invalid' };
    const nextAccount: Account = { id: randomUUID(), email: 'next-save@integration.invalid' };
    let account = oldAccount;
    let saved = false;
    let saves = 0;
    let reconcileOld = false;
    const oldStarted = gate();
    const oldResponse = gate();
    const nextStarted = gate();
    const nextResponse = gate();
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
          oldStarted.release();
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
        oldStarted.release();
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
      nextStarted.release();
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
      oldResponse.release();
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
      nextResponse.release();
      await rendered(page, nextReply);
      await rendered(page, savedClaim);
      await expect(page.locator('.save-answers-page h1')).toContainText('с тобой');
      expect(pageErrors).toBe(0);
    } finally {
      oldResponse.release();
      nextResponse.release();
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
  const rateLimitStarted = gate();
  const rateLimitResponse = gate();
  const accessStarted = gate();
  const accessResponse = gate();
  let holdAccess = false;
  let claims = 0;
  let pageErrors = 0;
  page.on('pageerror', () => {
    pageErrors += 1;
  });
  await page.route('**/api/account', async (route) => {
    if (holdAccess) {
      holdAccess = false;
      accessStarted.release();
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
      rateLimitStarted.release();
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
    rateLimitResponse.release();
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
    accessResponse.release();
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
    rateLimitResponse.release();
    accessResponse.release();
    await page.clock.resume().catch(() => {});
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
  }
});
