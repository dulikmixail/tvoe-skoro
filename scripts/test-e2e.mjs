import 'dotenv/config';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  isolatedDatabaseUrl,
  isolatedTestEnvironment,
  localMailpitUrl,
  localTestWebUrl,
  testPort,
} from './lib/test-environment.mjs';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const children = new Set();
const interruption = new AbortController();
let stage = 'configuration';

function spawnNode(args, env, stdio = 'inherit') {
  interruption.signal.throwIfAborted();
  const child = spawn(process.execPath, args, { cwd, env, stdio });
  children.add(child);
  let spawnFailed = false;
  child.once('error', () => {
    spawnFailed = true;
  });
  const exited = new Promise((resolveExit) =>
    child.once('close', (code, signal) => {
      children.delete(child);
      resolveExit(spawnFailed ? 1 : (code ?? (signal ? 1 : 0)));
    }),
  );
  return { child, exited };
}

async function stopChild(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const closed = new Promise((resolveClose) => child.once('close', resolveClose));
  child.kill('SIGTERM');
  const graceful = await Promise.race([
    closed.then(() => true),
    delay(5000, false, { ref: false }),
  ]);
  if (!graceful && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await closed;
  }
}

function interrupt(signal) {
  if (interruption.signal.aborted) return;
  process.exitCode = signal === 'SIGINT' ? 130 : 143;
  interruption.abort();
  for (const child of children) void stopChild(child);
}
const onInterrupt = () => interrupt('SIGINT');
const onTerminate = () => interrupt('SIGTERM');
process.once('SIGINT', onInterrupt);
process.once('SIGTERM', onTerminate);

async function runNode(args, env, timeoutMs = 120000) {
  const { child, exited } = spawnNode(args, env);
  try {
    const code = await Promise.race([
      exited,
      delay(timeoutMs, undefined, { ref: false, signal: interruption.signal }).then(() => {
        throw new Error('Managed command timed out.');
      }),
    ]);
    interruption.signal.throwIfAborted();
    if (code !== 0) throw new Error('Managed command failed.');
  } finally {
    await stopChild(child);
  }
}

async function requireFreePort(port) {
  const probe = createServer();
  await new Promise((resolveProbe, reject) => {
    probe.once('error', () =>
      reject(new Error('The requested E2E port is occupied or unavailable.')),
    );
    probe.listen(port, '0.0.0.0', () =>
      probe.close((error) => (error ? reject(new Error('Port probe failed.')) : resolveProbe())),
    );
  });
}

async function ensureTestDatabase(databaseUrl) {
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
}

async function requireMailpit(mailpitUrl, smtpPort) {
  const response = await fetch(new URL('/api/v1/info', mailpitUrl), {
    signal: AbortSignal.timeout(3000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Local Mailpit is unavailable.');
  const info = await response.json();
  if (typeof info.Version !== 'string' || typeof info.Messages !== 'number')
    throw new Error('The inbox must be Mailpit.');
  // A configured relay can send captured mail externally, so fail closed before tests.
  const configResponse = await fetch(new URL('/api/v1/webui', mailpitUrl), {
    signal: AbortSignal.timeout(3000),
    redirect: 'error',
  });
  if (!configResponse.ok || (await configResponse.json()).MessageRelay?.Enabled !== false)
    throw new Error('Mailpit must have SMTP relaying disabled.');
  await new Promise((resolveGreeting, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port: smtpPort });
    let greeting = '';
    const finish = (valid) => {
      socket.destroy();
      if (valid) resolveGreeting();
      else reject(new Error('The local SMTP listener must be Mailpit.'));
    };
    socket.setTimeout(12000, () => finish(false));
    socket.once('error', () => finish(false));
    socket.on('data', (chunk) => {
      greeting += chunk.toString();
      if (greeting.length > 1024) finish(false);
      else if (greeting.includes('\n')) finish(/^220[^\r\n]*\bMailpit\b/.test(greeting));
    });
    socket.once('end', () => finish(false));
  });
}

async function startApi(env, port) {
  const { child, exited } = spawnNode(['dist/apps/api/src/main.js'], env, [
    'ignore',
    'pipe',
    'pipe',
  ]);
  let listening = false;
  let output = '';
  child.stdout.on('data', (chunk) => {
    output = (output + chunk.toString()).slice(-1024);
    listening ||= output.includes(`Backend is listening on port ${port}.`);
  });
  child.stderr.resume(); // Drain safely without exposing connection errors or secrets.
  let closed = false;
  void exited.then(() => {
    closed = true;
  });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    interruption.signal.throwIfAborted();
    if (closed) throw new Error('The isolated API failed to start.');
    // Only probe after this exact child confirms that it owns the listener.
    if (listening) {
      try {
        const response = await fetch(`${env.TEST_API_URL}/api/health`, {
          signal: AbortSignal.timeout(500),
          redirect: 'error',
        });
        if (response.ok && (await response.json()).status === 'ok') return;
      } catch {
        /* Readiness is bounded by the deadline. */
      }
    }
    await delay(100, undefined, { signal: interruption.signal });
  }
  throw new Error('The isolated API did not become healthy.');
}

