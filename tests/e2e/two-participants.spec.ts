import { expect, test, type Page } from '@playwright/test';
import type { SessionResults, SessionState } from '@soon/shared';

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

async function expectEmptyPreview(page: Page): Promise<void> {
  const preview = page.locator('figure.answer-preview');
  await expect(preview).toBeVisible();
  await expect(preview.locator('.preview-value')).toHaveCount(0);
  await expect(preview.locator('.ribbon-fill, .ribbon-point')).toHaveCount(0);
  await expect(preview).toContainText('Заполни «От» и «До»');
}

async function expectExactPreview(page: Page, minutes: number): Promise<void> {
  const preview = page.locator('figure.answer-preview');
  await expect(preview.locator('.preview-value')).toHaveText(`${minutes} мин`);
  await expect(preview.locator('.ribbon-fill')).toHaveCount(0);
  const point = preview.locator('.ribbon-point');
  await expect(point).toBeVisible();
  // Exact answers at either end remain visible rather than disappearing as a zero-width range.
  const pointBox = await point.boundingBox();
  const rulerBox = await preview.locator('.preview-ruler').boundingBox();
  expect(pointBox).not.toBeNull();
  expect(rulerBox).not.toBeNull();
  expect(pointBox!.width).toBeGreaterThan(0);
  expect(pointBox!.x).toBeGreaterThanOrEqual(rulerBox!.x);
  expect(pointBox!.x + pointBox!.width).toBeLessThanOrEqual(rulerBox!.x + rulerBox!.width);
}

async function expectAnswerPreview(page: Page, answer: number[]): Promise<void> {
  if (answer[0] === answer[1]) {
    await expectExactPreview(page, answer[0]);
  } else {
    await expect(page.locator('.answer-preview .preview-value')).toHaveText(
      `${answer[0]}–${answer[1]} мин`,
    );
    await expect(page.locator('.answer-preview .ribbon-fill')).toBeVisible();
    await expect(page.locator('.answer-preview .ribbon-point')).toHaveCount(0);
  }
}

async function completeQuestions(page: Page, answers: number[][]): Promise<void> {
  for (let index = 0; index < answers.length; index++) {
    if (index === 2) {
      // The visit question accepts five-minute steps; a plausible but invalid draft has no tape.
      await page.getByLabel('От', { exact: true }).fill(String(answers[index][0] + 1));
      await page.getByLabel('До', { exact: true }).fill(String(answers[index][1]));
      await expectEmptyPreview(page);
    }
    await page.getByLabel('От', { exact: true }).fill(String(answers[index][0]));
    await page.getByLabel('До', { exact: true }).fill(String(answers[index][1]));
    await expectAnswerPreview(page, answers[index]);
    await page
      .getByRole('button', { name: index === 4 ? 'Проверить ответы' : 'Далее', exact: true })
      .click();
    await expect(
      page.locator(index === 4 ? '.review-panel h1' : '.question-sheet h1'),
    ).toBeFocused();
  }
  await expect(page.getByRole('heading', { name: 'Всё так?', exact: true })).toBeVisible();
  await expect(page.locator('.review-panel .companion-message')).toHaveText(
    'Ещё один взгляд — и можно отправлять.',
  );
  await expect(
    page.getByText('После отправки ответы изменить нельзя', { exact: false }),
  ).toBeVisible();
  await expect(page.locator('figure.answer-preview')).toHaveCount(0);

  // Reopening an earlier answer must replace the final question's preview with that answer.
  await page.getByRole('button', { name: 'Изменить ответ 1', exact: true }).click();
  await expectAnswerPreview(page, answers[0]);
  await expect(page.locator('.answer-preview .preview-phrase')).toHaveText(
    'Для меня «Скоро перезвоню» —',
  );
  for (let index = 0; index < answers.length; index++) {
    await expectAnswerPreview(page, answers[index]);
    await page
      .getByRole('button', { name: index === 4 ? 'Проверить ответы' : 'Далее', exact: true })
      .click();
  }
  await expect(page.getByRole('heading', { name: 'Всё так?', exact: true })).toBeVisible();
  await expect(page.locator('figure.answer-preview')).toHaveCount(0);
  await page.getByRole('button', { name: 'Отправить ответы', exact: true }).click();
}

