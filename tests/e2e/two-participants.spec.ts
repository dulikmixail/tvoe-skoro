import { expect, test, type Page } from '@playwright/test';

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

async function completeQuestions(page: Page, answers: number[][]): Promise<void> {
  for (let index = 0; index < answers.length; index++) {
    await page.getByLabel('От', { exact: true }).fill(String(answers[index][0]));
    await page.getByLabel('До', { exact: true }).fill(String(answers[index][1]));
    await page
      .getByRole('button', { name: index === 4 ? 'Проверить ответы' : 'Далее', exact: true })
      .click();
  }
  await expect(page.getByRole('heading', { name: 'Всё так?', exact: true })).toBeVisible();
  await expect(
    page.getByText('После отправки ответы изменить нельзя', { exact: false }),
  ).toBeVisible();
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
    await owner.goto(baseURL!);
    await owner.getByRole('button', { name: 'Пригласить друга', exact: true }).click();
    await expect(owner).toHaveURL(/\/s\/[^/?#]+$/);
    const roomUrl = owner.url();
    const sessionId = new URL(roomUrl).pathname.split('/').pop()!;
    const inviteInput = owner.getByRole('textbox', { name: 'Ссылка приглашения', exact: true });
    await expect(inviteInput).toBeVisible();
    const invitationUrl = await inviteInput.inputValue();
    expect(invitationUrl).toContain('/join/');
    await expect(owner.getByLabel('От', { exact: true })).toHaveValue('');
    await expect(owner.getByLabel('До', { exact: true })).toHaveValue('');

    // A refresh restores the draft; a separate context has no participant cookie.
    await owner.getByLabel('От', { exact: true }).fill('10');
    await owner.getByLabel('До', { exact: true }).fill('20');
    await owner.reload();
    await owner.getByRole('button', { name: '← Назад', exact: true }).click();
    await expect(owner.getByLabel('От', { exact: true })).toHaveValue('10');
    await expect(owner.getByLabel('До', { exact: true })).toHaveValue('20');
    await expect
      .poll(() => owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    const privateStatus = await partner.request.get(`${baseURL}/api/sessions/${sessionId}`);
    expect(privateStatus.status()).toBe(401);

    // The creator can finish while the invited person has not joined yet.
    await completeQuestions(owner, ownerAnswers);
    await expect(
      owner.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
    ).toBeVisible();
    await owner.reload();
    await expect(
      owner.getByRole('heading', { name: 'Ваше время сохранено', exact: true }),
    ).toBeVisible();
    await expect(owner.getByLabel('От', { exact: true })).toHaveCount(0);

    await partner.goto(invitationUrl);
    await expect(
      partner.getByRole('button', { name: 'Присоединиться', exact: true }),
    ).toBeVisible();
    const beforeJoin = await owner.request.get(`${baseURL}/api/sessions/${sessionId}`);
    expect((await beforeJoin.json()).partnerStatus).toBe('not_joined');
    await partner.getByRole('button', { name: 'Присоединиться', exact: true }).click();
    await expect(partner).toHaveURL(roomUrl);
    await expect(partner.getByLabel('От', { exact: true })).toHaveValue('');
    const prematureResult = await partner.request.get(
      `${baseURL}/api/sessions/${sessionId}/results`,
    );
    expect(prematureResult.status()).toBe(409);
    expect((await prematureResult.json()).code).toBe('RESULTS_NOT_READY');
    await completeQuestions(partner, partnerAnswers);

    // Polling transitions the creator without a reload or a manual action.
    await expect(
      partner.getByRole('heading', { name: 'Теперь понятнее.', exact: true }),
    ).toBeVisible();
    await expect(owner.getByRole('heading', { name: 'Теперь понятнее.', exact: true })).toBeVisible(
      { timeout: 15_000 },
    );
    for (const page of [owner, partner]) {
      await expect(
        page.locator('.comparison-card').getByText('Другой участник', { exact: true }),
      ).toHaveCount(5);
      await expect(page.locator('.comparison-card').getByText('Вы', { exact: true })).toHaveCount(
        5,
      );
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
      const response = await page.request.get(`${baseURL}/api/sessions/${sessionId}/results`);
      expect(response.status()).toBe(200);
      const result = await response.json();
      expect(
        result.comparisons.map((comparison: { relation: string }) => comparison.relation),
      ).toEqual(['identical', 'overlap', 'disjoint', 'overlap', 'disjoint']);
      expect(result.comparisons[1].intersection).toEqual({ minMinutes: 10, maxMinutes: 10 });
    }
    const ownerCookies = await ownerContext.cookies();
    const partnerCookies = await partnerContext.cookies();
    const ownerGuest = ownerCookies.find((cookie) => /soon_guest/.test(cookie.name));
    const partnerGuest = partnerCookies.find((cookie) => /soon_guest/.test(cookie.name));
    expect(ownerGuest?.httpOnly).toBe(true);
    expect(partnerGuest?.httpOnly).toBe(true);
    expect(ownerGuest?.value).not.toBe(partnerGuest?.value);
  } finally {
    await ownerContext.close();
    await partnerContext.close();
  }
});
