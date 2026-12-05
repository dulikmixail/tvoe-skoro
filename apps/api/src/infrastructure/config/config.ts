export interface Config {
  databaseUrl: string;
  appOrigin: string;
  port: number;
  development: boolean;
  cookieName: '__Host-soon_guest' | 'soon_guest_dev';
  accountCookieName: '__Host-soon_account' | 'soon_account_dev';
  authCookieName: '__Host-soon_auth' | 'soon_auth_dev';
  authCodeSecret: string;
  telegramBotToken?: string;
  telegramOidc?: { clientId: string; clientSecret: string };
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    requireTLS: boolean;
    user: string;
    pass: string;
    from: string;
  };
  roomLifetimeHours: number;
  guestLifetimeDays: number;
  cleanupEnabled: boolean;
  cleanupIntervalMs: number;
  databaseStatementTimeoutMs: number;
  databaseLockTimeoutMs: number;
  databaseIdleTransactionTimeoutMs: number;
  trustProxy: false | string[] | 'northflank';
  staticDirectory: string;
  limits: {
    apiPerIpMinute: number;
    expensivePerIdentityMinute: number;
    createPerGuestHour: number;
    createPerIpHour: number;
    joinPerIpMinute: number;
    statusPerGuestMinute: number;
    guestPerIpMinute: number;
    authRequestPerIpHour: number;
    authVerifyPerIpMinute: number;
  };
}
import { randomBytes } from 'node:crypto';
const developmentSecret = randomBytes(32).toString('base64url');
function positive(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`Invalid configuration: ${name}`);
  return value;
}
export function loadConfig(overrides: Partial<Config> = {}): Config {
  const development = process.env.NODE_ENV === 'development';
  const appOrigin = process.env.APP_ORIGIN ?? 'http://localhost:4200';
  const databaseUrl = process.env.DATABASE_URL ?? '';
  const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN || undefined;
  const telegramClientId = process.env.TELEGRAM_CLIENT_ID || '';
  const telegramClientSecret = process.env.TELEGRAM_CLIENT_SECRET || '';
  if (Boolean(telegramClientId) !== Boolean(telegramClientSecret))
    throw new Error('TELEGRAM_CLIENT_ID and TELEGRAM_CLIENT_SECRET must be set together');
  const trustProxy = process.env.TRUST_PROXY?.trim();
  const trustedProxyAddresses = trustProxy
    ?.split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const config: Config = {
    databaseUrl,
    appOrigin,
    port: positive('PORT', 3000),
    development,
    cookieName: development ? 'soon_guest_dev' : '__Host-soon_guest',
    accountCookieName: development ? 'soon_account_dev' : '__Host-soon_account',
    authCookieName: development ? 'soon_auth_dev' : '__Host-soon_auth',
    authCodeSecret: process.env.AUTH_CODE_SECRET || '',
    telegramBotToken,
    telegramOidc: telegramClientId
      ? { clientId: telegramClientId, clientSecret: telegramClientSecret }
      : undefined,
    smtp: {
      host: process.env.SMTP_HOST ?? '',
      port: positive('SMTP_PORT', 587),
      secure:
        process.env.SMTP_SECURE === 'true' ||
        (process.env.SMTP_SECURE === undefined && process.env.SMTP_PORT === '465'),
      requireTLS:
        process.env.SMTP_REQUIRE_TLS === undefined
          ? !development
          : process.env.SMTP_REQUIRE_TLS === 'true',
      user: process.env.SMTP_USER ?? '',
      pass: process.env.SMTP_PASS ?? '',
      from: process.env.SMTP_FROM ?? '',
    },
    roomLifetimeHours: positive('ROOM_TTL_HOURS', 72),
    guestLifetimeDays: positive('GUEST_TTL_DAYS', 7),
    cleanupEnabled: process.env.CLEANUP_ENABLED !== 'false',
    cleanupIntervalMs: positive('CLEANUP_INTERVAL_MS', 60 * 60 * 1000),
    databaseStatementTimeoutMs: positive('DB_STATEMENT_TIMEOUT_MS', 10_000),
    databaseLockTimeoutMs: positive('DB_LOCK_TIMEOUT_MS', 3_000),
    databaseIdleTransactionTimeoutMs: positive('DB_IDLE_TRANSACTION_TIMEOUT_MS', 15_000),
    trustProxy: trustProxy === 'northflank' ? trustProxy : trustedProxyAddresses || false,
    staticDirectory: process.env.STATIC_DIR ?? 'dist/web/browser',
    limits: {
      apiPerIpMinute: positive('RATE_API_IP_MINUTE', 300),
      expensivePerIdentityMinute: positive('RATE_EXPENSIVE_IDENTITY_MINUTE', 60),
      createPerGuestHour: positive('RATE_CREATE_GUEST_HOUR', 10),
      createPerIpHour: positive('RATE_CREATE_IP_HOUR', 60),
      joinPerIpMinute: positive('RATE_JOIN_IP_MINUTE', 30),
      statusPerGuestMinute: positive('RATE_STATUS_GUEST_MINUTE', 60),
      guestPerIpMinute: positive('RATE_GUEST_IP_MINUTE', 60),
      authRequestPerIpHour: positive('RATE_AUTH_REQUEST_IP_HOUR', 20),
      authVerifyPerIpMinute: positive('RATE_AUTH_VERIFY_IP_MINUTE', 30),
    },
    ...overrides,
  };
  if (!config.databaseUrl) throw new Error('DATABASE_URL is required');
  const origin = new URL(config.appOrigin);
  if (origin.origin !== config.appOrigin || !['http:', 'https:'].includes(origin.protocol))
    throw new Error('APP_ORIGIN must be an origin without a trailing slash');
  if (!config.development && origin.protocol !== 'https:')
    throw new Error(
      'Production APP_ORIGIN requires HTTPS; local HTTP requires NODE_ENV=development',
    );
  if (config.guestLifetimeDays * 24 < config.roomLifetimeHours)
    throw new Error('GUEST_TTL_DAYS must cover ROOM_TTL_HOURS');
  if (config.cleanupIntervalMs > 60 * 60 * 1000)
    throw new Error('CLEANUP_INTERVAL_MS cannot exceed one hour');
  // Security policy must not be accidentally weakened through an inconsistent override.
  config.cookieName = config.development ? 'soon_guest_dev' : '__Host-soon_guest';
  config.accountCookieName = config.development ? 'soon_account_dev' : '__Host-soon_account';
  config.authCookieName = config.development ? 'soon_auth_dev' : '__Host-soon_auth';
  if (!config.authCodeSecret && config.development) config.authCodeSecret = developmentSecret;
  if (!config.development && config.authCodeSecret.length < 32)
    throw new Error('Production AUTH_CODE_SECRET must contain at least 32 characters');
  if (config.telegramBotToken && !/^\d+:[A-Za-z0-9_-]+$/.test(config.telegramBotToken))
    throw new Error('Invalid configuration: TELEGRAM_BOT_TOKEN');
  if (
    config.telegramOidc &&
    (!/^\d+$/.test(config.telegramOidc.clientId) || !config.telegramOidc.clientSecret)
  )
    throw new Error('Invalid Telegram Login credentials');
  for (const timeout of [
    config.databaseStatementTimeoutMs,
    config.databaseLockTimeoutMs,
    config.databaseIdleTransactionTimeoutMs,
  ]) {
    if (!Number.isSafeInteger(timeout) || timeout <= 0)
      throw new Error('Database timeouts must be positive integers');
  }
  if (config.databaseLockTimeoutMs >= config.databaseStatementTimeoutMs)
    throw new Error('DB_LOCK_TIMEOUT_MS must be less than DB_STATEMENT_TIMEOUT_MS');
  if (config.smtp.port > 65535) throw new Error('SMTP_PORT must not exceed 65535');
  for (const name of ['SMTP_SECURE', 'SMTP_REQUIRE_TLS']) {
    if (process.env[name] !== undefined && !['true', 'false'].includes(process.env[name]!))
      throw new Error(`Invalid configuration: ${name}`);
  }
  if (Boolean(config.smtp.user) !== Boolean(config.smtp.pass))
    throw new Error('SMTP_USER and SMTP_PASS must be set together');
  if (config.smtp.host) {
    if (!config.smtp.from || /[\r\n]/.test(config.smtp.from))
      throw new Error('SMTP_FROM is required and cannot contain line breaks');
    if (config.authCodeSecret.length < 32)
      throw new Error('AUTH_CODE_SECRET must contain at least 32 characters');
    if (!config.development && !config.smtp.secure && !config.smtp.requireTLS)
      throw new Error('Production SMTP requires TLS');
  }
  return config;
}
