import assert from 'node:assert/strict';
import { it } from 'node:test';
import { EVERYDAY_THEME } from '@soon/shared';
import {
  accountPageFixture,
  accountUrl,
  fixtureId,
  historyPage,
  historyUrl,
  httpFailure,
  owner,
} from '../support/account-page-fixture';

function remember(fixture: Awaited<ReturnType<typeof accountPageFixture>>, pages = 3) {
  const page = historyPage(
    Array.from({ length: pages }, (_, index) => index + 1),
    fixtureId(20),
  );
  fixture.navigation.rememberHistory({
    entryId: fixtureId(1),
    questionId: page.question.id,
    page,
    access: fixture.accounts.readAccess(),
    loadedPages: pages,
    scrollY: 555,
    focusEntryId: fixtureId(pages),
  });
  return page;
}

it('loads the history through real account access and route parameters', async (context) => {
  const fixture = await accountPageFixture(context);
  const { service } = fixture.history();
  await fixture.settle();
  assert.equal(service.loading(), true);
  assert.deepEqual(fixture.last(historyUrl()).params, {});
  fixture.last(historyUrl()).reply(historyPage([1, 2]));
  await fixture.settle();
  assert.equal(service.loading(), false);
  assert.deepEqual(
    service.records().map((record) => record.entryId),
    [fixtureId(1), fixtureId(2)],
  );
});

it('waits for confirmed access and retries a failed check before loading private history', async (context) => {
  const fixture = await accountPageFixture(context, 'unknown');
  const { service } = fixture.history();
  await fixture.settle();
  assert.equal(fixture.calls(accountUrl).length, 1);
  assert.equal(fixture.calls(historyUrl()).length, 0);
  fixture.last(accountUrl).fail(new Error('synthetic network failure'));
  await fixture.settle();
  assert.equal(service.loading(), false);
  assert.notEqual(service.error(), '');
  const retry = service.retry();
  fixture.last(accountUrl).reply({ account: owner });
  await retry;
  await fixture.settle();
  fixture.last(historyUrl()).reply(historyPage([1]));
  await fixture.settle();
  assert.equal(service.records().length, 1);
  assert.equal(service.error(), '');
});

it('does not load, retry or remember private history when signed out', async (context) => {
  const fixture = await accountPageFixture(context, 'signedOut');
  const { service } = fixture.history();
  await fixture.settle();
  await service.retry();
  await service.showMore();
  assert.equal(fixture.calls(historyUrl()).length, 0);
  assert.equal(service.loading(), false);
  assert.equal(service.page(), null);
  assert.equal(service.rememberSource(fixtureId(1), 100), false);
});

for (const [entryId, questionId] of [
  ['not-a-uuid', 'call_soon'],
  [fixtureId(1), 'unsafe/question'],
] as const) {
  it(`rejects an invalid history route ${entryId}/${questionId} before any protected request`, async (context) => {
    const fixture = await accountPageFixture(context);
    const { service } = fixture.history(entryId, questionId);
    await fixture.settle();
    assert.equal(service.unavailable(), true);
    assert.equal(service.loading(), false);
    assert.equal(
      fixture.requests.some((call) => call.url.includes('/history/')),
      false,
    );
  });
}

it('allows a historical question id without a current-question allowlist', async (context) => {
  const fixture = await accountPageFixture(context);
  const questionId = 'архивный-вопрос';
  const { service } = fixture.history(fixtureId(1), questionId);
  await fixture.settle();
  const page = historyPage([1]);
  page.question = { ...page.question, id: questionId };
  fixture.last(historyUrl(fixtureId(1), questionId)).reply(page);
  await fixture.settle();
  assert.equal(service.page()?.question.id, questionId);
  assert.equal(service.unavailable(), false);
});

