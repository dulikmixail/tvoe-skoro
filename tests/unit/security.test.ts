import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Response } from 'express';
import { loadConfig } from '../../apps/api/src/infrastructure/config/config';
import { ApiError } from '../../apps/api/src/common/http/errors';
import { RateLimiter } from '../../apps/api/src/common/http/rate-limiter';

const testDatabase = 'postgresql://test:test@localhost/soon_test';

describe('security configuration', () => {
  it('requires HTTPS and the protected cookie name in production', () => {
    assert.throws(
      () =>
        loadConfig({
          databaseUrl: testDatabase,
          development: false,
          appOrigin: 'http://example.com',
        }),
      /HTTPS/,
    );
    const production = loadConfig({
      databaseUrl: testDatabase,
      development: false,
      appOrigin: 'https://example.com',
      cookieName: 'soon_guest_dev',
      authCodeSecret: 'test-only-secret-with-at-least-32-characters',
    });
    assert.equal(production.cookieName, '__Host-soon_guest');
    assert.equal(production.trustProxy, false);
  });

  it('uses the development cookie only in explicit development mode', () => {
    const development = loadConfig({
      databaseUrl: testDatabase,
      development: true,
      appOrigin: 'http://localhost:4200',
      cookieName: '__Host-soon_guest',
    });
    assert.equal(development.cookieName, 'soon_guest_dev');
  });

  it('rejects origins with paths and a trailing slash', () => {
    for (const appOrigin of ['https://example.com/path', 'https://example.com/']) {
      assert.throws(
        () => loadConfig({ databaseUrl: testDatabase, development: false, appOrigin }),
        /origin/,
      );
    }
  });

  it('rejects a guest lifetime shorter than a room lifetime', () => {
    assert.throws(
      () =>
        loadConfig({
          databaseUrl: testDatabase,
          development: true,
          roomLifetimeHours: 72,
          guestLifetimeDays: 1,
        }),
      /cover/,
    );
  });

  it('does not permit cleanup intervals longer than an hour', () => {
    assert.throws(
      () =>
        loadConfig({ databaseUrl: testDatabase, development: true, cleanupIntervalMs: 3_600_001 }),
      /one hour/,
    );
  });
});

describe('rate limits', () => {
  it('allows exactly the configured number of requests, returns Retry-After, and resets at expiry', (context) => {
    context.mock.timers.enable({ apis: ['Date'], now: 1_000 });
    const headers = new Map<string, string>();
    const response = {
      setHeader: (name: string, value: string) => headers.set(name, value),
    } as unknown as Response;
    const limiter = new RateLimiter();
    limiter.consume('guest:first', 2, 10_000, response);
    limiter.consume('guest:first', 2, 10_000, response);
    assert.throws(
      () => limiter.consume('guest:first', 2, 10_000, response),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.getStatus(), 429);
        assert.equal((error.getResponse() as { code: string }).code, 'RATE_LIMITED');
        return true;
      },
    );
    assert.equal(headers.get('Retry-After'), '10');
    assert.doesNotThrow(() => limiter.consume('guest:second', 2, 10_000, response));
    context.mock.timers.tick(10_000);
    assert.doesNotThrow(() => limiter.consume('guest:first', 2, 10_000, response));
  });
});

describe('account and SMTP security configuration', () => {
  const smtp = {
    host: 'smtp.example.com',
    port: 587,
    secure: false,
    requireTLS: true,
    user: '',
    pass: '',
    from: 'Клуб скоро <login@example.com>',
  };
  const production = {
    databaseUrl: testDatabase,
    development: false,
    appOrigin: 'https://example.com',
    authCodeSecret: 'test-only-secret-with-at-least-32-characters',
    smtp,
  };

  it('forces protected production account/proof cookie names and explicit development names', () => {
    const secure = loadConfig({
      ...production,
      accountCookieName: 'soon_account_dev',
      authCookieName: 'soon_auth_dev',
    });
    assert.equal(secure.accountCookieName, '__Host-soon_account');
    assert.equal(secure.authCookieName, '__Host-soon_auth');
    const local = loadConfig({
      ...production,
      development: true,
      appOrigin: 'http://localhost:4200',
      accountCookieName: '__Host-soon_account',
      authCookieName: '__Host-soon_auth',
    });
    assert.equal(local.accountCookieName, 'soon_account_dev');
    assert.equal(local.authCookieName, 'soon_auth_dev');
  });

  it('requires production SMTP TLS and a durable sufficiently long code secret', () => {
    assert.throws(() => loadConfig({ ...production, smtp: { ...smtp, requireTLS: false } }), /TLS/);
    assert.throws(
      () => loadConfig({ ...production, authCodeSecret: 'too-short' }),
      /AUTH_CODE_SECRET/,
    );
    assert.throws(() => loadConfig({ ...production, authCodeSecret: '' }), /AUTH_CODE_SECRET/);
    assert.doesNotThrow(() =>
      loadConfig({ ...production, smtp: { ...smtp, port: 465, secure: true, requireTLS: false } }),
    );
    assert.doesNotThrow(() => loadConfig(production));
  });

  it('rejects unsafe sender headers and incomplete SMTP credentials', () => {
    assert.throws(
      () =>
        loadConfig({
          ...production,
          smtp: { ...smtp, from: 'login@example.com\r\nBcc: other@example.com' },
        }),
      /SMTP_FROM/,
    );
    assert.throws(
      () => loadConfig({ ...production, smtp: { ...smtp, user: 'login', pass: '' } }),
      /SMTP_USER/,
    );
    assert.throws(
      () => loadConfig({ ...production, smtp: { ...smtp, user: '', pass: 'secret' } }),
      /SMTP_USER/,
    );
  });

  it('keeps the guest application configurable when SMTP is absent', () => {
    const guestOnly = loadConfig({
      ...production,
      smtp: { ...smtp, host: '', from: '', user: '', pass: '' },
    });
    assert.equal(guestOnly.smtp.host, '');
    assert.equal(guestOnly.cookieName, '__Host-soon_guest');
  });

  it('requires the same durable production secret even while SMTP is disabled', () => {
    for (const authCodeSecret of ['', 'short'])
      assert.throws(
        () => loadConfig({ ...production, authCodeSecret, smtp: { ...smtp, host: '', from: '' } }),
        /AUTH_CODE_SECRET/,
      );
  });

  it('bounds database statements, locks and idle transactions with valid positive deadlines', () => {
    const config = loadConfig(production);
    assert.equal(config.databaseStatementTimeoutMs, 10_000);
    assert.equal(config.databaseLockTimeoutMs, 3_000);
    assert.equal(config.databaseIdleTransactionTimeoutMs, 15_000);
    assert.throws(
      () => loadConfig({ ...production, databaseStatementTimeoutMs: 0 }),
      /Database timeouts/,
    );
    assert.throws(
      () => loadConfig({ ...production, databaseIdleTransactionTimeoutMs: -1 }),
      /Database timeouts/,
    );
    assert.throws(
      () => loadConfig({ ...production, databaseLockTimeoutMs: 10_000 }),
      /DB_LOCK_TIMEOUT_MS/,
    );
  });
});
