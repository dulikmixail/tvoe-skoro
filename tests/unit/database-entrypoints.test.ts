import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isolatedTestEnvironment } from '../../scripts/lib/test-environment.mjs';

const safeUrl = 'postgresql://test:fixture-secret@127.0.0.1:55432/soon_test';
const probe = fileURLToPath(new URL('../support/database-entrypoint-probe.mjs', import.meta.url));
const cwd = fileURLToPath(new URL('../../', import.meta.url));
type Entry = 'api' | 'accounts' | 'api-process';
interface ProbeResult {
  calls: { pool: number; socket: number; server: number; spawn: number; fetch: number };
  rejected: boolean;
  mentionsTestDatabase: boolean;
  credentialLeak: boolean;
  databasePort?: string;
  childDatabaseMatches?: boolean;
  dotenvOverride?: string;
  dotenvConfigOverride?: string;
}

function run(entry: Entry, overrides: Record<string, string | undefined>): ProbeResult {
  const env = isolatedTestEnvironment({
    source: { PATH: process.env.PATH },
    databaseUrl: new URL(safeUrl),
    origin: 'http://127.0.0.1:3001',
  });
  const child = spawnSync(process.execPath, ['--import', 'tsx', probe, entry], {
    cwd,
    env: { ...env, ...overrides },
    encoding: 'utf8',
    timeout: 15_000,
  });
  // Never echo a child's logs: malformed URL errors may contain credentials.
  assert.equal(child.error, undefined, 'The isolated entry-point probe must finish.');
  assert.equal(child.status, 0, 'The isolated entry-point probe must exit successfully.');
  const result = JSON.parse(child.stdout) as ProbeResult;
  assert.equal(result.credentialLeak, false, 'Validation errors must not expose credentials.');
  return result;
}

for (const entry of ['api', 'accounts', 'api-process'] as const) {
  describe(`${entry}: isolated database entry point`, () => {
    it('rejects missing, unsafe or mismatching database settings before any I/O boundary', () => {
      const forbidden = [
        { TEST_DATABASE_URL: undefined },
        { DATABASE_URL: undefined },
        { DATABASE_URL: safeUrl.replace('55432', '55433') },
        { DATABASE_URL: safeUrl.replace('127.0.0.1', 'example.com') },
        ...[
          safeUrl.replace('/soon_test', '/soon'),
          safeUrl.replace('127.0.0.1', 'example.com'),
          safeUrl.replace('55432', '5432'),
          `${safeUrl}?port=5432`,
          'malformed-fixture-secret',
        ].map((url) => ({ TEST_DATABASE_URL: url, DATABASE_URL: url })),
      ];
      for (const settings of forbidden) {
        const result = run(entry, settings);
        assert.deepEqual(result.calls, { pool: 0, socket: 0, server: 0, spawn: 0, fetch: 0 });
        assert.equal(result.rejected, true);
        assert.equal(result.mentionsTestDatabase, true);
      }
    });

    it('accepts explicit loopback test databases and passes a normalized port to consumers', () => {
      for (const url of [
        safeUrl.replace(':55432', ''),
        safeUrl.replace('55432', '55433'),
        safeUrl.replace('127.0.0.1', '[::1]'),
      ]) {
        const result = run(entry, {
          TEST_DATABASE_URL: url,
          DATABASE_URL: url,
          DOTENV_OVERRIDE: entry === 'api-process' ? 'true' : 'false',
          DOTENV_CONFIG_OVERRIDE: entry === 'api-process' ? 'true' : 'false',
        });
        assert.equal(result.rejected, false);
        assert.deepEqual(
          result.calls,
          entry === 'api-process'
            ? { pool: 0, socket: 0, server: 1, spawn: 1, fetch: 0 }
            : { pool: 1, socket: 0, server: 0, spawn: 0, fetch: 0 },
        );
        assert.equal(result.databasePort, new URL(url).port || '55432');
        if (entry === 'api-process') {
          assert.equal(result.childDatabaseMatches, true);
          assert.equal(result.dotenvOverride, 'false');
          assert.equal(result.dotenvConfigOverride, 'false');
        }
      }
    });
  });
}
