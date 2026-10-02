import { argumentsFor, createBackup, pruneBackups } from './lib/database-backups.mjs';

try {
  const args = argumentsFor(process.argv.slice(2), [
    '--compose',
    '--env-file',
    '--directory',
    '--prune',
    '--retain-days',
  ]);
  const days = Number(args['--retain-days'] ?? 7);
  if (!Number.isSafeInteger(days) || days < 1 || days > 365)
    throw new Error('Retention must be an integer between 1 and 365 days.');
  const file = await createBackup({
    composeFile: args['--compose'],
    envFile: args['--env-file'],
    directory: args['--directory'],
  });
  process.stdout.write(`Backup created: ${file}\n`);
  if (args['--prune'])
    process.stdout.write(
      `Expired project backups removed: ${await pruneBackups(args['--directory'], days)}\n`,
    );
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Backup failed.'}\n`);
  process.exitCode = 1;
}
