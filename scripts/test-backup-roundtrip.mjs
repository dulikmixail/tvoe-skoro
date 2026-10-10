import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isPostgresImage, postgresImage } from './lib/container-images.mjs';
import {
  composeSource,
  createBackup,
  docker,
  pruneBackups,
  repositoryRoot,
  safeDirectory,
  verifiedBackup,
  withRestoreCheck,
} from './lib/database-backups.mjs';

const identity = randomBytes(6).toString('hex');
const project = `tvoe-skoro-backup-check-${identity}`;
const workspace = resolve(repositoryRoot, `.local/backup-check-${identity}`);
const directory = resolve(repositoryRoot, `.local/backups/roundtrip-${identity}`);
const composeFile = resolve(workspace, 'compose.json');
const envFile = resolve(workspace, 'private.env');
const image = process.env.BACKUP_TEST_POSTGRES_IMAGE ?? postgresImage;
if (!isPostgresImage(image))
  throw new Error('BACKUP_TEST_POSTGRES_IMAGE must be an official PostgreSQL 17 Alpine image.');
const compose = ['compose', '--env-file', envFile, '-f', composeFile];
let started = false;

try {
  await mkdir(workspace, { recursive: true, mode: 0o700 });
  await writeFile(envFile, `POSTGRES_PASSWORD=${randomBytes(32).toString('hex')}\n`, {
    flag: 'wx',
    mode: 0o600,
  });
  await writeFile(
    composeFile,
    JSON.stringify({
      name: project,
      services: {
        db: {
          image,
          labels: { 'org.tvoe-skoro.component': 'database' },
          environment: {
            POSTGRES_USER: 'soon',
            POSTGRES_DB: 'soon_test',
            POSTGRES_PASSWORD: '${POSTGRES_PASSWORD:?Required}',
          },
          network_mode: 'none',
          healthcheck: {
            test: ['CMD-SHELL', 'pg_isready -h 127.0.0.1 -U soon -d soon_test'],
            interval: '1s',
            timeout: '2s',
            retries: 60,
          },
        },
      },
    }),
    { flag: 'wx', mode: 0o600 },
  );
  started = true;
  await docker([...compose, 'up', '-d', '--wait'], { timeout: 90_000 });
  const source = await composeSource({ composeFile, envFile });
  assert.equal(source.database, 'soon_test');
  const sql = [
    'CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());',
  ];
  for (const name of (await readdir(resolve(repositoryRoot, 'migrations')))
    .filter((name) => /^\d+.*\.sql$/.test(name))
    .sort()) {
    const migration = await readFile(resolve(repositoryRoot, 'migrations', name), 'utf8');
    sql.push(
      migration,
      `INSERT INTO schema_migrations(name, checksum) VALUES ('${name}', '${createHash('sha256').update(migration).digest('hex')}');`,
    );
  }
  const guest = randomUUID(),
    room = randomUUID(),
    participant = randomUUID(),
    account = randomUUID();
  const answers = JSON.stringify(
    Array.from({ length: 5 }, (_, index) => ({
      questionId: `fixture_${index}`,
      minMinutes: index,
      maxMinutes: index + 5,
    })),
  );
  const questions = JSON.stringify(
    Array.from({ length: 5 }, (_, index) => ({
      id: `fixture_${index}`,
      text: 'Тест резервной копии',
    })),
  );
  sql.push(`
    INSERT INTO guests(id, token_hash, expires_at) VALUES ('${guest}', '${randomBytes(32).toString('hex')}', now() + interval '7 days');
    INSERT INTO sessions(id, question_set_version, invite_token, expires_at) VALUES ('${room}', 'time-ru-v1', '${randomBytes(32).toString('hex')}', now() + interval '72 hours');
    INSERT INTO accounts(id, email) VALUES ('${account}', 'backup-fixture@example.test');
    INSERT INTO participants(id, session_id, guest_id, slot, submitted_at, answers, account_id) VALUES ('${participant}', '${room}', '${guest}', 1, now(), '${answers}'::jsonb, '${account}');
    INSERT INTO account_sessions(id, account_id, token_hash, expires_at) VALUES ('${randomUUID()}', '${account}', '${randomBytes(32).toString('hex')}', now() + interval '30 days');
    INSERT INTO email_challenges(id, email, browser_hash, code_hash, expires_at) VALUES ('${randomUUID()}', 'backup-fixture@example.test', '${randomBytes(32).toString('hex')}', '${randomBytes(32).toString('hex')}', now() + interval '10 minutes');
    INSERT INTO personal_answers(id, account_id, source_session_id, source_participant_id, question_set_version, questions, answers, completed_at, room_expires_at) VALUES ('${randomUUID()}', '${account}', '${room}', '${participant}', 'time-ru-v1', '${questions}'::jsonb, '${answers}'::jsonb, now(), now() + interval '72 hours');
  `);
  await source.execute(['psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'soon', '-d', 'soon_test'], {
    input: Readable.from(sql.join('\n')),
  });
  const fingerprintQuery = `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`;
  const tableNames = (
    await source.execute([
      'psql',
      '-X',
      '-U',
      'soon',
      '-d',
      'soon_test',
      '-At',
      '-c',
      fingerprintQuery,
    ])
  ).output
    .trim()
    .split('\n');
  assert.ok(tableNames.length >= 8 && tableNames.every((name) => /^[a-z_]+$/.test(name)));
  const fingerprints = async (execute) => {
    const results = [];
    for (const table of tableNames) {
      const order = table === 'schema_migrations' ? 'name' : 'id';
      const result = await execute([
        'psql',
        '-X',
        '-v',
        'ON_ERROR_STOP=1',
        '-U',
        'soon',
        '-d',
        'soon_test',
        '-At',
        '-c',
        `SELECT md5(coalesce(json_agg(to_jsonb(t) ORDER BY t.${order})::text, '[]')) FROM ${table} t`,
      ]);
      results.push(result.output.trim());
    }
    return results;
  };
  const before = await fingerprints(source.execute);
  const file = await createBackup({ composeFile, envFile, directory });
  await withRestoreCheck(
    file,
    async (execute) => {
      assert.deepEqual(
        await fingerprints(execute),
        before,
        'Restored table contents must match source data.',
      );
      const immutable = await execute(
        [
          'psql',
          '-X',
          '-v',
          'ON_ERROR_STOP=1',
          '-U',
          'soon',
          '-d',
          'soon_test',
          '-c',
          `UPDATE participants SET answers='[1,2,3,4,5]'::jsonb WHERE id='${participant}'`,
        ],
        { allowFailure: true },
      );
      assert.notEqual(
        immutable.code,
        0,
        'Restored immutable-answer trigger must still reject changes.',
      );
    },
    image,
  );
  const { metadata } = await verifiedBackup(file);
  const oldFile = resolve(
    directory,
    `soon-20000101T000000Z-${randomBytes(6).toString('hex')}.dump`,
  );
  await copyFile(file, oldFile);
  await writeFile(
    `${oldFile}.json`,
    JSON.stringify({ ...metadata, createdAt: '2000-01-01T00:00:00Z' }),
    { mode: 0o600 },
  );
  await writeFile(resolve(directory, 'unrelated.txt'), 'keep', { mode: 0o600 });
  assert.equal(await pruneBackups(directory, 7), 1);
  assert.equal(await readFile(resolve(directory, 'unrelated.txt'), 'utf8'), 'keep');
  await verifiedBackup(file);
  const damaged = await readFile(file);
  damaged[damaged.length - 1] ^= 1;
  await writeFile(file, damaged, { mode: 0o600 });
  await assert.rejects(verifiedBackup(file), /checksum mismatch/);
  await assert.rejects(withRestoreCheck(file, undefined, image), /checksum mismatch/);
  await assert.rejects(safeDirectory(resolve(repositoryRoot, '.local')), /Backup directory must/);
  process.stdout.write(
    `Backup roundtrip passed: ${tableNames.length} tables match; migrations, trigger, retention boundary and corrupt-archive refusal checked in isolated soon_test containers.\n`,
  );
} catch (error) {
  process.stderr.write(
    `Backup roundtrip failed: ${error instanceof Error ? error.message : 'unknown error'}\n`,
  );
  process.exitCode = 1;
} finally {
  if (started) await docker([...compose, 'down', '--volumes']);
  await rm(workspace, { recursive: true, force: true });
  // These exact paths were uniquely created by this check; never prune a shared directory.
  await rm(directory, { recursive: true, force: true });
}
