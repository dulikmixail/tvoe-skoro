export interface Config {
  databaseUrl: string;
  appOrigin: string;
  port: number;
  development: boolean;
  cookieName: '__Host-soon_guest' | 'soon_guest_dev';
  roomLifetimeHours: number;
  guestLifetimeDays: number;
  cleanupEnabled: boolean;
  cleanupIntervalMs: number;
  trustProxy: false | string[];
  staticDirectory: string;
  limits: {
    createPerGuestHour: number;
    createPerIpHour: number;
    joinPerIpMinute: number;
    statusPerGuestMinute: number;
    guestPerIpMinute: number;
  };
}
function positive(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`Invalid configuration: ${name}`);
  return value;
}
export function loadConfig(overrides: Partial<Config> = {}): Config {
  const development = process.env.NODE_ENV === 'development';
  const appOrigin = process.env.APP_ORIGIN ?? 'http://localhost:4200';
  const databaseUrl = process.env.DATABASE_URL ?? '';
  const config: Config = {
    databaseUrl,
    appOrigin,
    port: positive('PORT', 3000),
    development,
    cookieName: development ? 'soon_guest_dev' : '__Host-soon_guest',
    roomLifetimeHours: positive('ROOM_TTL_HOURS', 72),
    guestLifetimeDays: positive('GUEST_TTL_DAYS', 7),
    cleanupEnabled: process.env.CLEANUP_ENABLED !== 'false',
    cleanupIntervalMs: positive('CLEANUP_INTERVAL_MS', 60 * 60 * 1000),
    trustProxy: process.env.TRUST_PROXY ? process.env.TRUST_PROXY.split(',').map(value => value.trim()).filter(Boolean) : false,
    staticDirectory: process.env.STATIC_DIR ?? 'dist/web/browser',
    limits: {
      createPerGuestHour: positive('RATE_CREATE_GUEST_HOUR', 10),
      createPerIpHour: positive('RATE_CREATE_IP_HOUR', 60),
      joinPerIpMinute: positive('RATE_JOIN_IP_MINUTE', 30),
      statusPerGuestMinute: positive('RATE_STATUS_GUEST_MINUTE', 60),
      guestPerIpMinute: positive('RATE_GUEST_IP_MINUTE', 60),
    },
    ...overrides,
  };
  if (!config.databaseUrl) throw new Error('DATABASE_URL is required');
  const origin = new URL(config.appOrigin);
  if (origin.origin !== config.appOrigin || !['http:', 'https:'].includes(origin.protocol)) throw new Error('APP_ORIGIN must be an origin without a trailing slash');
  if (!config.development && origin.protocol !== 'https:') throw new Error('Production APP_ORIGIN requires HTTPS; local HTTP requires NODE_ENV=development');
  if (config.guestLifetimeDays * 24 < config.roomLifetimeHours) throw new Error('GUEST_TTL_DAYS must cover ROOM_TTL_HOURS');
  if (config.cleanupIntervalMs > 60 * 60 * 1000) throw new Error('CLEANUP_INTERVAL_MS cannot exceed one hour');
  // Security policy must not be accidentally weakened through an inconsistent override.
  config.cookieName = config.development ? 'soon_guest_dev' : '__Host-soon_guest';
  return config;
}
