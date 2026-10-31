import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import pg from 'pg';

// Exercise real entry points in a fresh process. Every I/O boundary is replaced
// before importing them, so even an unguarded URL cannot reach a database or API.
const calls = { pool: 0, socket: 0, server: 0, spawn: 0, fetch: 0 };
const boundary = new Error('Stopped at the mocked I/O boundary.');
let databasePort;
let childDatabaseMatches;
let dotenvOverride;
let dotenvConfigOverride;
pg.Pool = class {
  constructor(options) {
    calls.pool++;
    databasePort = new URL(options.connectionString).port;
    throw boundary;
  }
};
net.Socket.prototype.connect = () => {
  calls.socket++;
  throw boundary;
};
net.Server.prototype.listen = () => {
  calls.server++;
  throw boundary;
};
net.createServer = () => {
  calls.server++;
  return {
    once() {},
    listen(_port, _host, ready) {
      ready();
    },
    close(closed) {
      closed();
    },
  };
};
childProcess.spawn = (_command, _args, options) => {
  calls.spawn++;
  const database = options.env.DATABASE_URL;
  databasePort = new URL(database).port;
  childDatabaseMatches = database === options.env.TEST_DATABASE_URL;
  dotenvOverride = options.env.DOTENV_OVERRIDE;
  dotenvConfigOverride = options.env.DOTENV_CONFIG_OVERRIDE;
  throw boundary;
};
globalThis.fetch = async () => {
  calls.fetch++;
  throw boundary;
};
syncBuiltinESMExports();

try {
  const entry = process.argv[2];
  if (entry === 'api-process') {
    const { TestApiProcess } = await import('./api-process.ts');
    await new TestApiProcess().start();
  } else {
    await import(`../integration/${entry}.test.ts`);
  }
  throw new Error('The probe did not reach an expected boundary.');
} catch (error) {
  const message = error instanceof Error ? error.message : '';
  process.stdout.write(
    JSON.stringify({
      calls,
      rejected: error !== boundary,
      mentionsTestDatabase: message.includes('soon_test'),
      credentialLeak: message.includes('fixture-secret'),
      databasePort,
      childDatabaseMatches,
      dotenvOverride,
      dotenvConfigOverride,
    }),
  );
}
// Integration modules must never register/run their tests after this probe.
process.exit(0);
