import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { docker, repositoryRoot } from './lib/database-backups.mjs';
import { caddyImage, postgresImage } from './lib/container-images.mjs';

// No host ports, SMTP, production volume, external requests or reused project names.
const identity = randomBytes(6).toString('hex');
const project = `tvoe-skoro-runtime-check-${identity}`;
const workspace = resolve(repositoryRoot, `.local/runtime-check-${identity}`);
const composeFile = resolve(workspace, 'compose.json');
const envFile = resolve(workspace, 'private.env');
const image = `tvoe-skoro:runtime-check-${identity}`;
const compose = ['compose', '--env-file', envFile, '-f', composeFile];
let started = false;
let built = false;
let operationError;
let interrupted = false;
let stage = 'configuration';
const interrupt = () => {
  interrupted = true;
};
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
function active() {
  if (interrupted) throw new Error('Runtime check interrupted.');
}

const applicationProbe = `
  const assert = (await import('node:assert/strict')).default;
  const origin = 'https://runtime-check.invalid';
  const base = 'http://caddy:8080';
  const index = await fetch(base + '/', {headers: {'Accept-Encoding': 'gzip'}});
  assert.equal(index.status, 200);
  assert.equal(index.headers.get('cache-control'), 'no-store');
  const html = await index.text();
  const nonce = html.match(/ngCspNonce="([A-Za-z0-9+/]{32})"/)?.[1];
  assert.ok(nonce);
  const csp = index.headers.get('content-security-policy');
  assert.ok(csp.includes("'nonce-" + nonce + "'"));
  assert.ok(!/unsafe-inline|unsafe-eval/.test(csp));
  for (const tag of html.matchAll(/<(?:style|script)\\b[^>]*>/gi))
    assert.ok(tag[0].includes('nonce="' + nonce + '"'));
  const next = await fetch(base + '/index.html');
  assert.equal(next.headers.get('cache-control'), 'no-store');
  const nextHtml = await next.text();
  assert.notEqual(nextHtml.match(/ngCspNonce="([A-Za-z0-9+/]{32})"/)?.[1], nonce);
  const script = html.match(/src="([^" ]+\\.js)"/)?.[1];
  assert.ok(script);
  const asset = await fetch(new URL(script, base), {headers: {'Accept-Encoding': 'gzip'}});
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('content-encoding'), 'gzip');
  assert.match(asset.headers.get('cache-control'), /max-age=31536000, immutable/);
  await asset.arrayBuffer();
  const rejected = await fetch(base + '/api/guest', {method: 'POST', headers: {Origin: 'https://foreign.invalid'}});
  assert.equal(rejected.status, 403);
  const guest = await fetch(base + '/api/guest', {method: 'POST', headers: {Origin: origin}});
  assert.equal(guest.status, 204);
  const cookieHeader = guest.headers.get('set-cookie');
  assert.match(cookieHeader, /__Host-soon_guest=/);
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /Secure/);
  const cookie = cookieHeader.split(';')[0];
  const room = await fetch(base + '/api/sessions', {method: 'POST', headers: {Origin: origin, Cookie: cookie, 'Content-Type': 'application/json'}, body: '{}'});
  assert.equal(room.status, 201);
  const result = await room.json();
  assert.ok(result.sessionId);
  const state = await fetch(base + '/api/sessions/' + result.sessionId, {headers: {Cookie: cookie}});
  assert.equal(state.status, 200);
  assert.equal(state.headers.get('cache-control'), 'no-store');
  const {Pool} = await import('pg');
  const pool = new Pool({connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000});
  try {
    assert.equal(new URL(process.env.DATABASE_URL).username, 'soon_app');
    const privileges = (await pool.query("SELECT current_database() AS database, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, has_schema_privilege(current_user, 'public', 'CREATE') AS create_schema, has_table_privilege(current_user, 'schema_migrations', 'UPDATE') AS change_migrations, has_table_privilege(current_user, 'sessions', 'INSERT') AS insert_rooms FROM pg_roles WHERE rolname = current_user")).rows[0];
    assert.equal(privileges.database, 'soon_test');
    for (const key of ['rolsuper','rolcreatedb','rolcreaterole','rolreplication','rolbypassrls','create_schema','change_migrations']) assert.equal(privileges[key], false);
    assert.equal(privileges.insert_rooms, true);
    await assert.rejects(pool.query('CREATE TABLE runtime_forbidden_probe (id integer)'), error => error.code === '42501');
  } finally { await pool.end(); }
  // Caddy must replace externally supplied forwarded IPs. Rotating that header
  // must not create a fresh limit bucket for every otherwise identical client.
  let limited = false;
  for (let index = 0; index < 65; index++) {
    const probe = await fetch(base + '/api/health', {headers: {'X-Forwarded-For': '203.0.113.' + (index + 1)}});
    if (probe.status === 429) { limited = true; break; }
    assert.equal(probe.status, 200);
  }
  assert.ok(limited, 'Forwarded-IP rotation must not bypass the API limit.');
`;

