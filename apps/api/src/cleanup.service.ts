import { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Database } from './database';
import type { Config } from './config';

export class CleanupService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  constructor(private readonly database: Database, private readonly config: Config) {}
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.database.transaction(async client => {
        await client.query('DELETE FROM sessions WHERE expires_at <= now()');
        await client.query('DELETE FROM guests WHERE expires_at <= now()');
        await client.query('DELETE FROM account_sessions WHERE expires_at <= now()');
        await client.query("DELETE FROM email_challenges WHERE created_at <= now() - interval '1 day'");
        await client.query('DELETE FROM personal_answers WHERE deleted_at IS NOT NULL AND room_expires_at <= now()');
      });
    } finally { this.running = false; }
  }
  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.cleanupEnabled) return;
    await this.run();
    this.timer = setInterval(() => {
      void this.run().catch(() => process.stderr.write('Expired-data cleanup failed; it will retry on the next scheduled run.\n'));
    }, this.config.cleanupIntervalMs);
    this.timer.unref();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }
}
