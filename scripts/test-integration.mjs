import 'dotenv/config';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { isolatedDatabaseUrl, isolatedTestEnvironment, testPort } from './lib/test-environment.mjs';

// Never inherit the application's database as the cleanup target.
const databaseUrl = isolatedDatabaseUrl();
const port = testPort(process.env.TEST_API_PORT, 3001, 'TEST_API_PORT');
const origin = process.env.TEST_ORIGIN ?? 'http://localhost:4200';
const env = {
  ...isolatedTestEnvironment({ databaseUrl, origin }),
  TEST_API_URL: `http://127.0.0.1:${port}`,
  PORT: String(port),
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
    const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      'soon_test',
    ]);
    if (!existing.rowCount) {
      await admin.query('CREATE DATABASE soon_test');
      process.stdout.write('Created isolated database soon_test.\n');
    }
  } finally {
    await admin.end();
  }
  await run(['node_modules/typescript/bin/tsc', '-p', 'apps/api/tsconfig.json']);
  await run(['dist/apps/api/src/migrate.js']);
  await run([
    '--import',
    'tsx',
    '--test',
    '--test-concurrency=1',
    'tests/integration/api.test.ts',
    'tests/integration/accounts.test.ts',
  ]);
} catch (error) {
  // Connection errors can contain credentials; report only a safe actionable summary.
  process.stderr.write(
    `Integration tests failed${error?.code ? ` (${error.code})` : ''}. Ensure the local database is running and TEST_API_PORT is free. See test output above.\n`,
  );
  process.exitCode = 1;
}
