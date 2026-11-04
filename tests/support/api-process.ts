import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { integrationDatabaseUrl } from '../../scripts/lib/test-environment.mjs';

/** Owns only the isolated API process created for this test run. */
export class TestApiProcess {
  private child?: ChildProcess;
  private exited?: Promise<void>;

  async start(): Promise<void> {
    if (this.child) throw new Error('Test API is already running.');
    const databaseUrl = integrationDatabaseUrl().href;
    const url = new URL(process.env.TEST_API_URL!);
    // Fail without touching an existing service when the requested port is occupied.
    const probe = createServer();
    await new Promise<void>((resolve, reject) => {
      probe.once('error', reject);
      probe.listen(Number(url.port), '0.0.0.0', () =>
        probe.close((error) => (error ? reject(error) : resolve())),
      );
    });
    let output = '';
    const child = spawn(process.execPath, ['dist/apps/api/src/main.js'], {
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        TEST_DATABASE_URL: databaseUrl,
        DOTENV_OVERRIDE: 'false',
        DOTENV_CONFIG_OVERRIDE: 'false',
        PORT: url.port,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    child.stdout?.on('data', (chunk) => {
      output = (output + chunk.toString()).slice(-4000);
    });
    child.stderr?.on('data', (chunk) => {
      output = (output + chunk.toString()).slice(-4000);
    });
    let spawnError: Error | undefined;
    child.on('error', (error) => {
      spawnError = error;
    });
    this.exited = new Promise((resolve) => child.once('exit', () => resolve()));
    for (let attempt = 0; attempt < 100; attempt++) {
      if (spawnError || child.exitCode !== null || child.signalCode !== null)
        throw new Error(`Isolated API failed to start. ${output}`);
      try {
        const response = await fetch(new URL('/api/health', url), {
          signal: AbortSignal.timeout(500),
        });
        if (response.ok) return;
      } catch {
        /* Wait until this process is ready. */
      }
      await delay(100);
    }
    throw new Error(`Isolated API did not become healthy. ${output}`);
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      // A fast exit must cancel the timeout so it cannot keep the test process alive.
      const stopTimeout = new AbortController();
      const exited = await Promise.race([
        this.exited!.then(() => true),
        delay(5000, undefined, { signal: stopTimeout.signal }).then(() => false),
      ]).finally(() => stopTimeout.abort());
      if (!exited) {
        child.kill('SIGKILL');
        await this.exited;
      }
    }
    this.child = undefined;
    this.exited = undefined;
  }
}
