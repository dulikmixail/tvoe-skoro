import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { isPostgresImage, postgresImage } from './container-images.mjs';

export const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const backupRoot = resolve(repositoryRoot, '.local/backups');
const marker = 'tvoe-skoro-backups-v1\n';
const filePattern = /^soon-\d{8}T\d{6}Z-[0-9a-f]{12}\.dump$/;

export function argumentsFor(argv, allowed) {
  const values = {};
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (!allowed.includes(key) || values[key] !== undefined)
      throw new Error('Unknown or repeated argument. See docs/DEPLOYMENT.md.');
    if (key === '--prune') values[key] = true;
    else {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error('An argument value is missing.');
      values[key] = value;
    }
  }
  return values;
}

// No shell and no forwarding stderr: database/Compose errors may contain secrets.
export function docker(
  args,
  {
    input,
    output,
    environment,
    allowFailure = false,
    captureStderr = false,
    timeout = 120_000,
  } = {},
) {
  return new Promise((resolveResult, reject) => {
    const child = spawn('docker', args, {
      cwd: repositoryRoot,
      env: environment ? { ...process.env, ...environment } : process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const chunks = [];
    let size = 0;
    let streamPromise;
    let failure;
    const timer = setTimeout(() => {
      failure = new Error('Docker operation timed out.');
      child.kill('SIGTERM');
    }, timeout);
    timer.unref();
    child.on('error', () => {
      failure = new Error('Cannot start Docker. Check installation and daemon access.');
    });
    const collect = (chunk) => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) {
        failure = new Error('Unexpectedly large Docker response.');
        child.kill('SIGTERM');
      } else chunks.push(chunk);
    };
    // Only private test-container log checks opt in; this buffer is never printed.
    if (captureStderr) child.stderr.on('data', collect);
    else child.stderr.resume();
    if (output)
      streamPromise = pipeline(child.stdout, output).catch(() => {
        failure = new Error('Cannot write backup.');
        child.kill('SIGTERM');
      });
    else child.stdout.on('data', collect);
    if (input)
      pipeline(input, child.stdin).catch(() => {
        failure ??= new Error('Cannot read the backup archive.');
        child.kill('SIGTERM');
      });
    else child.stdin.end();
    child.on('close', async (code) => {
      clearTimeout(timer);
      if (streamPromise) await streamPromise;
      if (failure) reject(failure);
      else if (code !== 0 && !allowFailure)
        reject(
          new Error(
            'Docker/database operation failed. Check daemon access, configuration and disk space; raw errors were suppressed.',
          ),
        );
      else resolveResult({ code, output: Buffer.concat(chunks).toString('utf8') });
    });
  });
}