for (const outcome of ['success', 'failure'] as const) {
  it(`ignores a late ${outcome} from the previous route while checking the new route`, async (context) => {
    const fixture = await accountPageFixture(context);
    const scope = fixture.history();
    await fixture.settle();
    const stale = fixture.last(historyUrl());
    const request = scope.events.find((event) => event.type === 'loadStarted');
    const questionId = EVERYDAY_THEME.questions[1]!.id;
    scope.route(fixtureId(2), questionId);
    assert.equal(request?.request.isCurrent(), false);
    await fixture.settle();
    assert.equal(scope.service.entryId(), fixtureId(2));
    assert.equal(scope.service.questionId(), questionId);
    if (outcome === 'success') stale.reply(historyPage([1]));
    else stale.fail(httpFailure(400));
    await fixture.settle();
    assert.equal(scope.service.loading(), true);
    assert.equal(scope.service.page(), null);
    assert.equal(scope.service.error(), '');
    const current = historyPage([2]);
    current.question = { ...EVERYDAY_THEME.questions[1]! };
    fixture.last(historyUrl(fixtureId(2), questionId)).reply(current);
    await fixture.settle();
    assert.equal(scope.service.page()?.question.id, questionId);
    assert.deepEqual(
      scope.service.records().map((record) => record.entryId),
      [fixtureId(2)],
    );
  });
}

it('does not publish an access-check error after switching to an invalid route', async (context) => {
  const fixture = await accountPageFixture(context, 'unknown');
  const scope = fixture.history();
  await fixture.settle();
  scope.route('not-a-uuid', 'call_soon');
  await fixture.settle();
  fixture.last(accountUrl).fail(new Error('synthetic network failure'));
  await fixture.settle();
  assert.equal(scope.service.unavailable(), true);
  assert.equal(scope.service.loading(), false);
  assert.equal(scope.service.error(), '');
});

it('retries the current cursor, coalesces pagination and deduplicates before emitting the next focus target', async (context) => {
  const fixture = await accountPageFixture(context);
  const { service, events } = fixture.history();
  await fixture.settle();
  fixture.last(historyUrl()).reply(historyPage([1], fixtureId(2)));
  await fixture.settle();
  const more = service.showMore();
  await service.showMore();
  await service.retry();
  assert.equal(fixture.calls(historyUrl()).length, 2);
  fixture.last(historyUrl()).fail(new Error('synthetic network failure'));
  await more;
  assert.equal(service.page()?.entries.length, 1);
  const retry = service.retry();
  assert.deepEqual(fixture.last(historyUrl()).params, { before: fixtureId(2) });
  fixture.last(historyUrl()).reply(historyPage([1, 2, 2, 3], fixtureId(4)));
  await retry;
  assert.deepEqual(
    service.records().map((record) => record.entryId),
    [fixtureId(1), fixtureId(2), fixtureId(3)],
  );
  const appended = events.find((event) => event.type === 'pageAppended');
  assert.equal(appended?.entryId, fixtureId(2));
  assert.equal(appended?.request.isCurrent(), true);
});

it('distinguishes a missing source from a deleted cursor and reloads the changed list from its beginning', async (context) => {
  const fixture = await accountPageFixture(context);
  const { service } = fixture.history();
  await fixture.settle();
  fixture.last(historyUrl()).reply(historyPage([1], fixtureId(2)));
  await fixture.settle();
  const more = service.showMore();
  fixture.last(historyUrl()).fail(httpFailure(404));
  await more;
  assert.equal(service.page(), null);
  assert.equal(service.cursorUnavailable(), true);
  assert.equal(service.unavailable(), false);
  const retry = service.retry();
  assert.deepEqual(fixture.last(historyUrl()).params, {});
  fixture.last(historyUrl()).fail(httpFailure(404));
  await retry;
  assert.equal(service.unavailable(), true);
  assert.equal(service.cursorUnavailable(), false);
});

