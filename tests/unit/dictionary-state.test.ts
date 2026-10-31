import assert from 'node:assert/strict';
import { it } from 'node:test';
import { EVERYDAY_THEME, WALK_THEME } from '@soon/shared';
import {
  accountPageFixture,
  accountUrl,
  dictionaryUrl,
  fixtureId,
  httpFailure,
  owner,
  savedEntry,
} from '../support/account-page-fixture';

function remember(fixture: Awaited<ReturnType<typeof accountPageFixture>>, pages = 3) {
  const entries = Array.from({ length: pages }, (_, index) => savedEntry(index + 1));
  fixture.navigation.rememberDictionary({
    draft: '  СКОРО  ',
    themeId: EVERYDAY_THEME.id,
    query: { q: 'скоро', themeId: EVERYDAY_THEME.id },
    entries,
    access: fixture.accounts.readAccess(),
    loadedPages: pages,
    nextCursor: fixtureId(10),
    scrollY: 640,
    focus: { entryId: entries.at(-1)!.id, questionId: entries[0]!.questions[0]!.id },
  });
  return entries;
}

it('loads the dictionary through the real account access contract', async (context) => {
  const fixture = await accountPageFixture(context);
  const { service } = fixture.dictionary();
  await fixture.settle();
  assert.deepEqual(fixture.last(dictionaryUrl).params, {});
  assert.equal(service.loading(), true);
  const entry = savedEntry(1);
  fixture.last(dictionaryUrl).reply({ entries: [entry], nextCursor: null });
  await fixture.settle();
  assert.equal(service.loading(), false);
  assert.deepEqual(
    service.rounds().map((round) => round.entry.id),
    [entry.id],
  );
  assert.equal(service.cardCount(), entry.questions.length);
});

it('waits for confirmed access and retries a failed check without issuing private requests early', async (context) => {
  const fixture = await accountPageFixture(context, 'unknown');
  const { service } = fixture.dictionary();
  await fixture.settle();
  assert.equal(fixture.calls(accountUrl).length, 1);
  assert.equal(fixture.calls(dictionaryUrl).length, 0);
  fixture.last(accountUrl).fail(new Error('synthetic network failure'));
  await fixture.settle();
  assert.equal(service.loading(), false);
  assert.notEqual(service.error(), '');
  const retry = service.retry();
  fixture.last(accountUrl).reply({ account: owner });
  await retry;
  await fixture.settle();
  assert.equal(fixture.calls(dictionaryUrl).length, 1);
  fixture.last(dictionaryUrl).reply({ entries: [savedEntry(1)], nextCursor: null });
  await fixture.settle();
  assert.equal(service.rounds().length, 1);
  assert.equal(service.error(), '');
});

it('does not load or retry private data for a confirmed signed-out account', async (context) => {
  const fixture = await accountPageFixture(context, 'signedOut');
  const { service } = fixture.dictionary();
  await fixture.settle();
  await service.retry();
  await service.showMore();
  assert.equal(service.loading(), false);
  assert.equal(service.filtersAvailable(), false);
  assert.equal(fixture.calls(dictionaryUrl).length, 0);
});

it('invalidates late results before the 300ms debounce and sends only the latest normalized search', async (context) => {
  const fixture = await accountPageFixture(context);
  const { service, events } = fixture.dictionary();
  await fixture.settle();
  const first = fixture.last(dictionaryUrl);
  const started = events.find((event) => event.type === 'loadStarted');
  assert.equal(started?.request.isCurrent(), true);
  service.changeSearch('ск');
  assert.equal(started?.request.isCurrent(), false);
  first.reply({ entries: [savedEntry(1)], nextCursor: fixtureId(2) });
  await fixture.settle();
  assert.deepEqual(service.rounds(), []);
  assert.equal(service.loading(), true);
  await fixture.advance(299);
  service.changeSearch('  «СКОРО»  ');
  await fixture.advance(299);
  assert.equal(fixture.calls(dictionaryUrl).length, 1);
  await fixture.advance(1);
  assert.deepEqual(fixture.last(dictionaryUrl).params, { q: 'скоро' });
  fixture.last(dictionaryUrl).reply({ entries: [savedEntry(2)], nextCursor: null });
  await fixture.settle();
  assert.equal(service.loading(), false);
  assert.deepEqual(
    service.rounds().map((round) => round.entry.id),
    [fixtureId(2)],
  );
});

