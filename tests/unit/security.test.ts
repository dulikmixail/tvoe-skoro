import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Response } from 'express';
import { loadConfig } from '../../apps/api/src/config';
import { ApiError } from '../../apps/api/src/errors';
import { RateLimiter } from '../../apps/api/src/rate-limiter';

const testDatabase = 'postgresql://test:test@localhost/soon_test';

describe('security configuration', () => {
  it('requires HTTPS and the protected cookie name in production', () => {
    assert.throws(() => loadConfig({ databaseUrl: testDatabase, development: false, appOrigin: 'http://example.com' }), /HTTPS/);
    const production = loadConfig({ databaseUrl: testDatabase, development: false, appOrigin: 'https://example.com', cookieName: 'soon_guest_dev' });
    assert.equal(production.cookieName, '__Host-soon_guest');
    assert.equal(production.trustProxy, false);
  });

  it('uses the development cookie only in explicit development mode', () => {
    const development = loadConfig({ databaseUrl: testDatabase, development: true, appOrigin: 'http://localhost:4200', cookieName: '__Host-soon_guest' });
    assert.equal(development.cookieName, 'soon_guest_dev');
  });

  it('rejects origins with paths and a trailing slash', () => {
    for (const appOrigin of ['https://example.com/path', 'https://example.com/']) {
      assert.throws(() => loadConfig({ databaseUrl: testDatabase, development: false, appOrigin }), /origin/);
    }
  });

  it('rejects a guest lifetime shorter than a room lifetime', () => {
    assert.throws(() => loadConfig({ databaseUrl: testDatabase, development: true, roomLifetimeHours: 72, guestLifetimeDays: 1 }), /cover/);
  });

  it('does not permit cleanup intervals longer than an hour', () => {
    assert.throws(() => loadConfig({ databaseUrl: testDatabase, development: true, cleanupIntervalMs: 3_600_001 }), /one hour/);
  });
});

describe('rate limits', () => {
  it('allows exactly the configured number of requests, returns Retry-After, and resets at expiry', (context) => {
    context.mock.timers.enable({ apis: ['Date'], now: 1_000 });
    const headers = new Map<string, string>();
    const response = { setHeader: (name: string, value: string) => headers.set(name, value) } as unknown as Response;
    const limiter = new RateLimiter();
    limiter.consume('guest:first', 2, 10_000, response);
    limiter.consume('guest:first', 2, 10_000, response);
    assert.throws(() => limiter.consume('guest:first', 2, 10_000, response), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.getStatus(), 429);
      assert.equal((error.getResponse() as { code: string }).code, 'RATE_LIMITED');
      return true;
    });
    assert.equal(headers.get('Retry-After'), '10');
    assert.doesNotThrow(() => limiter.consume('guest:second', 2, 10_000, response));
    context.mock.timers.tick(10_000);
    assert.doesNotThrow(() => limiter.consume('guest:first', 2, 10_000, response));
  });
});
