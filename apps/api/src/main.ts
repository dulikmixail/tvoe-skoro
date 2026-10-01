import 'dotenv/config';
import { createApp } from './app';

async function main(): Promise<void> {
  const app = await createApp();
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  process.stdout.write(`Backend is listening on port ${port}.\n`);
}
void main().catch(() => {
  process.stderr.write('Backend startup failed. Check environment configuration, migrations and database availability.\n');
  process.exitCode = 1;
});
