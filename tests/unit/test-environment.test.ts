import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  integrationDatabaseUrl,
  isolatedDatabaseUrl,
  isolatedTestEnvironment,
  localMailpitUrl,
  testPort,
} from '../../scripts/lib/test-environment.mjs';

describe('isolated test environment', () => {
  it('derives soon_test while preserving the explicit local project port', () => {
    const database = isolatedDatabaseUrl({
      DATABASE_URL: 'postgresql://test:secret@localhost:55432/soon',
    });
    assert.equal(database.pathname, '/soon_test');
    assert.equal(database.port, '55432');
    assert.equal(
      isolatedDatabaseUrl({ DATABASE_URL: 'postgresql://test:secret@localhost/soon' }).port,
      '55432',
    );
  });

  it('rejects main databases, non-local hosts, foreign port and pg connection overrides', () => {
    const forbidden = [
      'postgresql://test:secret@localhost:55432/soon',
      'postgresql://test:secret@example.com:55432/soon_test',
      'postgresql://test:secret@localhost:5432/soon_test',
      'postgresql://test:secret@localhost:05432/soon_test',
      'postgresql://test:secret@localhost:55432/soon_test?host=example.com',
      'postgresql://test:secret@localhost:55432/soon_test?%68ost=example.com',
      'postgresql://test:secret@localhost:55432/soon_test?port=5432',
      'postgresql://test:secret@localhost:55432/soon_test?database=soon',
      'postgresql://test:secret@localhost:55432/soon_test?service=external',
      'postgresql://test:secret@localhost:55432/soon_test?options=unsafe',
      'https://test:secret@localhost:55432/soon_test',
      'malformed-with-secret',
    ];
    for (const value of forbidden) {
      assert.throws(
        () => isolatedDatabaseUrl({ TEST_DATABASE_URL: value }),
        (error) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message.includes('secret'), false);
          assert.equal(error.message.includes(value), false);
          return true;
        },
      );
    }
  });

  it('allows explicit loopback CI databases but only safe local SSL options', () => {
    for (const host of ['127.0.0.1', '[::1]', 'localhost']) {
      assert.equal(
        isolatedDatabaseUrl({
          TEST_DATABASE_URL: `postgresql://test:test@${host}:55433/soon_test?sslmode=disable`,
        }).pathname,
        '/soon_test',
      );
    }
  });

  it('requires explicit matching database URLs at direct integration entry points', () => {
    const url = 'postgresql://test:secret@localhost:55432/soon_test';
    for (const source of [
      {},
      { DATABASE_URL: url },
      { TEST_DATABASE_URL: url },
      { TEST_DATABASE_URL: '', DATABASE_URL: url },
      { TEST_DATABASE_URL: url, DATABASE_URL: url.replace('55432', '55433') },
    ]) {
      assert.throws(
        () => integrationDatabaseUrl(source),
        (error) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /soon_test/);
          assert.equal(error.message.includes('secret'), false);
          return true;
        },
      );
    }
  });

  it('compares normalized integration URLs without changing the caller environment', () => {
    const url = 'postgresql://test:secret@localhost/soon_test';
    const source = {
      TEST_DATABASE_URL: url,
      DATABASE_URL: url.replace('localhost', 'localhost:55432'),
    };
    assert.equal(integrationDatabaseUrl(source).href, source.DATABASE_URL);
    assert.equal(source.TEST_DATABASE_URL, url);
  });

  it('also rejects unsafe API URLs when the integration pool URL is safe', () => {
    const url = 'postgresql://test:secret@localhost:55432/soon_test';
    for (const apiUrl of [
      url.replace('localhost', 'example.com'),
      url.replace('55432', '5432'),
      url.replace('/soon_test', '/soon'),
      `${url}?host=example.com`,
      'malformed-secret',
    ]) {
      assert.throws(
        () => integrationDatabaseUrl({ TEST_DATABASE_URL: url, DATABASE_URL: apiUrl }),
        (error) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /soon_test/);
          assert.equal(error.message.includes('secret'), false);
          return true;
        },
      );
    }
  });

  it('rejects external inboxes, credentials, paths and invalid ports before connecting', () => {
    for (const value of [
      'http://example.com:18025',
      'http://user:secret@localhost:18025',
      'http://localhost:18025/path',
      'http://localhost:18025?next=external',
      'https://localhost:18025',
      'http://localhost',
      'malformed',
    ]) {
      assert.throws(() => localMailpitUrl(value));
    }
    for (const value of ['0', '80', '65536', '3002junk', '3002.5', '-1', '']) {
      assert.throws(() => testPort(value, 3002, 'TEST_E2E_PORT'));
    }
    assert.equal(testPort(undefined, 3002, 'TEST_E2E_PORT'), 3002);
  });

  it('strips production login credentials and dotenv overrides and uses a fresh isolated secret', () => {
    const source = {
      DATABASE_URL: 'postgresql://live:live-secret@example.com/live',
      SMTP_HOST: 'smtp.example.com',
      SMTP_USER: 'production',
      SMTP_PASS: 'smtp-secret',
      SMTP_TOKEN: 'extra-secret',
      TELEGRAM_BOT_TOKEN: '123:real-bot-token',
      TELEGRAM_CLIENT_ID: '123',
      TELEGRAM_CLIENT_SECRET: 'real-client-secret',
      AUTH_CODE_SECRET: 'production-secret',
      APP_ORIGIN: 'https://example.com',
      TRUST_PROXY: 'true',
      PGHOST: 'foreign-server',
      PGPASSWORD: 'pg-secret',
      DOTENV_CONFIG_PATH: '/secret/.env',
      DOTENV_CONFIG_OVERRIDE: 'true',
    };
    const options = {
      source,
      databaseUrl: isolatedDatabaseUrl({
        TEST_DATABASE_URL: 'postgresql://test:test@127.0.0.1:55432/soon_test',
      }),
      origin: 'http://127.0.0.1:3002',
      smtpPort: 11025,
      mailpitUrl: localMailpitUrl(),
    };
    const env = isolatedTestEnvironment(options);
    assert.equal(env.SMTP_HOST, '127.0.0.1');
    assert.equal(env.SMTP_PORT, '11025');
    assert.equal(env.SMTP_USER, '');
    assert.equal(env.SMTP_PASS, '');
    assert.equal(env.SMTP_TOKEN, undefined);
    assert.equal(env.TELEGRAM_BOT_TOKEN, undefined);
    assert.equal(env.TELEGRAM_CLIENT_ID, undefined);
    assert.equal(env.TELEGRAM_CLIENT_SECRET, undefined);
    assert.equal(env.PGHOST, undefined);
    assert.equal(env.PGPASSWORD, undefined);
    assert.equal(env.APP_ORIGIN, options.origin);
    assert.equal(env.TRUST_PROXY, '');
    assert.equal(env.DOTENV_CONFIG_OVERRIDE, 'false');
    assert.notEqual(env.DOTENV_CONFIG_PATH, source.DOTENV_CONFIG_PATH);
    assert.equal(env.AUTH_CODE_SECRET.length >= 32, true);
    assert.notEqual(env.AUTH_CODE_SECRET, source.AUTH_CODE_SECRET);
    assert.notEqual(env.AUTH_CODE_SECRET, isolatedTestEnvironment(options).AUTH_CODE_SECRET);
    assert.equal(env.CLEANUP_ENABLED, 'false');
    assert.equal(new URL(env.DATABASE_URL).pathname, '/soon_test');
    assert.equal(isolatedTestEnvironment({ ...options, smtpPort: null }).SMTP_HOST, '');
  });
});
