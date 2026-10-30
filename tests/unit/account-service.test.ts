import '@angular/compiler';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createEnvironmentInjector, runInInjectionContext } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Subject } from 'rxjs';
import { AccountService } from '../../apps/web/src/app/core/account/account.service';

async function setup() {
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const events = new Map<string, () => void>();
  for (const [name, value] of Object.entries({
    window: {
      addEventListener: (type: string, listener: () => void) => events.set(type, listener),
      removeEventListener() {},
    },
    document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
    BroadcastChannel: class {
      postMessage() {}
      close() {}
    },
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  const requests: { method: string; url: string; response: Subject<unknown> }[] = [];
  const request = (method: string, url: string) => {
    const response = new Subject<unknown>();
    requests.push({ method, url, response });
    return response;
  };
  const http = {
    get: (url: string) => request('GET', url),
    post: (url: string) => request('POST', url),
    delete: (url: string) => request('DELETE', url),
  };
  const injector = createEnvironmentInjector([{ provide: HttpClient, useValue: http }], null!);
  const accounts = runInInjectionContext(injector, () => new AccountService());
  const account = { id: 'fixture-owner', email: 'fixture@integration.invalid' };
  requests[0].response.next({ account });
  requests[0].response.complete();
  await accounts.refresh();
  return {
    accounts,
    requests,
    account,
    events,
    close: () => {
      injector.destroy();
      for (const [name, original] of originals) {
        if (original) Object.defineProperty(globalThis, name, original);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}

it('hides private access immediately during focus recheck and keeps it hidden after network failure', async () => {
  const fixture = await setup();
  try {
    const { accounts, requests, account } = fixture;
    const identityVersion = accounts.identityVersion();
    fixture.events.get('focus')!();
    const recheck = accounts.refresh();
    assert.equal(accounts.known(), false);
    assert.deepEqual(accounts.account(), account); // Only navigation metadata may retain this owner.
    requests[1].response.error(new Error('synthetic network failure'));
    await assert.rejects(recheck);
    assert.equal(accounts.known(), false);
    const recovered = accounts.refresh();
    requests[2].response.next({ account });
    requests[2].response.complete();
    await recovered;
    assert.equal(accounts.known(), true);
    assert.equal(accounts.identityVersion(), identityVersion);
  } finally {
    fixture.close();
  }
});

it('rejects a late verification response after logout completes', async () => {
  const fixture = await setup();
  try {
    const pendingVerification = fixture.accounts.verify('fixture-challenge', '123456');
    const loggingOut = fixture.accounts.logout();
    fixture.requests[2].response.next(undefined);
    fixture.requests[2].response.complete();
    await loggingOut;
    assert.equal(fixture.accounts.account(), null);
    fixture.requests[1].response.next({
      account: { id: 'other-owner', email: 'other@integration.invalid' },
    });
    fixture.requests[1].response.complete();
    assert.equal(await pendingVerification, null);
    assert.equal(fixture.accounts.account(), null);
    assert.equal(fixture.accounts.known(), true);
  } finally {
    fixture.close();
  }
});

it('a protected 401 captured before a successful freshness check does not revoke renewed access', async () => {
  const fixture = await setup();
  try {
    const oldList = fixture.accounts.list();
    const refreshed = fixture.accounts.refresh();
    fixture.requests[2].response.next({ account: fixture.account });
    fixture.requests[2].response.complete();
    await refreshed;
    fixture.requests[1].response.error(new HttpErrorResponse({ status: 401 }));
    await assert.rejects(oldList);
    assert.deepEqual(fixture.accounts.account(), fixture.account);
    assert.equal(fixture.accounts.known(), true);
  } finally {
    fixture.close();
  }
});

it('invalidates read access immediately on refresh and does not revive the old snapshot afterwards', async () => {
  const fixture = await setup();
  try {
    const access = fixture.accounts.readAccess();
    assert.ok(access);
    assert.equal(access.accountId, fixture.account.id);
    assert.equal(fixture.accounts.hasReadAccess(access), true);
    const currentOwner = fixture.accounts.captureMutation();
    const refreshed = fixture.accounts.refresh();
    assert.equal(fixture.accounts.readAccess(), null);
    assert.equal(fixture.accounts.hasReadAccess(access), false);
    assert.equal(currentOwner(), true);
    fixture.requests[1].response.next({ account: fixture.account });
    fixture.requests[1].response.complete();
    await refreshed;
    assert.equal(fixture.accounts.hasReadAccess(access), false);
    assert.equal(fixture.accounts.hasReadAccess(fixture.accounts.readAccess()), true);
    assert.equal(currentOwner(), true);
  } finally {
    fixture.close();
  }
});

it('a successful save invalidates read snapshots while retaining its mutation owner', async () => {
  const fixture = await setup();
  try {
    const access = fixture.accounts.readAccess();
    const currentOwner = fixture.accounts.captureMutation();
    const saved = fixture.accounts.save('fixture-room');
    fixture.requests[1].response.next({ status: 'saved', entryId: 'fixture-entry' });
    fixture.requests[1].response.complete();
    await saved;
    assert.equal(fixture.accounts.hasReadAccess(access), false);
    assert.equal(currentOwner(), true);
  } finally {
    fixture.close();
  }
});

it('a new login invalidates the previous operation even when the account id stays the same', async () => {
  const fixture = await setup();
  try {
    const access = fixture.accounts.readAccess();
    const currentOwner = fixture.accounts.captureMutation();
    const verified = fixture.accounts.verify('fixture-challenge', '123456');
    fixture.requests[1].response.next({ account: fixture.account });
    fixture.requests[1].response.complete();
    await verified;
    assert.equal(fixture.accounts.hasReadAccess(access), false);
    assert.equal(currentOwner(), false);
    assert.equal(fixture.accounts.hasReadAccess(fixture.accounts.readAccess()), true);
  } finally {
    fixture.close();
  }
});

it('a confirmed signed-out account has no read access or ownership of the previous mutation', async () => {
  const fixture = await setup();
  try {
    const access = fixture.accounts.readAccess();
    const currentOwner = fixture.accounts.captureMutation();
    const loggedOut = fixture.accounts.logout();
    fixture.requests[1].response.next(undefined);
    fixture.requests[1].response.complete();
    await loggedOut;
    assert.equal(fixture.accounts.known(), true);
    assert.equal(fixture.accounts.readAccess(), null);
    assert.equal(fixture.accounts.hasReadAccess(access), false);
    assert.equal(fixture.accounts.hasReadAccess(null), false);
    assert.equal(currentOwner(), false);
  } finally {
    fixture.close();
  }
});

it('destroying the account service invalidates a captured mutation owner', async () => {
  const fixture = await setup();
  const currentOwner = fixture.accounts.captureMutation();
  fixture.close();
  assert.equal(currentOwner(), false);
});

it('clears the current account after its acknowledged deletion', async () => {
  const fixture = await setup();
  try {
    const deletion = fixture.accounts.deleteAccount();
    fixture.requests[1].response.next(undefined);
    fixture.requests[1].response.complete();
    await deletion;
    assert.equal(fixture.accounts.account(), null);
    assert.equal(fixture.accounts.known(), true);
  } finally {
    fixture.close();
  }
});

it('hides the current account when deletion has an ambiguous outcome', async () => {
  const fixture = await setup();
  try {
    const deletion = fixture.accounts.deleteAccount();
    const failed = assert.rejects(deletion);
    fixture.requests[1].response.error(new HttpErrorResponse({ status: 0 }));
    await failed;
    assert.equal(fixture.accounts.account(), null);
    assert.equal(fixture.accounts.known(), false);
  } finally {
    fixture.close();
  }
});

for (const outcome of ['success', 'network failure', 'server failure', 'unauthorized'] as const) {
  it(`preserves a newer login after a stale account deletion ${outcome}`, async () => {
    const fixture = await setup();
    try {
      const deletion = fixture.accounts.deleteAccount();
      const completed = outcome === 'success' ? deletion : assert.rejects(deletion);
      const verification = fixture.accounts.verify('fixture-challenge', '123456');
      const newer = { id: 'new-owner', email: 'new-owner@integration.invalid' };
      fixture.requests[2].response.next({ account: newer });
      fixture.requests[2].response.complete();
      await verification;
      const identityVersion = fixture.accounts.identityVersion();
      const dataVersion = fixture.accounts.dataVersion();

      if (outcome === 'success') {
        fixture.requests[1].response.next(undefined);
        fixture.requests[1].response.complete();
      } else {
        const status = outcome === 'network failure' ? 0 : outcome === 'server failure' ? 503 : 401;
        fixture.requests[1].response.error(new HttpErrorResponse({ status }));
      }
      await completed;

      assert.deepEqual(fixture.accounts.account(), newer);
      assert.equal(fixture.accounts.known(), true);
      assert.equal(fixture.accounts.identityVersion(), identityVersion);
      assert.equal(fixture.accounts.dataVersion(), dataVersion);
    } finally {
      fixture.close();
    }
  });
}

it('preserves an account switch confirmed by refresh before an old deletion completes', async () => {
  const fixture = await setup();
  try {
    const deletion = fixture.accounts.deleteAccount();
    const refresh = fixture.accounts.refresh();
    const newer = { id: 'refreshed-owner', email: 'refreshed@integration.invalid' };
    fixture.requests[2].response.next({ account: newer });
    fixture.requests[2].response.complete();
    await refresh;
    fixture.requests[1].response.next(undefined);
    fixture.requests[1].response.complete();
    await deletion;
    assert.deepEqual(fixture.accounts.account(), newer);
    assert.equal(fixture.accounts.known(), true);
  } finally {
    fixture.close();
  }
});

it('still applies deletion after a freshness check confirms the same owner', async () => {
  const fixture = await setup();
  try {
    const deletion = fixture.accounts.deleteAccount();
    const refresh = fixture.accounts.refresh();
    fixture.requests[2].response.next({ account: fixture.account });
    fixture.requests[2].response.complete();
    await refresh;
    fixture.requests[1].response.next(undefined);
    fixture.requests[1].response.complete();
    await deletion;
    assert.equal(fixture.accounts.account(), null);
    assert.equal(fixture.accounts.known(), true);
  } finally {
    fixture.close();
  }
});

for (const mutation of ['save', 'deleteEntry'] as const) {
  for (const owner of ['same', 'verified', 'refreshed'] as const) {
    it(`${mutation} invalidates archive data only for its current owner (${owner})`, async () => {
      const fixture = await setup();
      try {
        const pending = fixture.accounts[mutation]('fixture-entry');
        if (owner === 'verified') {
          const verification = fixture.accounts.verify('fixture-challenge', '123456');
          fixture.requests[2].response.next({
            account: { id: 'verified-owner', email: 'verified@integration.invalid' },
          });
          fixture.requests[2].response.complete();
          await verification;
        } else {
          const refresh = fixture.accounts.refresh();
          fixture.requests[2].response.next({
            account:
              owner === 'same'
                ? fixture.account
                : { id: 'refreshed-owner', email: 'refreshed@integration.invalid' },
          });
          fixture.requests[2].response.complete();
          await refresh;
        }
        const dataVersion = fixture.accounts.dataVersion();
        const account = fixture.accounts.account();
        fixture.requests[1].response.next(
          mutation === 'save' ? { status: 'saved', entryId: 'fixture-entry' } : undefined,
        );
        fixture.requests[1].response.complete();
        await pending;
        assert.deepEqual(fixture.accounts.account(), account);
        assert.equal(fixture.accounts.known(), true);
        assert.equal(fixture.accounts.dataVersion(), dataVersion + (owner === 'same' ? 1 : 0));
      } finally {
        fixture.close();
      }
    });
  }
}