try {
  const databaseUrl = isolatedDatabaseUrl();
  const port = testPort(process.env.TEST_E2E_PORT, 3002, 'TEST_E2E_PORT');
  localTestWebUrl(`http://127.0.0.1:${port}`);
  const smtpPort = testPort(process.env.TEST_SMTP_PORT, 11025, 'TEST_SMTP_PORT');
  const mailpitUrl = localMailpitUrl(process.env.TEST_MAILPIT_URL);
  const env = {
    ...isolatedTestEnvironment({
      databaseUrl,
      origin: `http://127.0.0.1:${port}`,
      smtpPort,
      mailpitUrl,
    }),
    PORT: String(port),
    STATIC_DIR: resolve(cwd, 'dist/web/browser'),
    // Synthetic credentials for local Playwright fixtures.
    TELEGRAM_BOT_TOKEN: `100:${randomBytes(32).toString('base64url')}`,
    TELEGRAM_CLIENT_ID: '100',
    TELEGRAM_CLIENT_SECRET: randomBytes(32).toString('base64url'),
  };
  stage = 'built API, SPA and Playwright';
  for (const file of [
    'dist/apps/api/src/main.js',
    'dist/apps/api/src/migrate.js',
    'dist/web/browser/index.html',
    'node_modules/@playwright/test/cli.js',
  ]) {
    await access(resolve(cwd, file));
  }
  stage = 'free E2E port';
  await requireFreePort(port);
  stage = 'local Mailpit without SMTP relay';
  await requireMailpit(mailpitUrl, smtpPort);
  stage = 'isolated soon_test database';
  interruption.signal.throwIfAborted();
  await ensureTestDatabase(databaseUrl);
  stage = 'soon_test migrations';
  await runNode(['dist/apps/api/src/migrate.js'], env);
  stage = 'isolated API readiness';
  await startApi(env, port);
  process.stdout.write(
    'Isolated E2E API and SPA are ready; mail is captured only in local Mailpit.\n',
  );
  stage = 'Playwright scenarios';
  await runNode(
    ['node_modules/@playwright/test/cli.js', 'test', ...process.argv.slice(2)],
    env,
    600000,
  );
} catch {
  if (!interruption.signal.aborted) {
    // Never print error objects: URL/driver failures may include credentials.
    process.stderr.write(
      `E2E failed at ${stage}. Build first, start the local DB/Mailpit, and check the TEST settings.\n`,
    );
    process.exitCode = 1;
  }
} finally {
  await Promise.all([...children].map((child) => stopChild(child)));
  process.removeListener('SIGINT', onInterrupt);
  process.removeListener('SIGTERM', onTerminate);
}
