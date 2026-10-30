import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import { Pool, type PoolClient } from 'pg';
import { migrate } from '../../apps/api/src/migrate';

const lock = 'SELECT pg_advisory_lock(726301910)';
const unlock = 'SELECT pg_advisory_unlock(726301910)';
const migration = 'SELECT 42;';

async function fixture(context: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'soon-migrate-unit-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const failures = new Map<string, unknown>();
  const calls: string[] = [];
  const applied = new Map<string, string>();
  const fail = (operation: string): void => {
    if (failures.has(operation)) throw failures.get(operation);
  };
  const client = {
    query: async (sql: string, values?: string[]) => {
      calls.push(sql);
      fail(sql);
      if (sql.startsWith('SELECT checksum')) {
        const checksum = applied.get(values![0]);
        return { rows: checksum === undefined ? [] : [{ checksum }] };
      }
      if (sql.startsWith('INSERT INTO schema_migrations')) applied.set(values![0], values![1]);
      return { rows: [] };
    },
    release: (discard: boolean = false) => {
      calls.push(`release:${discard}`);
      fail('release');
    },
  } as unknown as PoolClient;
  context.mock.method(Pool.prototype, 'connect', async () => {
    calls.push('connect');
    fail('connect');
    return client;
  });
  context.mock.method(Pool.prototype, 'end', async () => {
    calls.push('end');
    fail('end');
  });
  const run = () => migrate('postgresql://unused:unused@localhost/soon_test', directory);
  const addMigration = () => writeFile(join(directory, '001-unit.sql'), migration);
  return { directory, failures, calls, applied, run, addMigration };
}

describe('migration lifecycle and failure cleanup', () => {
  it('applies a migration once, records its checksum and releases resources on repeated runs', async (context) => {
    const test = await fixture(context);
    await test.addMigration();
    await test.run();
    await test.run();
    assert.equal(test.calls.filter((call) => call === migration).length, 1);
    assert.equal(
      test.applied.get('001-unit.sql'),
      createHash('sha256').update(migration).digest('hex'),
    );
    assert.equal(test.calls.filter((call) => call === unlock).length, 2);
    assert.equal(test.calls.filter((call) => call === 'release:false').length, 2);
    assert.equal(test.calls.filter((call) => call === 'end').length, 2);
  });

  it('ends the pool when acquiring a connection fails', async (context) => {
    const test = await fixture(context);
    const original = new Error('connect failed');
    test.failures.set('connect', original);
    await assert.rejects(test.run(), (error) => error === original);
    assert.deepEqual(test.calls, ['connect', 'end']);
  });

  it('discards a connection after an unacknowledged lock and always ends the pool', async (context) => {
    const test = await fixture(context);
    const original = new Error('lock failed');
    test.failures.set(lock, original);
    await assert.rejects(test.run(), (error) => error === original);
    assert.deepEqual(test.calls, ['connect', lock, 'release:true', 'end']);
  });

  it('rolls back failed migration work, unlocks and closes the pool', async (context) => {
    const test = await fixture(context);
    await test.addMigration();
    const original = new Error('migration failed');
    test.failures.set(migration, original);
    await assert.rejects(test.run(), (error) => error === original);
    assert.deepEqual(test.calls.slice(-4), ['ROLLBACK', unlock, 'release:false', 'end']);
  });

  it('preserves the migration error and discards the connection when rollback fails', async (context) => {
    const test = await fixture(context);
    await test.addMigration();
    const original = new Error('migration failed');
    test.failures.set(migration, original);
    test.failures.set('ROLLBACK', new Error('rollback failed'));
    await assert.rejects(test.run(), (error) => error === original);
    assert.equal(test.calls.includes(unlock), false);
    assert.deepEqual(test.calls.slice(-3), ['ROLLBACK', 'release:true', 'end']);
  });

  it('reports an unlock failure, discards the client and still ends the pool', async (context) => {
    const test = await fixture(context);
    const original = new Error('unlock failed');
    test.failures.set(unlock, original);
    await assert.rejects(test.run(), (error) => error === original);
    assert.deepEqual(test.calls.slice(-3), [unlock, 'release:true', 'end']);
  });

  it('keeps the original migration error when unlock, release and pool shutdown also fail', async (context) => {
    const test = await fixture(context);
    await test.addMigration();
    const original = new Error('migration failed');
    test.failures.set(migration, original);
    test.failures.set(unlock, new Error('unlock failed'));
    test.failures.set('release', new Error('release failed'));
    test.failures.set('end', new Error('pool shutdown failed'));
    await assert.rejects(test.run(), (error) => error === original);
    assert.deepEqual(test.calls.slice(-4), ['ROLLBACK', unlock, 'release:true', 'end']);
  });

  it('ends the pool and preserves a release failure when shutdown also fails', async (context) => {
    const test = await fixture(context);
    const original = new Error('release failed');
    test.failures.set('release', original);
    test.failures.set('end', new Error('pool shutdown failed'));
    await assert.rejects(test.run(), (error) => error === original);
    assert.deepEqual(test.calls.slice(-3), [unlock, 'release:false', 'end']);
  });

  it('reports pool shutdown failure after otherwise successful migration cleanup', async (context) => {
    const test = await fixture(context);
    const original = new Error('pool shutdown failed');
    test.failures.set('end', original);
    await assert.rejects(test.run(), (error) => error === original);
    assert.deepEqual(test.calls.slice(-3), [unlock, 'release:false', 'end']);
  });

  it('rejects modified migration checksums without starting a transaction', async (context) => {
    const test = await fixture(context);
    await test.addMigration();
    test.applied.set('001-unit.sql', 'different checksum');
    await assert.rejects(test.run(), /An already-applied migration has changed/);
    assert.equal(test.calls.includes('BEGIN'), false);
    assert.deepEqual(test.calls.slice(-3), [unlock, 'release:false', 'end']);
  });
});
