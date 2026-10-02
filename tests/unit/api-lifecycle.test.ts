import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../../apps/api/src/app';
import { ApiError } from '../../apps/api/src/common/http/errors';
import { AuthService } from '../../apps/api/src/features/auth/auth.service';
import { GuestService } from '../../apps/api/src/features/guest/guest.service';
import { HealthController } from '../../apps/api/src/features/health/health.controller';
import { loadConfig } from '../../apps/api/src/infrastructure/config/config';
import { APP_CONFIG } from '../../apps/api/src/infrastructure/config/config.module';
import { CleanupService } from '../../apps/api/src/infrastructure/database/cleanup.service';
import { Database } from '../../apps/api/src/infrastructure/database/database';
import type { Config } from '../../apps/api/src/infrastructure/config/config';

// These tests exercise the real Nest container without connecting to PostgreSQL,
// binding HTTP ports, sending mail or enabling the expired-data cleanup job.
function testConfig(appOrigin = 'http://localhost:4200'): Config {
  return loadConfig({
    databaseUrl: 'postgresql://unused:unused@localhost/soon_test',
    development: true,
    appOrigin,
    cleanupEnabled: false,
    smtp: { host: '', port: 587, secure: false, requireTLS: false, user: '', pass: '', from: '' },
  });
}

describe('API application lifecycle', () => {
  it('resolves feature dependencies under tsx and isolates per-application configuration and pools', async () => {
    const first = await createApp({ config: testConfig('http://localhost:4200') });
    const second = await createApp({ config: testConfig('http://localhost:4201') });
    try {
      assert.equal(first.get<Config>(APP_CONFIG).appOrigin, 'http://localhost:4200');
      assert.equal(second.get<Config>(APP_CONFIG).appOrigin, 'http://localhost:4201');
      assert.ok(first.get(GuestService) instanceof GuestService);
      assert.ok(first.get(AuthService) instanceof AuthService);
      assert.notEqual(first.get(Database).pool, second.get(Database).pool);
    } finally {
      await Promise.all([first.close(), second.close()]);
    }
  });

  it('checks database readiness and returns a safe unavailable error without connection details', async (context) => {
    const app = await createApp({ config: testConfig() });
    try {
      const database = app.get(Database);
      const probe = context.mock.method(database, 'checkReadiness', async () => undefined);
      const health = app.get(HealthController);
      assert.deepEqual(await health.ready(), { status: 'ok' });
      assert.equal(probe.mock.callCount(), 1);
      probe.mock.mockImplementation(async () => {
        throw new Error('Database credentials and internal address must stay private');
      });
      await assert.rejects(health.ready(), (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.getStatus(), 503);
        assert.deepEqual(error.getResponse(), {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Сервис временно недоступен.',
        });
        return true;
      });
    } finally {
      await app.close();
    }
  });

  it('drains the running cleanup once and refuses new cleanup work during shutdown', async (context) => {
    const database = new Database(testConfig());
    let complete!: () => void;
    const transaction = context.mock.method(
      database,
      'transaction',
      () =>
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
    );
    const cleanup = new CleanupService(database, testConfig());
    try {
      const first = cleanup.run();
      assert.equal(cleanup.run(), first);
      let stopped = false;
      const shutdown = cleanup.onModuleDestroy().then(() => {
        stopped = true;
      });
      await Promise.resolve();
      assert.equal(stopped, false);
      await cleanup.run();
      assert.equal(transaction.mock.callCount(), 1);
      complete();
      await first;
      await shutdown;
      assert.equal(stopped, true);
      await cleanup.run();
      assert.equal(transaction.mock.callCount(), 1);
    } finally {
      complete();
      await database.onApplicationShutdown();
    }
  });
});
