import assert from 'node:assert/strict';
import { it } from 'node:test';
import { serializeGuestBootstrap } from '../../apps/web/src/app/core/browser-storage/guest-bootstrap-lock';

function deferred() {
  let release = (): void => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function denied(): Error {
  const error = new Error('synthetic storage policy denial');
  error.name = 'SecurityError';
  return error;
}

it('uses a shared exclusive Web Lock until bootstrap and cookie response finish', async () => {
  let queue = Promise.resolve();
  const gate = deferred();
  const entered = deferred();
  const calls: number[] = [];
  const names: string[] = [];
  const locks = {
    request: (name: string, options: LockOptions, operation: () => Promise<void>) => {
      names.push(name);
      assert.equal(options.mode, 'exclusive');
      const result = queue.then(operation);
      queue = result;
      return result;
    },
  } as Pick<LockManager, 'request'>;
  const first = serializeGuestBootstrap(
    async () => {
      calls.push(1);
      entered.release();
      await gate.promise;
    },
    { locks },
  );
  const second = serializeGuestBootstrap(
    async () => {
      calls.push(2);
    },
    { locks },
  );
  await entered.promise;
  assert.deepEqual(calls, [1]);
  gate.release();
  await Promise.all([first, second]);
  assert.deepEqual(calls, [1, 2]);
  assert.deepEqual(names, ['soon-guest-bootstrap', 'soon-guest-bootstrap']);
});

it('keeps the per-tab queue usable after failure when all shared storage is blocked', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get: () => {
      throw denied();
    },
  });
  const gate = deferred();
  const entered = deferred();
  const calls: number[] = [];
  try {
    const failure = new Error('synthetic bootstrap failure');
    const first = serializeGuestBootstrap(async () => {
      calls.push(1);
      entered.release();
      await gate.promise;
      throw failure;
    }, {});
    const rejection = assert.rejects(first, (error) => error === failure);
    const second = serializeGuestBootstrap(async () => {
      calls.push(2);
      return 'accepted';
    }, {});
    await entered.promise;
    assert.deepEqual(calls, [1]);
    gate.release();
    await rejection;
    assert.equal(await second, 'accepted');
    assert.deepEqual(calls, [1, 2]);
  } finally {
    gate.release();
    if (original) Object.defineProperty(globalThis, 'indexedDB', original);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  }
});

it('falls back when Web Locks are denied before starting and never retries a failed operation', async () => {
  const denial = denied();
  const locks = { request: () => Promise.reject(denial) } as Pick<LockManager, 'request'>;
  let calls = 0;
  await serializeGuestBootstrap(
    async () => {
      calls += 1;
    },
    { locks },
  );
  assert.equal(calls, 1);
  const directLocks = {
    request: (_name: string, _options: LockOptions, operation: () => Promise<void>) => operation(),
  } as Pick<LockManager, 'request'>;
  await assert.rejects(
    serializeGuestBootstrap(
      async () => {
        calls += 1;
        throw denial;
      },
      { locks: directLocks },
    ),
    (error) => error === denial,
  );
  assert.equal(calls, 2);
});

it('permits one tab when IndexedDB opening is denied synchronously or asynchronously', async () => {
  let calls = 0;
  const syncFactory = {
    open: () => {
      throw denied();
    },
  };
  await serializeGuestBootstrap(
    async () => {
      calls += 1;
    },
    { indexedDB: syncFactory },
  );
  const asyncFactory = {
    open: () => {
      const request = { error: denied() } as IDBOpenDBRequest;
      queueMicrotask(() => request.onerror?.(new Event('error')));
      return request;
    },
  };
  await serializeGuestBootstrap(
    async () => {
      calls += 1;
    },
    { indexedDB: asyncFactory },
  );
  assert.equal(calls, 2);
});

it('does not bypass the shared queue on an unexpected database failure', async () => {
  const failure = new Error('synthetic database failure');
  const factory = {
    open: () => {
      throw failure;
    },
  };
  let calls = 0;
  await assert.rejects(
    serializeGuestBootstrap(
      async () => {
        calls += 1;
      },
      { indexedDB: factory },
    ),
    (error) => error === failure,
  );
  assert.equal(calls, 0);
});

it('does not start an operation on a blocked upgrade and closes a late connection', async () => {
  let closed = false;
  let aborted = false;
  let calls = 0;
  const request = {
    result: {
      close: () => {
        closed = true;
      },
    },
    transaction: {
      abort: () => {
        aborted = true;
      },
    },
  } as unknown as IDBOpenDBRequest;
  const factory = {
    open: () => {
      queueMicrotask(() => request.onblocked?.(new Event('blocked') as IDBVersionChangeEvent));
      return request;
    },
  };
  await assert.rejects(
    serializeGuestBootstrap(
      async () => {
        calls += 1;
      },
      { indexedDB: factory },
    ),
  );
  request.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent);
  request.onsuccess?.(new Event('success'));
  assert.equal(aborted, true);
  assert.equal(closed, true);
  assert.equal(calls, 0);
});
