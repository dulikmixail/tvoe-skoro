import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { EVERYDAY_THEME, QUESTIONS, compareRanges } from '@soon/shared';
import type { SessionResults, SessionState } from '@soon/shared';
import { deferred } from '../support/deferred';
import { personalAnswers } from '../support/personal-answers-fixture';

// Appearance checks use only fictional read-only HTTP fixtures. No rooms or email codes.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
const screenshotDirectory = process.env.SOON_APPEARANCE_QA_DIR;

async function watchErrors(page: Page): Promise<() => Promise<void>> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const state = window as unknown as { appearanceCspViolations: string[] };
    state.appearanceCspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      state.appearanceCspViolations.push(event.violatedDirective);
    });
  });
  return async () => {
    expect(errors).toEqual([]);
    expect(
      await page.evaluate(
        () => (window as unknown as { appearanceCspViolations: string[] }).appearanceCspViolations,
      ),
    ).toEqual([]);
  };
}

test('appearance loads before Angular under CSP, follows the device and persists manual choices across tabs', async ({
  page,
  context,
}) => {
  const assertNoErrors = await watchErrors(page);
  await context.route('**/api/account', (route) =>
    route.fulfill({ status: 200, json: { account: null } }),
  );
  await page.emulateMedia({ colorScheme: 'dark' });
  const { promise: gate, resolve: release } = deferred();
  await page.route('**/main-*.js', async (route) => {
    await gate;
    await route.continue();
  });
  try {
    const response = await page.goto('/', { waitUntil: 'commit' });
    expect(response?.headers()['content-security-policy']).toContain('nonce-');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(20, 18, 24)');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#141218');
    await expect(page.locator('app-root')).toBeEmpty();
  } finally {
    release();
  }
  await expect(page.getByRole('button', { name: 'Включить светлую тему' })).toBeVisible();
  await page.unroute('**/main-*.js');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const toggle = page.getByRole('button', { name: 'Включить светлую тему' });
  await toggle.focus();
  await expect(toggle).toHaveCSS('outline-style', 'solid');
  await toggle.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Включить тёмную тему' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('link', { name: 'Войти', exact: false }).click();
  await expect(page.getByLabel('Твой email', { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const other = await context.newPage();
  try {
    await other.emulateMedia({ colorScheme: 'light' });
    await other.goto('/');
    await expect(other.getByRole('button', { name: 'Включить светлую тему' })).toBeVisible();
    await other.getByRole('button', { name: 'Включить светлую тему' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  } finally {
    await other.close();
  }
  await assertNoErrors();
});

test('appearance remains usable with blocked local storage', async ({ page }) => {
  const assertNoErrors = await watchErrors(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Storage blocked', 'SecurityError');
      },
    });
  });
  await page.route('**/api/account', (route) =>
    route.fulfill({ status: 200, json: { account: null } }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await assertNoErrors();
});

async function assertDarkContrast(page: Page): Promise<void> {
  const failures = await page.locator('main').evaluate((root) => {
    function luminance(color: string): number {
      const values = color
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map(Number);
      const [r, g, b] = values.map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return r * 0.2126 + g * 0.7152 + b * 0.0722;
    }
    function contrast(first: string, second: string): number {
      const a = luminance(first);
      const b = luminance(second);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    }
    const failures: string[] = [];
    for (const element of root.querySelectorAll('p, h1, h2, h3, label, strong, input, .button')) {
      if (!(element instanceof HTMLElement) || !element.getClientRects().length) continue;
      if (
        element.matches(':disabled') ||
        (!element.textContent?.trim() && !element.matches('input'))
      )
        continue;
      const style = getComputedStyle(element);
      let parent: HTMLElement | null = element;
      let background = 'rgba(0, 0, 0, 0)';
      while (parent && background === 'rgba(0, 0, 0, 0)') {
        background = getComputedStyle(parent).backgroundColor;
        parent = parent.parentElement;
      }
      const ratio = contrast(style.color, background);
      if (ratio < 4.5)
        failures.push(`${element.className || element.tagName}: ${ratio.toFixed(2)}`);
      if (element.matches('input[placeholder]')) {
        const placeholderRatio = contrast(
          getComputedStyle(element, '::placeholder').color,
          background,
        );
        if (placeholderRatio < 4.5) failures.push(`placeholder: ${placeholderRatio.toFixed(2)}`);
      }
    }
    // Answer strips convey values and must remain distinct from the track in either colour.
    for (const element of root.querySelectorAll(
      '.you-fill, .partner-fill, .range-point, .scale-track .range-fill',
    )) {
      if (!(element instanceof HTMLElement) || !element.getClientRects().length) continue;
      if (
        contrast(
          getComputedStyle(element).backgroundColor,
          getComputedStyle(element.parentElement!).backgroundColor,
        ) < 3
      )
        failures.push(`range contrast: ${element.className}`);
    }
    return failures;
  });
  expect(failures).toEqual([]);
}

test('dark appearance covers home, inputs, results and saved answers without overflow or losing drafts', async ({
  page,
}) => {
  const assertNoErrors = await watchErrors(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  const roomId = randomUUID();
  const resultsId = randomUUID();
  const saved = personalAnswers(EVERYDAY_THEME, {
    sourceSessionId: resultsId,
    savedAt: '2026-10-10T12:01:00Z',
    completedAt: '2026-10-10T12:00:00Z',
    roomExpiresAt: '2026-10-13T12:00:00Z',
    answers: QUESTIONS.map((question) => ({
      questionId: question.id,
      minMinutes: 10,
      maxMinutes: 20,
    })),
  });
  const state: SessionState = {
    sessionId: roomId,
    questionSetVersion: saved.questionSetVersion,
    status: 'in_progress',
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    questions: saved.questions,
    self: { slot: 1, status: 'answering', answers: null },
    partnerStatus: 'not_joined',
  };
  const result: SessionResults = {
    sessionId: resultsId,
    questionSetVersion: saved.questionSetVersion,
    questions: saved.questions,
    comparisons: saved.answers.map((answer) => {
      const yourRange = { minMinutes: answer.minMinutes, maxMinutes: answer.maxMinutes };
      const partnerRange = { minMinutes: 25, maxMinutes: 30 };
      return {
        questionId: answer.questionId,
        yourRange,
        partnerRange,
        ...compareRanges(yourRange, partnerRange),
      };
    }),
  };
  let signedIn = false;
  const account = { id: randomUUID(), email: 'appearance-fixture@integration.invalid' };
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown;
    if (path === '/api/account') json = { account: signedIn ? account : null };
    else if (path === '/api/auth/telegram/options') json = { web: true };
    else if (path === '/api/account/answers' || path === '/api/account/dictionary')
      json = { entries: [saved], nextCursor: null };
    else if (path === `/api/account/answers/${saved.id}`) json = saved;
    else if (path === `/api/account/answers/${saved.id}/history/${QUESTIONS[0].id}`)
      json = {
        questionSetVersion: saved.questionSetVersion,
        question: saved.questions[0],
        entries: [
          {
            entryId: saved.id,
            completedAt: saved.completedAt,
            answer: { minMinutes: 10, maxMinutes: 20 },
          },
          {
            entryId: randomUUID(),
            completedAt: '2026-10-09T12:00:00Z',
            answer: { minMinutes: 0, maxMinutes: 0 },
          },
        ],
        nextCursor: null,
      };
    else if (path === `/api/sessions/${roomId}`) json = state;
    else if (path === `/api/sessions/${resultsId}`)
      json = {
        ...state,
        sessionId: resultsId,
        status: 'ready',
        self: { slot: 1, status: 'submitted', answers: saved.answers },
        partnerStatus: 'submitted',
      };
    else if (path === `/api/sessions/${resultsId}/results`) json = result;
    else throw new Error('Unexpected API request in read-only appearance scenario');
    expect(route.request().method()).toBe('GET');
    await route.fulfill({ status: 200, json });
  });
  if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
  const screens = [
    { name: 'home', path: '/', ready: '.hero-copy h1' },
    { name: 'login', path: '/login', ready: '#login-email' },
    { name: 'question', path: `/s/${roomId}`, ready: '#range-min' },
    { name: 'results', path: `/s/${resultsId}`, ready: '.comparison-card' },
    { name: 'archive', path: '/account', ready: '.archive-card' },
    { name: 'dictionary', path: '/account/dictionary', ready: '.dictionary-card' },
    {
      name: 'history',
      path: `/account/dictionary/history/${saved.id}/${QUESTIONS[0].id}`,
      ready: '.history-record',
    },
    { name: 'personal', path: `/account/answers/${saved.id}`, ready: '.personal-answer-row' },
  ];
  for (const screen of screens) {
    signedIn = screen.path.startsWith('/account');
    await page.goto(screen.path);
    await expect(page.locator(screen.ready).first()).toBeVisible();
    await expect(page.locator('main h1').first()).toHaveCSS('outline-style', 'none');
    if (screen.name === 'question') {
      await page.getByLabel('От', { exact: true }).fill('10');
      await page.getByLabel('До', { exact: true }).fill('20');
    }
    for (const width of [320, 360, 800, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      const toggle = page.getByRole('button', { name: 'Включить светлую тему' });
      const box = await toggle.boundingBox();
      expect(box !== null && box.width >= 44 && box.height >= 44).toBe(true);
      await assertDarkContrast(page);
      if (screenshotDirectory && (width === 360 || width === 1280)) {
        await page.evaluate(async () => {
          scrollTo(0, 0);
          await Promise.all([...document.images].map((image) => image.decode()));
        });
        await page.screenshot({
          path: join(screenshotDirectory, `${screen.name}-dark-${width}.png`),
          fullPage: true,
        });
      }
    }
    await page.getByRole('button', { name: 'Включить светлую тему' }).click();
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 249, 232)');
    if (screen.name === 'question') {
      await expect(page.getByLabel('От', { exact: true })).toHaveValue('10');
      await expect(page.getByLabel('До', { exact: true })).toHaveValue('20');
    }
    await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
    await assertNoErrors();
  }
});
