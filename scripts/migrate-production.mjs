import { migrate } from '../dist/apps/api/src/migrate.js';
import { configureRuntimeRole, runtimeRoleConfiguration } from './lib/runtime-role.mjs';

try {
  // Validate before opening a connection or changing schema.
  const configuration = runtimeRoleConfiguration(
    process.env.DATABASE_URL,
    process.env.APP_DATABASE_PASSWORD,
    process.env.MIGRATION_DATABASE_USER,
  );
  await migrate(configuration.databaseUrl);
  await configureRuntimeRole(configuration);
  process.stdout.write('Migrations and restricted application database role are ready.\n');
} catch {
  // Driver errors can include connection strings, SQL and secrets.
  process.stderr.write(
    'Production migration/runtime role setup failed. Check private configuration, migration checksums and database access.\n',
  );
  process.exitCode = 1;
}
