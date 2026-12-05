import { randomBytes } from 'node:crypto';

const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
const defaultDatabaseUrl = 'postgresql://soon:soon_local@127.0.0.1:55432/soon';

/**
 * Parse before opening any socket; failures never include connection strings.
 * @param {Record<string, string | undefined>} [source]
 * @returns {URL}
 */
export function isolatedDatabaseUrl(source = process.env) {
  let url;
  try {
    url = new URL(source.TEST_DATABASE_URL ?? source.DATABASE_URL ?? defaultDatabaseUrl);
  } catch {
    throw new Error('Tests require a valid local PostgreSQL URL for soon_test.');
  }
  if (!source.TEST_DATABASE_URL) url.pathname = '/soon_test';
  if (!url.port) url.port = '55432';
  // Query connection overrides can make a superficially local URL point elsewhere.
  // Only the harmless SSL mode needed by a local CI database is supported.
  const unsafeQuery = [...url.searchParams].some(
    ([key, value]) => key !== 'sslmode' || value !== 'disable',
  );
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !localHosts.has(url.hostname) ||
    url.pathname !== '/soon_test' ||
    Number(url.port) === 5432 ||
    !/^\d+$/.test(url.port) ||
    Number(url.port) < 1024 ||
    Number(url.port) > 65535 ||
    unsafeQuery ||
    url.hash
  ) {
    throw new Error(
      'Tests require only local soon_test; foreign port 5432 and connection overrides are forbidden.',
    );
  }
  return url;
}

/**
 * Direct integration entry points require explicit, matching database URLs.
 * Return the normalized URL so pg and the child API also use the guarded port.
 * @param {Record<string, string | undefined>} [source]
 * @returns {URL}
 */
export function integrationDatabaseUrl(source = process.env) {
  const database = isolatedDatabaseUrl({ TEST_DATABASE_URL: source.TEST_DATABASE_URL ?? '' });
  const apiDatabase = isolatedDatabaseUrl({ TEST_DATABASE_URL: source.DATABASE_URL ?? '' });
  if (database.href !== apiDatabase.href) {
    throw new Error('Integration tests and their API must use the same local soon_test URL.');
  }
  return database;
}

/** @param {string | number | undefined} value @param {number} fallback @param {string} name */
export function testPort(value, fallback, name) {
  const raw = value ?? String(fallback);
  if (!/^\d+$/.test(String(raw))) throw new Error(`Invalid ${name}.`);
  const port = Number(raw);
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535)
    throw new Error(`Invalid ${name}.`);
  return port;
}

/** An inbox URL must remain on loopback, including redirects checked by the runner. @param {string} [value] */
export function localMailpitUrl(value = 'http://127.0.0.1:18025') {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('TEST_MAILPIT_URL must be a local HTTP origin.');
  }
  if (
    url.protocol !== 'http:' ||
    !localHosts.has(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    !url.port ||
    Number(url.port) < 1024
  ) {
    throw new Error('TEST_MAILPIT_URL must be a local HTTP origin without credentials or a path.');
  }
  return url;
}

/** Manual E2E must explicitly target a prepared local test listener, never dev ports. */
export function localTestWebUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('TEST_WEB_URL must explicitly identify a local isolated test server.');
  }
  if (
    url.protocol !== 'http:' ||
    !localHosts.has(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    !url.port ||
    Number(url.port) < 1024 ||
    ['3000', '4200', '5432', '55432', '11025', '18025'].includes(url.port)
  ) {
    throw new Error(
      'TEST_WEB_URL must be an isolated local HTTP origin outside dev/database/mail ports.',
    );
  }
  return url;
}

/**
 * Build a child environment that cannot inherit the application's SMTP or secret.
 * @param {{source?: Record<string, string | undefined>, databaseUrl: URL, origin: string, smtpPort?: number | null, mailpitUrl?: URL | null}} options
 * @returns {Record<string, string | undefined> & {DATABASE_URL: string, AUTH_CODE_SECRET: string}}
 */
export function isolatedTestEnvironment({
  source = process.env,
  databaseUrl,
  origin,
  smtpPort = null,
  mailpitUrl = null,
}) {
  const safeDatabase = isolatedDatabaseUrl({ TEST_DATABASE_URL: databaseUrl.href });
  const env = { ...source };
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('SMTP_') ||
      key.startsWith('TELEGRAM_') ||
      key.startsWith('PG') ||
      key.startsWith('DOTENV_')
    )
      delete env[key];
  }
  return {
    ...env,
    // Reading an empty device avoids silently loading the developer's .env in child imports.
    DOTENV_CONFIG_PATH: process.platform === 'win32' ? 'NUL' : '/dev/null',
    DOTENV_CONFIG_QUIET: 'true',
    DOTENV_CONFIG_OVERRIDE: 'false',
    NODE_ENV: 'development',
    DATABASE_URL: safeDatabase.href,
    TEST_DATABASE_URL: safeDatabase.href,
    APP_ORIGIN: origin,
    TEST_ORIGIN: origin,
    TEST_WEB_URL: origin,
    TEST_API_URL: origin,
    TEST_MAILPIT_URL: mailpitUrl?.origin ?? '',
    CLEANUP_ENABLED: 'false',
    TRUST_PROXY: '',
    ROOM_TTL_HOURS: '72',
    GUEST_TTL_DAYS: '7',
    RATE_CREATE_GUEST_HOUR: '10000',
    RATE_CREATE_IP_HOUR: '10000',
    RATE_JOIN_IP_MINUTE: '10000',
    RATE_STATUS_GUEST_MINUTE: '10000',
    RATE_GUEST_IP_MINUTE: '10000',
    RATE_AUTH_REQUEST_IP_HOUR: '10000',
    RATE_AUTH_VERIFY_IP_MINUTE: '10000',
    RATE_API_IP_MINUTE: '10000',
    RATE_EXPENSIVE_IDENTITY_MINUTE: '10000',
    SMTP_HOST: smtpPort === null ? '' : '127.0.0.1',
    SMTP_PORT: String(smtpPort ?? 587),
    SMTP_SECURE: 'false',
    SMTP_REQUIRE_TLS: 'false',
    SMTP_USER: '',
    SMTP_PASS: '',
    SMTP_FROM: 'Клуб скоро <test@integration.invalid>',
    AUTH_CODE_SECRET: randomBytes(32).toString('base64url'),
  };
}