it('applies theme and explicit submit immediately, discards stale errors and resets all filters', async (context) => {
  const fixture = await accountPageFixture(context);
  const { service } = fixture.dictionary();
  await fixture.settle();
  const stale = fixture.last(dictionaryUrl);
  service.changeSearch('СКОРО');
  service.chooseTheme(WALK_THEME.id);
  assert.deepEqual(fixture.last(dictionaryUrl).params, { q: 'скоро', themeId: WALK_THEME.id });
  stale.fail(httpFailure(400));
  await fixture.settle();
  assert.equal(service.error(), '');
  assert.equal(service.loading(), true);
  fixture
    .last(dictionaryUrl)
    .reply({ entries: [savedEntry(1), savedEntry(2, WALK_THEME)], nextCursor: null });
  await fixture.settle();
  assert.deepEqual(
    service.rounds().map((round) => round.entry.id),
    [fixtureId(2)],
  );
  service.changeSearch('  ПЕРЕЗВОНЮ ');
  service.submitSearch();
  assert.deepEqual(fixture.last(dictionaryUrl).params, { q: 'перезвоню', themeId: WALK_THEME.id });
  const calls = fixture.calls(dictionaryUrl).length;
  await fixture.advance(300);
  assert.equal(fixture.calls(dictionaryUrl).length, calls);
  fixture.last(dictionaryUrl).reply({ entries: [], nextCursor: null });
  await fixture.settle();
  service.resetFilters();
  assert.equal(service.canResetFilters(), false);
  assert.equal(service.hasFilters(), false);
  assert.deepEqual(fixture.last(dictionaryUrl).params, {});
});

it('retries the failed cursor, coalesces showMore and appends unique entries in server order', async (context) => {
  const fixture = await accountPageFixture(context);
  const { service, events } = fixture.dictionary();
  await fixture.settle();
  const first = savedEntry(1);
  const second = savedEntry(2);
  fixture.last(dictionaryUrl).reply({ entries: [first], nextCursor: second.id });
  await fixture.settle();
  const loading = service.showMore();
  await service.showMore();
  await service.retry();
  assert.equal(fixture.calls(dictionaryUrl).length, 2);
  fixture.last(dictionaryUrl).fail(new Error('synthetic network failure'));
  await loading;
  assert.equal(service.loadingMore(), false);
  assert.equal(service.rounds().length, 1);
  const retry = service.retry();
  assert.deepEqual(fixture.last(dictionaryUrl).params, { before: second.id });
  fixture.last(dictionaryUrl).reply({ entries: [first, second, second], nextCursor: fixtureId(3) });
  await retry;
  assert.deepEqual(
    service.rounds().map((round) => round.entry.id),
    [first.id, second.id],
  );
  const appended = events.find((event) => event.type === 'pageAppended');
  assert.equal(appended?.entryId, second.id);
  assert.equal(appended?.request.isCurrent(), true);
  service.changeSearch('новая фраза');
  assert.equal(appended?.request.isCurrent(), false);
});

it('drops a deleted cursor and retries from the first page', async (context) => {
  const fixture = await accountPageFixture(context);
  const { service } = fixture.dictionary();
  await fixture.settle();
  fixture.last(dictionaryUrl).reply({ entries: [savedEntry(1)], nextCursor: fixtureId(2) });
  await fixture.settle();
  const loading = service.showMore();
  fixture.last(dictionaryUrl).fail(httpFailure(404));
  await loading;
  assert.equal(service.cursorUnavailable(), true);
  assert.deepEqual(service.rounds(), []);
  await service.showMore();
  assert.equal(fixture.calls(dictionaryUrl).length, 2);
  await service.retry();
  assert.deepEqual(fixture.last(dictionaryUrl).params, {});
  fixture.last(dictionaryUrl).reply({ entries: [savedEntry(3)], nextCursor: null });
  await fixture.settle();
  assert.equal(service.cursorUnavailable(), false);
  assert.deepEqual(
    service.rounds().map((round) => round.entry.id),
    [fixtureId(3)],
  );
});

