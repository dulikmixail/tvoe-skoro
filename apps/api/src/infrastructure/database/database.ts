import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import type { Config } from '../config/config';
import { APP_CONFIG } from '../config/config.module';

@Injectable()
export class Database implements OnApplicationShutdown {
  readonly pool: Pool;
  constructor(@Inject(APP_CONFIG) config: Config) {
    this.pool = new Pool({
      connectionString: config.databaseUrl,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
    });
    // Pool-level errors must have a listener; messages can contain connection secrets.
    this.pool.on('error', () =>
      process.stderr.write('Database connection temporarily unavailable.\n'),
    );
  }
  async checkReadiness(): Promise<void> {
    const probe = { text: 'SELECT 1', query_timeout: 2_000 };
    await this.pool.query(probe);
  }
  async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  // This hook follows all module-destroy hooks, including the cleanup drain.
  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
