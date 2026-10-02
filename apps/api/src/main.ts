import 'dotenv/config';
import { createApp } from './app';
import { APP_CONFIG } from './infrastructure/config/config.module';
import type { Config } from './infrastructure/config/config';

async function main(): Promise<void> {
  const app = await createApp();
  try {
    app.enableShutdownHooks();
    const port = app.get<Config>(APP_CONFIG).port;
    await app.listen(port, '0.0.0.0');
    process.stdout.write(`Backend is listening on port ${port}.\n`);
  } catch (error) {
    await app.close();
    throw error;
  }
}
void main().catch(() => {
  process.stderr.write(
    'Backend startup failed. Check environment configuration, migrations and database availability.\n',
  );
  process.exitCode = 1;
});
