import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Database } from './database';
import type { Config } from '../config/config';
import { APP_CONFIG } from '../config/config.module';

@Injectable()
export class CleanupService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private inFlight?: Promise<void>;
  private stopping = false;
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: Config,
  ) {}
  run(): Promise<void> {
    if (this.stopping) return Promise.resolve();
    if (this.inFlight) return this.inFlight;
    const operation = this.database
      .transaction(async (client) => {
        await client.query('DELETE FROM sessions WHERE expires_at <= now()');
        await client.query('DELETE FROM guests WHERE expires_at <= now()');
        await client.query('DELETE FROM account_sessions WHERE expires_at <= now()');
        await client.query('DELETE FROM telegram_login_proofs WHERE expires_at <= now()');
        await client.query(
          "DELETE FROM email_challenges WHERE created_at <= now() - interval '1 day'",
        );
        await client.query(
          'DELETE FROM personal_answers WHERE deleted_at IS NOT NULL AND room_expires_at <= now()',
        );
      })
      .finally(() => {
        this.inFlight = undefined;
      });
    this.inFlight = operation;
    return operation;
  }
  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.cleanupEnabled) return;
    await this.run();
    this.timer = setInterval(() => {
      void this.run().catch(() =>
        process.stderr.write(
          'Expired-data cleanup failed; it will retry on the next scheduled run.\n',
        ),
      );
    }, this.config.cleanupIntervalMs);
    this.timer.unref();
  }
  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.inFlight?.catch(() => undefined);
  }
}