try {
  await mkdir(workspace, { recursive: true, mode: 0o700 });
  const privateEnvironment =
    [
      `POSTGRES_PASSWORD=${randomBytes(32).toString('hex')}`,
      `APP_DATABASE_PASSWORD=${randomBytes(32).toString('hex')}`,
      `AUTH_CODE_SECRET=${randomBytes(32).toString('hex')}`,
    ].join('\n') + '\n';
  await writeFile(envFile, privateEnvironment + 'TRUST_PROXY=\n', { flag: 'wx', mode: 0o600 });
  const commonEnvironment = {
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://runtime-check.invalid',
    AUTH_CODE_SECRET: '${AUTH_CODE_SECRET:?Required}',
    CLEANUP_ENABLED: 'false',
    RATE_API_IP_MINUTE: '60',
    TRUST_PROXY: '${TRUST_PROXY:-}',
  };
  const component = { 'org.tvoe-skoro.component': 'runtime-check' };
  await writeFile(
    composeFile,
    JSON.stringify({
      name: project,
      services: {
        db: {
          image: postgresImage,
          labels: component,
          environment: {
            POSTGRES_USER: 'soon',
            POSTGRES_DB: 'soon_test',
            POSTGRES_PASSWORD: '${POSTGRES_PASSWORD:?Required}',
          },
          volumes: ['database:/var/lib/postgresql/data'],
          healthcheck: {
            test: ['CMD-SHELL', 'pg_isready -h 127.0.0.1 -U soon -d soon_test'],
            interval: '1s',
            timeout: '3s',
            retries: 60,
          },
        },
        migrate: {
          image,
          labels: component,
          command: ['node', 'scripts/migrate-production.mjs'],
          environment: {
            ...commonEnvironment,
            DATABASE_URL: 'postgresql://soon:${POSTGRES_PASSWORD}@db:5432/soon_test',
            APP_DATABASE_PASSWORD: '${APP_DATABASE_PASSWORD:?Required}',
          },
          healthcheck: { disable: true },
          depends_on: { db: { condition: 'service_healthy' } },
        },
        app: {
          image,
          labels: component,
          init: true,
          environment: {
            ...commonEnvironment,
            DATABASE_URL: 'postgresql://soon_app:${APP_DATABASE_PASSWORD}@db:5432/soon_test',
          },
          read_only: true,
          tmpfs: ['/tmp:size=16m,mode=1777'],
          cap_drop: ['ALL'],
          security_opt: ['no-new-privileges:true'],
          depends_on: {
            db: { condition: 'service_healthy' },
            migrate: { condition: 'service_completed_successfully' },
          },
        },
        caddy: {
          image: caddyImage,
          labels: component,
          environment: { DOMAIN: ':8080' },
          volumes: [`${resolve(repositoryRoot, 'deploy/Caddyfile')}:/etc/caddy/Caddyfile:ro`],
        },
      },
      networks: { default: { internal: true } },
      volumes: { database: {} },
    }),
    { flag: 'wx', mode: 0o600 },
  );
  active();
  stage = 'image build';
  process.stdout.write('Building the production image for an isolated soon_test runtime check.\n');
  await docker(['build', '-t', image, '.'], { timeout: 600_000 });
  built = true;
  active();
  started = true;
  stage = 'isolated database and proxy';
  await docker([...compose, 'up', '-d', '--wait', 'db', 'caddy'], { timeout: 90_000 });
  const caddyId = (await docker([...compose, 'ps', '-q', 'caddy'])).output.trim();
  assert.match(caddyId, /^[0-9a-f]{12,64}$/);
  const proxyIp = (
    await docker([
      'inspect',
      '--format',
      '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}',
      caddyId,
    ])
  ).output.trim();
  assert.match(proxyIp, /^\d{1,3}(?:\.\d{1,3}){3}$/);
  await writeFile(envFile, privateEnvironment + `TRUST_PROXY=${proxyIp}/32\n`, { mode: 0o600 });
  active();
  stage = 'migrations and restricted application';
  await docker([...compose, 'up', '-d', '--wait', 'app'], { timeout: 90_000 });
  const appId = (await docker([...compose, 'ps', '-q', 'app'])).output.trim();
  assert.match(appId, /^[0-9a-f]{12,64}$/);
  const security = JSON.parse(
    (await docker(['inspect', '--format', '{{json .HostConfig}}', appId])).output,
  );
  assert.equal(security.ReadonlyRootfs, true);
  assert.deepEqual(security.CapDrop, ['ALL']);
  assert.ok(security.SecurityOpt.includes('no-new-privileges:true'));
  assert.equal(
    (await docker(['inspect', '--format', '{{.Config.User}}', appId])).output.trim(),
    'node',
  );
  active();
  stage = 'HTTP, policy and database privilege checks';
  await docker(['exec', appId, 'node', '--input-type=module', '-e', applicationProbe]);
  stage = 'migration replay';
  await docker([...compose, 'run', '--rm', '--no-deps', 'migrate'], { timeout: 90_000 });
  const dbId = (await docker([...compose, 'ps', '-q', 'db'])).output.trim();
  assert.match(dbId, /^[0-9a-f]{12,64}$/);
  stage = 'database outage';
  await docker(['stop', dbId]);
  await docker([
    'exec',
    appId,
    'node',
    '--input-type=module',
    '-e',
    `
    const assert = (await import('node:assert/strict')).default;
    const response = await fetch('http://127.0.0.1:3000/api/ready');
    assert.equal(response.status, 503);
    const text = await response.text();
    assert.ok(!/postgres|soon_app|password|5432/.test(text));
  `,
  ]);
  process.stdout.write(
    'Production runtime passed: migrations/replay, restricted role, hardening, CSP nonces, compressed immutable assets, cookies/Origin, proxy IP limits and safe DB outage. Only isolated soon_test was used.\n',
  );
} catch (error) {
  operationError = error;
} finally {
  if (started) {
    try {
      const ids = (await docker([...compose, 'ps', '-a', '-q'])).output
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      for (const id of ids) {
        assert.match(id, /^[0-9a-f]{12,64}$/);
        const labels = JSON.parse(
          (await docker(['inspect', '--format', '{{json .Config.Labels}}', id])).output,
        );
        assert.equal(labels['com.docker.compose.project'], project);
        assert.equal(labels['org.tvoe-skoro.component'], 'runtime-check');
      }
      await docker([...compose, 'down', '--volumes', '--remove-orphans']);
    } catch (error) {
      operationError ??= error;
    }
  }
  if (built) {
    try {
      await docker(['image', 'rm', image]);
    } catch (error) {
      operationError ??= error;
    }
  }
  await rm(workspace, { recursive: true, force: true });
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', interrupt);
}
if (operationError || interrupted) {
  process.stderr.write(
    `Production runtime check failed at ${stage}. Temporary resources were cleaned up where possible; no raw configuration or driver errors were printed.\n`,
  );
  process.exitCode = interrupted ? 130 : 1;
}
