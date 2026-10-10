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
