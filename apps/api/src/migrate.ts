import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool, type PoolClient } from 'pg';

export async function migrate(
  databaseUrl = process.env.DATABASE_URL,
  directory = resolve('migrations'),
): Promise<void> {
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  let client: PoolClient | undefined;
  let locked = false;
  let discard = false;
  let failure: { error: unknown } | undefined;
  try {
    client = await pool.connect();
    await client.query('SELECT pg_advisory_lock(726301910)');
    locked = true;
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())',
    );
    const files = (await readdir(directory)).filter((name) => /^\d+.*\.sql$/.test(name)).sort();
    for (const name of files) {
      const sql = await readFile(resolve(directory, name), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const existing = await client.query<{ checksum: string }>(
        'SELECT checksum FROM schema_migrations WHERE name = $1',
        [name],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].checksum !== checksum)
          throw new Error('An already-applied migration has changed');
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [
          name,
          checksum,
        ]);
        await client.query('COMMIT');
        process.stdout.write(`Applied ${name}\n`);
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          discard = true;
        }
        throw error;
      }
    }
  } catch (error) {
    failure = { error };
    // A lock request may have reached PostgreSQL even if its response was lost.
    if (!locked) discard = true;
  } finally {
    try {
      if (client) {
        try {
          // Destroying an unusable connection also releases its session-level lock.
          if (locked && !discard) await client.query('SELECT pg_advisory_unlock(726301910)');
        } catch (error) {
          discard = true;
          failure ??= { error };
        } finally {
          try {
            client.release(discard);
          } catch (error) {
            failure ??= { error };
          }
        }
      }
    } finally {
      try {
        await pool.end();
      } catch (error) {
        failure ??= { error };
      }
    }
  }
  if (failure) throw failure.error;
}
if (require.main === module) {
  void migrate().catch(() => {
    process.stderr.write(
      'Migration failed. Check DATABASE_URL, database availability and migration checksums.\n',
    );
    process.exitCode = 1;
  });
}