it('restores an accessible warm snapshot without HTTP and invalidates its restore event on access change', async (context) => {
  const fixture = await accountPageFixture(context);
  const entries = remember(fixture, 2);
  const { service, events } = fixture.dictionary();
  await fixture.settle();
  assert.equal(service.returning, true);
  assert.equal(service.searchDraft(), '  СКОРО  ');
  assert.equal(service.selectedTheme(), EVERYDAY_THEME.id);
  assert.equal(fixture.calls(dictionaryUrl).length, 0);
  assert.deepEqual(
    service.rounds().map((round) => round.entry.id),
    entries.map((entry) => entry.id),
  );
  const restore = events.find((event) => event.type === 'restorePosition');
  assert.equal(restore?.isCurrent(), true);
  assert.equal(restore?.position.scrollY, 640);
  const checking = fixture.accounts.refresh();
  assert.deepEqual(service.rounds(), []);
  assert.equal(restore?.isCurrent(), false);
  assert.equal(
    service.rememberForHistory(entries[0]!.id, entries[0]!.questions[0]!.id, 100),
    false,
  );
  fixture.last(accountUrl).reply({ account: owner });
  await checking;
  await fixture.settle();
  assert.equal(fixture.calls(dictionaryUrl).length, 1);
  assert.deepEqual(fixture.last(dictionaryUrl).params, { q: 'скоро', themeId: EVERYDAY_THEME.id });
  fixture.last(dictionaryUrl).reply({ entries: [savedEntry(3)], nextCursor: fixtureId(30) });
  await fixture.settle();
  assert.deepEqual(fixture.last(dictionaryUrl).params, {
    q: 'скоро',
    themeId: EVERYDAY_THEME.id,
    before: fixtureId(30),
  });
  fixture.last(dictionaryUrl).reply({ entries: [savedEntry(4)], nextCursor: null });
  await fixture.settle();
  assert.deepEqual(
    service.rounds().map((round) => round.entry.id),
    [fixtureId(3), fixtureId(4)],
  );
});

it('replays all remembered pages after TTL using fresh cursors and restores position only after replay', async (context) => {
  const fixture = await accountPageFixture(context);
  const entries = remember(fixture);
  await fixture.advance(5 * 60 * 1000);
  assert.deepEqual(fixture.navigation.dictionary()?.entries, []);
  const { service, events } = fixture.dictionary();
  await fixture.settle();
  for (let index = 0; index < 3; index += 1) {
    assert.deepEqual(fixture.last(dictionaryUrl).params, {
      q: 'скоро',
      themeId: EVERYDAY_THEME.id,
      ...(index ? { before: fixtureId(100 + index) } : {}),
    });
    assert.equal(
      events.some((event) => event.type === 'restorePosition'),
      false,
    );
    fixture.last(dictionaryUrl).reply({
      entries: [entries[index]],
      nextCursor: index === 2 ? null : fixtureId(101 + index),
    });
    await fixture.settle();
  }
  assert.equal(fixture.calls(dictionaryUrl).length, 3);
  assert.equal(service.loading(), false);
  assert.deepEqual(
    service.rounds().map((round) => round.entry.id),
    entries.map((entry) => entry.id),
  );
  assert.equal(events.filter((event) => event.type === 'restorePosition').length, 1);
  assert.equal(
    events.some((event) => event.type === 'pageAppended'),
    false,
  );
  assert.equal(service.rememberForHistory(entries[2]!.id, entries[2]!.questions[0]!.id, 777), true);
  assert.equal(fixture.navigation.dictionary()?.loadedPages, 3);
});

