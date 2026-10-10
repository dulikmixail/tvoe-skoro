import assert from 'node:assert/strict';
import { it } from 'node:test';
import { serializeGuestBootstrap } from '../../apps/web/src/app/core/browser-storage/guest-bootstrap-lock';
import { MemoryStorage } from '../support/memory-storage';

it('uses a shared exclusive Web Lock until bootstrap and cookie response finish', async () => {
  let queue = Promise.resolve();
  let active = 0;
  let maximum = 0;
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
  const bootstrap = async () => {
    maximum = Math.max(maximum, ++active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
  };
  await Promise.all([
    serializeGuestBootstrap(bootstrap, { locks }),
    serializeGuestBootstrap(bootstrap, { locks }),
  ]);
  assert.equal(maximum, 1);
  assert.deepEqual(names, ['soon-guest-bootstrap', 'soon-guest-bootstrap']);
});

it('coordinates an HTTP fallback without randomUUID and stores queue metadata only', async () => {
  const storage = new MemoryStorage();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const cryptoWithoutSecureApis = { getRandomValues: crypto.getRandomValues.bind(crypto) };
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: cryptoWithoutSecureApis,
  });
  try {
    await serializeGuestBootstrap(
      async () => {
        assert.equal(storage.length, 1);
        const queued = JSON.parse(storage.getItem(storage.key(0)!)!);
        assert.deepEqual(Object.keys(queued).sort(), ['choosing', 'expiresAt', 'ticket']);
        assert.equal(queued.choosing, false);
      },
      { storage },
    );
    assert.equal(storage.length, 0);
  } finally {
    if (original) Object.defineProperty(globalThis, 'crypto', original);
  }
});

it('falls back when Web Locks are denied before starting and never retries a failed operation', async () => {
  const storage = new MemoryStorage();
  const denial = new Error('synthetic lock denial');
  denial.name = 'SecurityError';
  const locks = { request: () => Promise.reject(denial) } as Pick<LockManager, 'request'>;
  let calls = 0;
  await serializeGuestBootstrap(
    async () => {
      calls += 1;
    },
    { locks, storage },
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
      { locks: directLocks, storage },
    ),
  );
  assert.equal(calls, 2);
});

it('expires abandoned fallback tickets and preserves success when storage becomes blocked', async () => {
  const storage = new MemoryStorage();
  storage.setItem(
    'soon:guest-bootstrap:queue:abandoned',
    JSON.stringify({ choosing: true, ticket: 0, expiresAt: 0 }),
  );
  const result = await serializeGuestBootstrap(
    async () => {
      storage.removeItem = () => {
        throw new Error('synthetic storage denial');
      };
      return 'cookie accepted';
    },
    { storage },
  );
  assert.equal(result, 'cookie accepted');
  assert.equal(storage.values.has('soon:guest-bootstrap:queue:abandoned'), false);
});
