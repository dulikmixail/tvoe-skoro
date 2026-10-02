import { argumentsFor, withRestoreCheck } from './lib/database-backups.mjs';

try {
  const args = argumentsFor(process.argv.slice(2), ['--backup', '--image']);
  if (!args['--backup']) throw new Error('--backup is required. See docs/DEPLOYMENT.md.');
  const result = await withRestoreCheck(args['--backup'], undefined, args['--image']);
  process.stdout.write(
    `Restore check passed in a new isolated soon_test database; migration checksums: ${result.migrations}; archive bytes: ${result.bytes}. Temporary container and volume removed.\n`,
  );
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Restore check failed.'}\n`);
  process.exitCode = 1;
}