it('retries only unfinished replay pages after a partial failure and stops at the new end', async (context) => {
  const fixture = await accountPageFixture(context);
  remember(fixture);
  await fixture.advance(5 * 60 * 1000);
  const { service } = fixture.dictionary();
  await fixture.settle();
  fixture.last(dictionaryUrl).reply({ entries: [savedEntry(1)], nextCursor: fixtureId(20) });
  await fixture.settle();
  fixture.last(dictionaryUrl).fail(new Error('synthetic network failure'));
  await fixture.settle();
  assert.equal(service.rounds().length, 1);
  const retry = service.retry();
  assert.deepEqual(fixture.last(dictionaryUrl).params, {
    q: 'скоро',
    themeId: EVERYDAY_THEME.id,
    before: fixtureId(20),
  });
  fixture.last(dictionaryUrl).reply({ entries: [savedEntry(2)], nextCursor: null });
  await retry;
  assert.equal(fixture.calls(dictionaryUrl).length, 3);
  assert.equal(service.rounds().length, 2);
  assert.equal(service.nextCursor(), null);
});

for (const outcome of ['success', 'failure'] as const) {
  it(`does not resurrect a former owner's snapshot after late ${outcome}`, async (context) => {
    const fixture = await accountPageFixture(context);
    const { service } = fixture.dictionary();
    await fixture.settle();
    service.changeSearch('СКОРО');
    service.chooseTheme(WALK_THEME.id);
    const stale = fixture.last(dictionaryUrl);
    await fixture.confirm({ id: fixtureId(9001), email: 'other@integration.invalid' });
    assert.equal(service.selectedTheme(), undefined);
    assert.equal(service.searchDraft(), '');
    assert.deepEqual(fixture.last(dictionaryUrl).params, {});
    if (outcome === 'success') stale.reply({ entries: [savedEntry(1)], nextCursor: fixtureId(2) });
    else stale.fail(httpFailure(401));
    await fixture.settle();
    assert.equal(fixture.accounts.account()?.id, fixtureId(9001));
    assert.deepEqual(service.rounds(), []);
    assert.equal(service.loading(), true);
    assert.equal(service.error(), '');
    fixture.last(dictionaryUrl).reply({ entries: [savedEntry(3)], nextCursor: null });
    await fixture.settle();
    assert.deepEqual(
      service.rounds().map((round) => round.entry.id),
      [fixtureId(3)],
    );
  });
}

it('hides snapshots immediately on logout and ignores a pending pagination response', async (context) => {
  const fixture = await accountPageFixture(context);
  const { service } = fixture.dictionary();
  await fixture.settle();
  fixture.last(dictionaryUrl).reply({ entries: [savedEntry(1)], nextCursor: fixtureId(2) });
  await fixture.settle();
  const more = service.showMore();
  const stale = fixture.last(dictionaryUrl);
  await fixture.signOut();
  assert.deepEqual(service.rounds(), []);
  assert.equal(service.filtersAvailable(), false);
  stale.reply({ entries: [savedEntry(2)], nextCursor: null });
  await more;
  assert.deepEqual(service.rounds(), []);
  assert.equal(service.loadingMore(), false);
});

it('cancels pending search and rejects late responses and UI callbacks on destruction', async (context) => {
  const fixture = await accountPageFixture(context);
  const scope = fixture.dictionary();
  await fixture.settle();
  const pending = fixture.last(dictionaryUrl);
  const request = scope.events.find((event) => event.type === 'loadStarted');
  scope.service.changeSearch('скоро');
  scope.destroy();
  pending.reply({ entries: [savedEntry(1)], nextCursor: null });
  await fixture.advance(300);
  assert.equal(scope.completed, true);
  assert.equal(request?.request.isCurrent(), false);
  assert.deepEqual(scope.service.rounds(), []);
  assert.equal(fixture.calls(dictionaryUrl).length, 1);
});