test('two independent browsers preserve drafts and reveal a shared result only after both submit', async ({
  browser,
  baseURL,
}) => {
  const ownerContext = await browser.newContext({
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
  });
  const partnerContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const owner = await ownerContext.newPage();
    const partner = await partnerContext.newPage();
    const { roomUrl, sessionId, inviteInput, invitationUrl } =
      await test.step('Create a room and obtain its invitation', async () => {
        await owner.goto(baseURL!);
        await owner.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
        await expect(owner).toHaveURL(/\/s\/[^/?#]+$/);
        const roomUrl = owner.url();
        const sessionId = new URL(roomUrl).pathname.split('/').pop()!;
        const inviteInput = owner.getByRole('textbox', { name: 'Ссылка приглашения', exact: true });
        await expect(inviteInput).toBeVisible();
        const invitationUrl = await inviteInput.inputValue();
        expect(invitationUrl).toContain('/join/');
        return { roomUrl, sessionId, inviteInput, invitationUrl };
      });

    await test.step('Keep an untouched answer empty while using accessible range controls', async () => {
      await expect(owner.getByLabel('От', { exact: true })).toHaveValue('');
      await expect(owner.getByLabel('До', { exact: true })).toHaveValue('');
      await expectEmptyPreview(owner);
      await expect(owner.locator('.question-sheet .companion-message')).toHaveText(
        'У каждого своё время. Какое оно у тебя?',
      );
      await expect(owner.locator('.range-presets button[aria-pressed="true"]')).toHaveCount(0);
      const rangePicker = owner.locator('.range-picker');
      await expect(rangePicker).toHaveAttribute('role', 'group');
      await expect(rangePicker).toHaveAttribute('aria-labelledby', 'range-picker-title');
      await expect(rangePicker.locator('#range-picker-title')).not.toBeEmpty();
      await expect(rangePicker.locator('.range-presets')).toBeVisible();
      await expect(owner.getByLabel('От, ползунок', { exact: true })).toBeVisible();
      const rangeTrack = rangePicker.locator('.range-track');
      await expect(rangeTrack).toHaveCount(1);
      await expect(rangeTrack.locator('input[type="range"]')).toHaveCount(2);
      const sharedBounds = await rangeTrack.locator('input[type="range"]').evaluateAll((sliders) =>
        sliders.map((slider) => {
          const bounds = slider.getBoundingClientRect();
          return {
            centerY: bounds.y + bounds.height / 2,
            left: bounds.left,
            right: bounds.right,
          };
        }),
      );
      expect(sharedBounds[0].centerY).toBeCloseTo(sharedBounds[1].centerY, 1);
      expect(sharedBounds[0].left).toBeCloseTo(sharedBounds[1].left, 1);
      expect(sharedBounds[0].right).toBeCloseTo(sharedBounds[1].right, 1);
      // Choosing which handle to move or merely focusing it never creates an answer.
      await rangePicker.getByRole('button', { name: 'Выбрать границу От', exact: true }).click();
      await expect(owner.getByLabel('От, ползунок', { exact: true })).toBeFocused();
      await rangePicker.getByRole('button', { name: 'Выбрать границу До', exact: true }).click();
      await expect(owner.getByLabel('До, ползунок', { exact: true })).toBeFocused();
      await expect(owner.getByLabel('От', { exact: true })).toHaveValue('');
      await expect(owner.getByLabel('До', { exact: true })).toHaveValue('');
      await expectEmptyPreview(owner);
    });

    await test.step('Copy the invitation and validate range edits, including exact values', async () => {
      // LAN pages can lack Clipboard API; a successful fallback does not need manual selection.
      await owner.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: undefined,
        }),
      );
      await owner.getByRole('button', { name: 'Скопировать ссылку', exact: true }).click();
      await expect(owner.locator('app-invite-share [role="status"]')).toContainText(
        'Ссылка скопирована',
      );
      await expect(inviteInput).not.toBeFocused();

      await owner.getByRole('button', { name: '5–15 минут', exact: true }).click();
      await expect(owner.getByLabel('От', { exact: true })).toHaveValue('5');
      await expect(owner.getByLabel('До', { exact: true })).toHaveValue('15');
      await expectAnswerPreview(owner, [5, 15]);
      const minSlider = owner.getByLabel('От, ползунок', { exact: true });
      await minSlider.press('End');
      await expect(owner.getByLabel('От', { exact: true })).toHaveValue('15');
      await expect(owner.getByLabel('До', { exact: true })).toHaveValue('15');
      // Coincident handles remain independently keyboard accessible on the shared track.
      await minSlider.press('ArrowLeft');
      await expect(owner.getByLabel('От', { exact: true })).toHaveValue('14');
      await owner.getByLabel('До, ползунок', { exact: true }).press('ArrowRight');
      await expect(owner.getByLabel('До', { exact: true })).toHaveValue('16');
      await expectAnswerPreview(owner, [14, 16]);
      await owner.getByRole('button', { name: '5–15 минут', exact: true }).click();
      await minSlider.press('ArrowRight');
      await expect(owner.getByLabel('От', { exact: true })).toHaveValue('6');
      await expectAnswerPreview(owner, [6, 15]);
      await owner.getByLabel('От', { exact: true }).fill('');
      await owner.getByLabel('До', { exact: true }).fill('');
      await owner.getByRole('button', { name: 'Далее', exact: true }).click();
      await expect(owner.getByLabel('От', { exact: true })).toBeFocused();
      await expect(owner.locator('#range-error')).not.toBeEmpty();

      await owner.getByLabel('От', { exact: true }).fill('10');
      await expectEmptyPreview(owner);
      for (const [min, max] of [
        ['20', '10'],
        ['-1', '20'],
        ['10', '181'],
        ['1.5', '20'],
      ]) {
        await owner.getByLabel('От', { exact: true }).fill(min);
        await owner.getByLabel('До', { exact: true }).fill(max);
        await expectEmptyPreview(owner);
      }
      await owner.getByLabel('От', { exact: true }).fill('0');
      await owner.getByLabel('До', { exact: true }).fill('0');
      await expectExactPreview(owner, 0);
      await owner.getByLabel('От', { exact: true }).fill('180');
      await owner.getByLabel('До', { exact: true }).fill('180');
      await expectExactPreview(owner, 180);
    });

    await test.step('Restore the draft after reload and deny an unrelated browser', async () => {
      // A refresh restores the draft; a separate context has no participant cookie.
      await owner.getByLabel('От', { exact: true }).fill('10');
      await owner.getByLabel('До', { exact: true }).fill('20');
      await expectAnswerPreview(owner, [10, 20]);
      await owner.getByLabel('До', { exact: true }).fill('');
      await expectEmptyPreview(owner);
      await owner.getByLabel('До', { exact: true }).fill('20');
      await owner.getByRole('button', { name: 'Далее', exact: true }).click();
      await expect(owner.getByLabel('От', { exact: true })).toHaveValue('');
      await expect(owner.getByLabel('До', { exact: true })).toHaveValue('');
      await expectEmptyPreview(owner);
      await owner.getByRole('button', { name: '← Назад', exact: true }).click();
      await expectAnswerPreview(owner, [10, 20]);
      await expect(owner.locator('.progress-segments .complete')).toHaveCount(1);
      await owner.reload();
      await expect(owner.getByText('2 из 5', { exact: true })).toBeVisible();
      await expectEmptyPreview(owner);
      await owner.getByRole('button', { name: '← Назад', exact: true }).click();
      await expect(owner.getByLabel('От', { exact: true })).toHaveValue('10');
      await expect(owner.getByLabel('До', { exact: true })).toHaveValue('20');
      await expectAnswerPreview(owner, [10, 20]);
      await expect
        .poll(() => owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
      const privateStatus = await partner.request.get(`${baseURL}/api/sessions/${sessionId}`);
      expect(privateStatus.status()).toBe(401);
    });

    await test.step('Submit the owner answers before the partner joins', async () => {
      // The creator can finish while the invited person has not joined yet.
      await completeQuestions(owner, ownerAnswers);
      await expect(
        owner.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
      ).toBeVisible();
      await expect(owner.locator('figure.answer-preview')).toHaveCount(0);
      await expect(owner.locator('.waiting-panel .companion-message')).toHaveText(
        'Твоя часть готова. Приглашение ждёт второго участника.',
      );
      await owner.reload();
      await expect(
        owner.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
      ).toBeVisible();
      await expect(owner.getByLabel('От', { exact: true })).toHaveCount(0);
      await expect(owner.locator('figure.answer-preview')).toHaveCount(0);
    });

    await test.step('Join independently and keep comparisons private until both submit', async () => {
      await partner.goto(invitationUrl);
      await expect(
        partner.getByRole('button', { name: 'Присоединиться', exact: true }),
      ).toBeVisible();
      const beforeJoin = await owner.request.get(`${baseURL}/api/sessions/${sessionId}`);
      expect((await beforeJoin.json()).partnerStatus).toBe('not_joined');
      await partner.getByRole('button', { name: 'Присоединиться', exact: true }).click();
      await expect(partner).toHaveURL(roomUrl);
      await expect(partner.getByLabel('От', { exact: true })).toHaveValue('');
      await expectEmptyPreview(partner);
      await expect(owner.locator('.waiting-panel .companion-message')).toHaveText(
        'Другой участник отвечает. А мы пока заварим чай.',
      );
      const prematureResult = await partner.request.get(
        `${baseURL}/api/sessions/${sessionId}/results`,
      );
      expect(prematureResult.status()).toBe(409);
      expect((await prematureResult.json()).code).toBe('RESULTS_NOT_READY');
      await completeQuestions(partner, partnerAnswers);
    });

    await test.step('Reveal the same comparison to both participants', async () => {
      // Polling transitions the creator without a reload or a manual action.
      await expect(
        partner.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
      ).toBeVisible();
      await expect(
        owner.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
      ).toBeVisible({ timeout: 15_000 });
      for (const page of [owner, partner]) {
        await expect(page.locator('figure.answer-preview')).toHaveCount(0);
        await expect(page.locator('app-skorik-companion')).toHaveCount(0);
        await expect(page.locator('.comparison-card')).toHaveCount(5);
        await expect(
          page.locator('.comparison-card').getByText('Другой участник', { exact: true }),
        ).toHaveCount(5);
        await expect(page.locator('.comparison-card').getByText('Вы', { exact: true })).toHaveCount(
          5,
        );
        await expect
          .poll(() =>
            page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          )
          .toBe(true);
        const response = await page.request.get(`${baseURL}/api/sessions/${sessionId}/results`);
        expect(response.status()).toBe(200);
        const result: SessionResults = await response.json();
        expect(result.comparisons.map((comparison) => comparison.relation)).toEqual([
          'identical',
          'overlap',
          'disjoint',
          'overlap',
          'disjoint',
        ]);
        expect(result.comparisons[1].intersection).toEqual({ minMinutes: 10, maxMinutes: 10 });

        // The opening reflects a real comparison, with each browser's own answer first.
        const featured = result.comparisons.find(
          (comparison) => comparison.relation === 'disjoint',
        )!;
        expect(featured.questionId).toBe('short_visit');
        expect(featured.yourRange).toEqual(
          page === owner ? { minMinutes: 30, maxMinutes: 60 } : { minMinutes: 90, maxMinutes: 120 },
        );
        expect(featured.partnerRange).toEqual(
          page === owner ? { minMinutes: 90, maxMinutes: 120 } : { minMinutes: 30, maxMinutes: 60 },
        );
        const opening = page.locator('.result-opening');
        await expect(opening).toBeVisible();
        await expect(opening.locator('.opening-phrase')).toHaveText('«Зайдём ненадолго»');
        await expect(opening.locator('.opening-your-range strong')).toHaveText(
          `${featured.yourRange.minMinutes}–${featured.yourRange.maxMinutes} мин`,
        );
        await expect(opening.locator('.opening-partner-range strong')).toHaveText(
          `${featured.partnerRange.minMinutes}–${featured.partnerRange.maxMinutes} мин`,
        );
        await expect(opening.locator('.opening-observation')).toHaveText(
          'Эти диапазоны не пересекаются. Есть повод уточнить, какое время каждый имеет в виду.',
        );
        await expect(opening.locator('.conversation-prompt')).toHaveText(
          'Как сказать, на сколько минут мы заходим в гости, чтобы оба понимали план?',
        );
        expect(
          await opening.evaluate(
            (element) =>
              !!(
                element.compareDocumentPosition(document.querySelector('.results-grid')!) &
                Node.DOCUMENT_POSITION_FOLLOWING
              ),
          ),
        ).toBe(true);
      }
    });

    const repeat =
      await test.step('Respect Retry-After without replacing the current result', async () => {
        // A rejected create observes Retry-After and never changes the existing result.
        const repeat = owner.getByRole('button', {
          name: 'Попробовать с другим человеком',
          exact: true,
        });
        let rejectedCreates = 0;
        await owner.route('**/api/sessions', async (route) => {
          rejectedCreates++;
          await route.fulfill({
            status: 429,
            headers: { 'Retry-After': '2' },
            contentType: 'application/json',
            body: JSON.stringify({ code: 'RATE_LIMITED' }),
          });
        });
        await repeat.click();
        await expect(owner.locator('.repeat-round-error')).toBeVisible();
        await expect(repeat).toBeDisabled();
        await repeat.evaluate((button) =>
          button.dispatchEvent(new MouseEvent('click', { bubbles: true })),
        );
        await expect(owner).toHaveURL(roomUrl);
        await expect(owner.locator('.comparison-card')).toHaveCount(5);
        await expect(repeat).toBeEnabled();
        expect(rejectedCreates).toBe(1);
        await owner.unroute('**/api/sessions');
        return repeat;
      });

    await test.step('Create a separate empty round only on explicit retry', async () => {
      // Only a manual retry creates an empty room; the original result survives history navigation.
      await repeat.click();
      await expect(owner).not.toHaveURL(roomUrl);
      await expect(owner).toHaveURL(/\/s\/[^/?#]+$/);
      const newSessionId = new URL(owner.url()).pathname.split('/').pop()!;
      expect(newSessionId).not.toBe(sessionId);
      await expect(owner.getByText('1 из 5', { exact: true })).toBeVisible();
      await expect(owner.locator('#main-content')).toBeFocused();
      await expect(
        owner.getByRole('textbox', { name: 'Ссылка приглашения', exact: true }),
      ).toBeInViewport();
      await expect(owner.getByLabel('От', { exact: true })).toHaveValue('');
      await expect(owner.getByLabel('До', { exact: true })).toHaveValue('');
      await expectEmptyPreview(owner);
      await expect(owner.locator('.result-opening, .comparison-card')).toHaveCount(0);
      const newStateResponse = await owner.request.get(`${baseURL}/api/sessions/${newSessionId}`);
      expect(newStateResponse.status()).toBe(200);
      const newState: SessionState = await newStateResponse.json();
      expect(newState.sessionId).toBe(newSessionId);
      expect(newState.status).toBe('waiting_for_partner');
      expect(newState.self).toEqual({ slot: 1, status: 'answering', answers: null });
      expect(newState.partnerStatus).toBe('not_joined');
      expect(newState.questions).toHaveLength(5);
      await owner.goBack();
      await expect(owner).toHaveURL(roomUrl);
      await expect(
        owner.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
      ).toBeVisible();
      await expect(owner.locator('.result-opening .opening-phrase')).toHaveText(
        '«Зайдём ненадолго»',
      );
      await expect(owner.locator('.comparison-card')).toHaveCount(5);
      await expect(owner.locator('figure.answer-preview')).toHaveCount(0);
    });

    await test.step('Keep participant cookies private and distinct', async () => {
      const ownerCookies = await ownerContext.cookies();
      const partnerCookies = await partnerContext.cookies();
      const ownerGuest = ownerCookies.find((cookie) => /soon_guest/.test(cookie.name));
      const partnerGuest = partnerCookies.find((cookie) => /soon_guest/.test(cookie.name));
      expect(ownerGuest?.httpOnly).toBe(true);
      expect(partnerGuest?.httpOnly).toBe(true);
      expect(ownerGuest?.value).not.toBe(partnerGuest?.value);
    });
  } finally {
    await ownerContext.close();
    await partnerContext.close();
  }
});
