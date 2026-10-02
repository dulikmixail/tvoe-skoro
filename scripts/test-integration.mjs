import 'dotenv/config';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Never inherit the application's database as the cleanup target.
const databaseUrl = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://soon:soon_local@localhost:55432/soon');
if (!process.env.TEST_DATABASE_URL) databaseUrl.pathname = '/soon_test';
if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol)
  || !['localhost', '127.0.0.1', '[::1]'].includes(databaseUrl.hostname)
  || databaseUrl.searchParams.has('host')
  || databaseUrl.pathname !== '/soon_test') {
  throw new Error('Integration tests require a local PostgreSQL database named soon_test.');
}
const port = Number(process.env.TEST_API_PORT ?? 3001);
if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid TEST_API_PORT.');
const env = {
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_URL: databaseUrl.href,
  TEST_DATABASE_URL: databaseUrl.href,
  TEST_API_URL: `http://127.0.0.1:${port}`,
  PORT: String(port),
  APP_ORIGIN: process.env.TEST_ORIGIN ?? 'http://localhost:4200',
  TEST_ORIGIN: process.env.TEST_ORIGIN ?? 'http://localhost:4200',
  CLEANUP_ENABLED: 'false',
  RATE_CREATE_GUEST_HOUR: '10000',
  RATE_CREATE_IP_HOUR: '10000',
  RATE_JOIN_IP_MINUTE: '10000',
  RATE_STATUS_GUEST_MINUTE: '10000',
  RATE_GUEST_IP_MINUTE: '10000',
  // Never inherit real SMTP credentials or deliver integration codes outside the isolated local sink.
  SMTP_HOST: '',
  SMTP_PORT: '587',
  SMTP_SECURE: 'false',
  SMTP_REQUIRE_TLS: 'false',
  SMTP_USER: '',
  SMTP_PASS: '',
  SMTP_FROM: 'Клуб скоро <test@integration.invalid>',
  AUTH_CODE_SECRET: 'isolated-integration-test-secret-with-at-least-32-characters',
};
const cwd = fileURLToPath(new URL('..', import.meta.url));

async function run(args) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
  if (code !== 0) throw new Error(`Test command failed with exit code ${code}.`);
}

try {
  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.href, connectionTimeoutMillis: 5000 });
  try {
    await admin.connect();
    const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', ['soon_test']);
    if (!existing.rowCount) {
      await admin.query('CREATE DATABASE soon_test');
      process.stdout.write('Created isolated database soon_test.\n');
    }
  } finally {
    await admin.end();
  }
  await run(['node_modules/typescript/bin/tsc', '-p', 'apps/api/tsconfig.json']);
  await run(['dist/apps/api/src/migrate.js']);
  await run(['--import', 'tsx', '--test', '--test-concurrency=1', 'tests/integration/api.test.ts', 'tests/integration/accounts.test.ts']);
} catch (error) {
  // Connection errors can contain credentials; report only a safe actionable summary.
  process.stderr.write(`Integration tests failed${error?.code ? ` (${error.code})` : ''}. Ensure the local database is running and TEST_API_PORT is free. See test output above.\n`);
  process.exitCode = 1;
}