for (const change of ['version', 'wording', 'scale'] as const) {
  it(`does not merge history pages with changed ${change}`, async (context) => {
    const fixture = await accountPageFixture(context);
    const { service } = fixture.history();
    await fixture.settle();
    fixture.last(historyUrl()).reply(historyPage([1], fixtureId(2)));
    await fixture.settle();
    const more = service.showMore();
    const incompatible = historyPage([2]);
    if (change === 'version') incompatible.questionSetVersion = 'another-published-version';
    else if (change === 'wording') incompatible.question.context += ' Другая сохранённая ситуация.';
    else incompatible.question.maxMinutes += incompatible.question.step;
    fixture.last(historyUrl()).reply(incompatible);
    await more;
    assert.equal(service.page(), null);
    assert.deepEqual(service.records(), []);
    assert.equal(service.cursorUnavailable(), true);
    assert.equal(service.loadingMore(), false);
    const retry = service.retry();
    assert.deepEqual(fixture.last(historyUrl()).params, {});
    fixture.last(historyUrl()).reply(historyPage([3]));
    await retry;
    assert.deepEqual(
      service.records().map((record) => record.entryId),
      [fixtureId(3)],
    );
  });
}

it('restores a warm page and source focus from real navigation memory without another request', async (context) => {
  const fixture = await accountPageFixture(context);
  const page = remember(fixture, 2);
  const scope = fixture.history();
  await fixture.settle();
  assert.equal(fixture.calls(historyUrl()).length, 0);
  assert.deepEqual(scope.service.page(), page);
  assert.equal(
    scope.events.some((event) => event.type === 'focusHeading'),
    false,
  );
  const restore = scope.events.find((event) => event.type === 'restorePosition');
  assert.equal(restore?.position.focusEntryId, fixtureId(2));
  assert.equal(restore?.isCurrent(), true);
  assert.equal(scope.service.rememberSource(fixtureId(2), 777), true);
  fixture.navigation.beginSource(fixtureId(2));
  fixture.navigate(`/account/answers/${fixtureId(2)}`);
  assert.equal(fixture.navigation.sourceReturn(fixtureId(2)), scope.service.returnTo());
  scope.destroy();
  assert.equal(restore?.isCurrent(), false);
  const returned = fixture.history();
  await fixture.settle();
  assert.equal(fixture.calls(historyUrl()).length, 0);
  const position = returned.events.find((event) => event.type === 'restorePosition');
  assert.equal(position?.position.scrollY, 777);
  assert.equal(position?.position.focusEntryId, fixtureId(2));
});

it('replays the remembered history page count after TTL using fresh cursors before restoring focus', async (context) => {
  const fixture = await accountPageFixture(context);
  remember(fixture);
  await fixture.advance(5 * 60 * 1000);
  assert.equal(
    fixture.navigation.history(fixtureId(1), EVERYDAY_THEME.questions[0]!.id)?.page,
    null,
  );
  const { service, events } = fixture.history();
  await fixture.settle();
  for (let index = 0; index < 3; index += 1) {
    assert.deepEqual(
      fixture.last(historyUrl()).params,
      index ? { before: fixtureId(100 + index) } : {},
    );
    assert.equal(
      events.some((event) => event.type === 'restorePosition'),
      false,
    );
    fixture
      .last(historyUrl())
      .reply(historyPage([index + 1], index === 2 ? null : fixtureId(101 + index)));
    await fixture.settle();
  }
  assert.deepEqual(
    service.records().map((record) => record.entryId),
    [fixtureId(1), fixtureId(2), fixtureId(3)],
  );
  assert.equal(events.filter((event) => event.type === 'restorePosition').length, 1);
  assert.equal(
    events.some((event) => event.type === 'pageAppended'),
    false,
  );
  service.remember(999);
  assert.equal(
    fixture.navigation.history(fixtureId(1), EVERYDAY_THEME.questions[0]!.id)?.loadedPages,
    3,
  );
});