export async function safeDirectory(directory = backupRoot) {
  const selected = resolve(repositoryRoot, directory);
  const rel = relative(backupRoot, selected);
  if (rel.startsWith(`..${sep}`) || rel === '..' || rel.startsWith(sep))
    throw new Error('Backup directory must be .local/backups or one of its children.');
  // Resolve each existing ancestor first: do not follow a symlink outside .local.
  let current = selected;
  while (current !== repositoryRoot) {
    try {
      if ((await lstat(current)).isSymbolicLink())
        throw new Error('Symlink backup directories are not allowed.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    current = dirname(current);
  }
  await mkdir(selected, { recursive: true, mode: 0o700 });
  await chmod(selected, 0o700);
  const markerPath = resolve(selected, '.tvoe-skoro-backups');
  try {
    if (
      (await lstat(markerPath)).isSymbolicLink() ||
      (await readFile(markerPath, 'utf8')) !== marker
    )
      throw new Error('Unrecognized backup directory marker.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if ((await readdir(selected)).length)
      throw new Error('Refusing to claim a nonempty directory without the project marker.', {
        cause: error,
      });
    await writeFile(markerPath, marker, { flag: 'wx', mode: 0o600 });
  }
  return await realpath(selected);
}

async function checksum(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function verifiedBackup(path) {
  const file = resolve(repositoryRoot, path);
  if (!filePattern.test(file.slice(file.lastIndexOf(sep) + 1)))
    throw new Error('Unrecognized project backup filename.');
  const directory = await safeDirectory(dirname(file));
  if (resolve(directory, file.slice(file.lastIndexOf(sep) + 1)) !== file)
    throw new Error('Backup path must be canonical.');
  const info = await lstat(file);
  const metadataInfo = await lstat(`${file}.json`);
  if (
    !info.isFile() ||
    info.isSymbolicLink() ||
    !metadataInfo.isFile() ||
    metadataInfo.isSymbolicLink()
  )
    throw new Error('Backup and manifest must be regular files.');
  const metadata = JSON.parse(await readFile(`${file}.json`, 'utf8'));
  if (
    metadata.project !== 'tvoe-skoro' ||
    metadata.format !== 1 ||
    metadata.postgresMajor !== 17 ||
    !['soon', 'soon_test'].includes(metadata.database) ||
    metadata.bytes !== info.size ||
    !Number.isFinite(Date.parse(metadata.createdAt)) ||
    !/^[0-9a-f]{64}$/.test(metadata.sha256) ||
    !Array.isArray(metadata.migrations) ||
    metadata.migrations.some(
      (row) => !/^\d+[^/\\]*\.sql$/.test(row.name) || !/^[0-9a-f]{64}$/.test(row.checksum),
    )
  ) {
    throw new Error('Invalid project backup manifest.');
  }
  if ((await checksum(file)) !== metadata.sha256)
    throw new Error('Backup checksum mismatch; restore is refused.');
  return { file, metadata };
}

export async function composeSource({
  composeFile = 'compose.prod.yaml',
  envFile = '.local/production.env',
} = {}) {
  const environmentFile = resolve(repositoryRoot, envFile);
  const environmentInfo = await lstat(environmentFile);
  if (!environmentInfo.isFile() || environmentInfo.isSymbolicLink() || environmentInfo.mode & 0o077)
    throw new Error('Environment file must be a regular private file (chmod 600).');
  const base = [
    'compose',
    '--env-file',
    environmentFile,
    '-f',
    resolve(repositoryRoot, composeFile),
  ];
  const id = (await docker([...base, 'ps', '-q', 'db'])).output.trim();
  if (!/^[0-9a-f]{12,64}$/.test(id))
    throw new Error('Exactly one running project database is required.');
  const labels = JSON.parse(
    (await docker(['inspect', '--format', '{{json .Config.Labels}}', id])).output,
  );
  const project = labels['com.docker.compose.project'];
  const testProject = /^tvoe-skoro-backup-check-[a-z0-9]{12}$/.test(project ?? '');
  if (
    labels['org.tvoe-skoro.component'] !== 'database' ||
    labels['com.docker.compose.service'] !== 'db' ||
    (project !== 'tvoe-skoro-production' && !testProject)
  )
    throw new Error('Refusing a container that does not belong to the expected project.');
  const database = testProject ? 'soon_test' : 'soon';
  const execute = (command, options) => docker(['exec', '-i', id, ...command], options);
  const identity = await execute([
    'psql',
    '-X',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    'soon',
    '-d',
    database,
    '-At',
    '-c',
    'SELECT current_database()',
  ]);
  if (identity.output.trim() !== database)
    throw new Error('Database identity does not match the project.');
  const version = (
    await execute([
      'psql',
      '-X',
      '-U',
      'soon',
      '-d',
      database,
      '-At',
      '-c',
      'SHOW server_version_num',
    ])
  ).output.trim();
  if (!/^17\d{4}$/.test(version)) throw new Error('These backup scripts require PostgreSQL 17.');
  return { database, execute };
}

export async function createBackup(options = {}) {
  const directory = await safeDirectory(options.directory);
  const { database, execute } = await composeSource(options);
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const file = resolve(directory, `soon-${stamp}-${randomBytes(6).toString('hex')}.dump`);
  const temporary = `${file}.partial`;
  try {
    await execute(
      [
        'pg_dump',
        '--format=custom',
        '--no-acl',
        '--username=soon',
        `--dbname=${database}`,
        '--lock-wait-timeout=30s',
      ],
      {
        output: createWriteStream(temporary, { flags: 'wx', mode: 0o600 }),
        timeout: 600_000,
      },
    );
    await execute(['pg_restore', '--list'], { input: createReadStream(temporary) });
    const migrationResult = await execute([
      'psql',
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'soon',
      '-d',
      database,
      '-At',
      '-c',
      "SELECT coalesce(json_agg(row_to_json(m) ORDER BY m.name), '[]'::json)::text FROM (SELECT name, checksum FROM schema_migrations) m",
    ]);
    const metadata = {
      project: 'tvoe-skoro',
      format: 1,
      postgresMajor: 17,
      database,
      createdAt: new Date().toISOString(),
      bytes: (await stat(temporary)).size,
      sha256: await checksum(temporary),
      migrations: JSON.parse(migrationResult.output),
    };
    await rename(temporary, file);
    await writeFile(`${file}.json`, `${JSON.stringify(metadata, null, 2)}\n`, {
      flag: 'wx',
      mode: 0o600,
    });
    await verifiedBackup(file);
    return file;
  } catch (error) {
    await rm(temporary, { force: true });
    // Incomplete pairs cannot be restored and never count as valid backups.
    await rm(file, { force: true });
    await rm(`${file}.json`, { force: true });
    throw error;
  }
}

export async function pruneBackups(directory, days, now = Date.now()) {
  if (!Number.isSafeInteger(days) || days < 1 || days > 365)
    throw new Error('Retention must be an integer between 1 and 365 days.');
  const target = await safeDirectory(directory);
  let removed = 0;
  for (const name of await readdir(target)) {
    if (!filePattern.test(name)) continue;
    let verified;
    try {
      verified = await verifiedBackup(resolve(target, name));
    } catch {
      continue;
    } // An unrelated or damaged file is never automatically deleted.
    if (Date.parse(verified.metadata.createdAt) >= now - days * 86_400_000) continue;
    await rm(verified.file);
    await rm(`${verified.file}.json`);
    removed++;
  }
  return removed;
}

export async function withRestoreCheck(file, verify = async () => {}, image = postgresImage) {
  if (!isPostgresImage(image))
    throw new Error('Restore check requires an official PostgreSQL 17 Alpine image.');
  const { file: archive, metadata } = await verifiedBackup(file);
  const name = `tvoe-skoro-restore-check-${randomUUID()}`;
  let id;
  let result;
  let operationError;
  try {
    id = (
      await docker(
        [
          'run',
          '-d',
          '--name',
          name,
          '--label',
          'org.tvoe-skoro.component=restore-check',
          '--network',
          'none',
          '--env',
          'POSTGRES_USER=soon',
          '--env',
          'POSTGRES_DB=soon_test',
          '--env',
          'POSTGRES_PASSWORD',
          image,
        ],
        { environment: { POSTGRES_PASSWORD: randomBytes(32).toString('hex') } },
      )
    ).output.trim();
    if (!/^[0-9a-f]{64}$/.test(id))
      throw new Error('Cannot identify the new isolated restore container.');
    const execute = (command, options) => docker(['exec', '-i', id, ...command], options);
    const deadline = Date.now() + 60_000;
    while (
      (await execute(['pg_isready', '-U', 'soon', '-d', 'soon_test'], { allowFailure: true }))
        .code !== 0
    ) {
      if (Date.now() > deadline) throw new Error('Isolated PostgreSQL did not become ready.');
      await new Promise((resolvePause) => setTimeout(resolvePause, 500));
    }
    await execute(
      [
        'pg_restore',
        '--exit-on-error',
        '--single-transaction',
        '--no-owner',
        '--no-acl',
        '--username=soon',
        '--dbname=soon_test',
      ],
      { input: createReadStream(archive), timeout: 600_000 },
    );
    const migrationResult = await execute([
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
      "SELECT coalesce(json_agg(row_to_json(m) ORDER BY m.name), '[]'::json)::text FROM (SELECT name, checksum FROM schema_migrations) m",
    ]);
    if (JSON.stringify(JSON.parse(migrationResult.output)) !== JSON.stringify(metadata.migrations))
      throw new Error('Restored migration checksums differ from the backup manifest.');
    const invalidConstraints = await execute([
      'psql',
      '-X',
      '-U',
      'soon',
      '-d',
      'soon_test',
      '-At',
      '-c',
      'SELECT count(*) FROM pg_constraint WHERE NOT convalidated',
    ]);
    if (invalidConstraints.output.trim() !== '0')
      throw new Error('Restored database has unvalidated constraints.');
    await verify(execute);
    result = { migrations: metadata.migrations.length, bytes: metadata.bytes };
  } catch (error) {
    operationError = error;
  }
  if (id && /^[0-9a-f]{64}$/.test(id)) {
    try {
      const labels = JSON.parse(
        (await docker(['inspect', '--format', '{{json .Config.Labels}}', id])).output,
      );
      if (labels['org.tvoe-skoro.component'] !== 'restore-check')
        throw new Error('Refusing to remove a container without the restore-check label.');
      await docker(['rm', '-f', '-v', id]);
    } catch (error) {
      operationError ??= error;
    }
  }
  if (operationError) throw operationError;
  return result;
}
