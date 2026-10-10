import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { docker, repositoryRoot } from './lib/database-backups.mjs';
import { caddyImage } from './lib/container-images.mjs';

const identity = randomBytes(6).toString('hex');
const workspace = resolve(repositoryRoot, `.local/proxy-check-${identity}`);
const envFile = resolve(workspace, 'private.env');
let id;
let operationError;
try {
  await mkdir(workspace, { recursive: true, mode: 0o700 });
  await writeFile(
    envFile,
    `DOMAIN=example.invalid\nAPP_IMAGE=tvoe-skoro:config-check\nPOSTGRES_PASSWORD=${randomBytes(32).toString('hex')}\nAPP_DATABASE_PASSWORD=${randomBytes(32).toString('hex')}\n`,
    { mode: 0o600 },
  );
  await docker(['compose', '--env-file', envFile, '-f', 'compose.prod.yaml', 'config', '--quiet']);
  id = (
    await docker([
      'run',
      '-d',
      '--name',
      `tvoe-skoro-proxy-check-${identity}`,
      '--label',
      'org.tvoe-skoro.component=proxy-check',
      '--network',
      'none',
      '--env',
      'DOMAIN=:8080',
      '--mount',
      `type=bind,src=${resolve(repositoryRoot, 'deploy/Caddyfile')},dst=/etc/caddy/Caddyfile,readonly`,
      caddyImage,
    ])
  ).output.trim();
  assert.match(id, /^[0-9a-f]{64}$/);
  await docker([
    'exec',
    id,
    'caddy',
    'validate',
    '--config',
    '/etc/caddy/Caddyfile',
    '--adapter',
    'caddyfile',
  ]);
  // Force a proxy error without opening a host port or contacting external hosts.
  const sentinel = `private-check-${identity}`;
  let proxyError = false;
  for (let attempt = 0; attempt < 10; attempt++) {
    await docker(
      [
        'exec',
        id,
        'wget',
        '-qO-',
        '--header',
        `Cookie: private_cookie=${sentinel}`,
        `http://127.0.0.1:8080/join/${sentinel}?private=${sentinel}`,
      ],
      { allowFailure: true },
    );
    const logs = (await docker(['logs', id], { captureStderr: true })).output;
    assert.ok(!logs.includes(sentinel), 'Proxy logs must not expose invitation URL or Cookie.');
    if (
      logs.split('\n').some((line) => {
        try {
          return JSON.parse(line).status === 502;
        } catch {
          return false;
        }
      })
    ) {
      proxyError = true;
      break;
    }
    await new Promise((resolvePause) => setTimeout(resolvePause, 200));
  }
  assert.ok(proxyError, 'The test must exercise a real logged 502, not just an idle server.');
  process.stdout.write(
    'Production Compose and Caddy config are valid; a real local proxy 502 did not log the invitation URL or Cookie. No public ports or HTTPS were used.\n',
  );
} catch (error) {
  operationError = error;
} finally {
  if (id && /^[0-9a-f]{64}$/.test(id)) {
    try {
      const labels = JSON.parse(
        (await docker(['inspect', '--format', '{{json .Config.Labels}}', id])).output,
      );
      assert.equal(labels['org.tvoe-skoro.component'], 'proxy-check');
      await docker(['rm', '-f', '-v', id]);
    } catch (error) {
      operationError ??= error;
    }
  }
  await rm(workspace, { recursive: true, force: true });
}
if (operationError) {
  process.stderr.write(
    `Proxy check failed: ${operationError instanceof Error ? operationError.message : 'unknown error'}\n`,
  );
  process.exitCode = 1;
}