it('retries only the remaining history replay pages after partial failure', async (context) => {
  const fixture = await accountPageFixture(context);
  remember(fixture);
  await fixture.advance(5 * 60 * 1000);
  const { service } = fixture.history();
  await fixture.settle();
  fixture.last(historyUrl()).reply(historyPage([1], fixtureId(20)));
  await fixture.settle();
  fixture.last(historyUrl()).fail(new Error('synthetic network failure'));
  await fixture.settle();
  const retry = service.retry();
  assert.deepEqual(fixture.last(historyUrl()).params, { before: fixtureId(20) });
  fixture.last(historyUrl()).reply(historyPage([2], fixtureId(21)));
  await fixture.settle();
  fixture.last(historyUrl()).reply(historyPage([3]));
  await retry;
  assert.equal(fixture.calls(historyUrl()).length, 4);
  assert.deepEqual(
    service.records().map((record) => record.entryId),
    [fixtureId(1), fixtureId(2), fixtureId(3)],
  );
});

it('hides warm history immediately during same-owner recheck and replays it without reusing stale cursors', async (context) => {
  const fixture = await accountPageFixture(context);
  remember(fixture, 2);
  const { service, events } = fixture.history();
  await fixture.settle();
  const restore = events.find((event) => event.type === 'restorePosition');
  const checking = fixture.accounts.refresh();
  assert.equal(service.page(), null);
  assert.equal(restore?.isCurrent(), false);
  assert.equal(service.rememberSource(fixtureId(2), 100), false);
  await fixture.settle();
  fixture.last(accountUrl).reply({ account: owner });
  await checking;
  await fixture.settle();
  assert.deepEqual(fixture.last(historyUrl()).params, {});
  fixture.last(historyUrl()).reply(historyPage([4], fixtureId(30)));
  await fixture.settle();
  assert.deepEqual(fixture.last(historyUrl()).params, { before: fixtureId(30) });
  fixture.last(historyUrl()).reply(historyPage([5]));
  await fixture.settle();
  assert.deepEqual(
    service.records().map((record) => record.entryId),
    [fixtureId(4), fixtureId(5)],
  );
});

for (const outcome of ['success', 'failure'] as const) {
  it(`cannot revive the former owner's history after a late ${outcome}`, async (context) => {
    const fixture = await accountPageFixture(context);
    const { service } = fixture.history();
    await fixture.settle();
    fixture.last(historyUrl()).reply(historyPage([1], fixtureId(2)));
    await fixture.settle();
    const more = service.showMore();
    const stale = fixture.last(historyUrl());
    await fixture.confirm({ id: fixtureId(9001), email: 'other@integration.invalid' });
    assert.equal(service.page(), null);
    assert.deepEqual(fixture.last(historyUrl()).params, {});
    fixture.last(historyUrl()).fail(httpFailure(404));
    await fixture.settle();
    if (outcome === 'success') stale.reply(historyPage([2]));
    else stale.fail(httpFailure(401));
    await more;
    assert.equal(fixture.accounts.account()?.id, fixtureId(9001));
    assert.equal(service.unavailable(), true);
    assert.equal(service.page(), null);
    assert.deepEqual(service.records(), []);
  });
}

it('hides history on logout and ignores a late response', async (context) => {
  const fixture = await accountPageFixture(context);
  const { service } = fixture.history();
  await fixture.settle();
  fixture.last(historyUrl()).reply(historyPage([1], fixtureId(2)));
  await fixture.settle();
  const more = service.showMore();
  const stale = fixture.last(historyUrl());
  await fixture.signOut();
  assert.equal(service.page(), null);
  stale.reply(historyPage([2]));
  await more;
  assert.equal(service.page(), null);
  assert.equal(service.loadingMore(), false);
});

it('completes UI events, tears down route and access effects and ignores late data on destruction', async (context) => {
  const fixture = await accountPageFixture(context);
  const scope = fixture.history();
  await fixture.settle();
  const pending = fixture.last(historyUrl());
  const request = scope.events.find((event) => event.type === 'loadStarted');
  scope.destroy();
  pending.reply(historyPage([1]));
  scope.route(fixtureId(2), EVERYDAY_THEME.questions[1]!.id);
  await fixture.confirm();
  assert.equal(scope.completed, true);
  assert.equal(request?.request.isCurrent(), false);
  assert.equal(scope.service.page(), null);
  assert.equal(fixture.requests.filter((call) => call.url.includes('/history/')).length, 1);
});
