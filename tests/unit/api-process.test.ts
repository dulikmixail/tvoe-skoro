import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isolatedTestEnvironment } from '../../scripts/lib/test-environment.mjs';

interface StopProbeResult {
  signals: string[];
  signalsBeforeDeadline?: string[];
  stopMs: number;
  idleMs: number;
  elapsedMs: number;
}

function probe(mode: 'graceful' | 'force'): StopProbeResult {
  const child = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      fileURLToPath(new URL('../support/api-process-stop-probe.mjs', import.meta.url)),
      mode,
    ],
    {
      cwd: fileURLToPath(new URL('../../', import.meta.url)),
      env: isolatedTestEnvironment({
        source: { PATH: process.env.PATH },
        databaseUrl: new URL('postgresql://unused:unused@127.0.0.1:55432/soon_test'),
        origin: 'http://127.0.0.1:3001',
      }),
      encoding: 'utf8',
      timeout: 15_000,
    },
  );
  assert.equal(child.error, undefined, 'The isolated shutdown probe must finish.');
  assert.equal(child.status, 0, 'The shutdown probe must exit successfully.');
  const result = JSON.parse(child.stdout) as StopProbeResult;
  assert.ok(
    result.elapsedMs < 2_000,
    `Node stayed alive after shutdown: stop ${result.stopMs} ms, idle ${result.idleMs} ms.`,
  );
  return result;
}

it('stops its API once and lets Node exit without a lingering shutdown timer', () => {
  assert.deepEqual(probe('graceful').signals, ['SIGTERM']);
});

it('waits for the shutdown deadline before force-killing an API that ignores SIGTERM', () => {
  const result = probe('force');
  assert.deepEqual(result.signalsBeforeDeadline, ['SIGTERM']);
  assert.deepEqual(result.signals, ['SIGTERM', 'SIGKILL']);
});
