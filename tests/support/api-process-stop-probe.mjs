import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { mock } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';

// Exercise the real start/stop lifecycle without network or API subprocesses.
// Graceful mode observes natural Node exit; forced shutdown uses a controlled clock.
const child = new EventEmitter();
child.exitCode = null;
child.signalCode = null;
child.stdout = new EventEmitter();
child.stderr = new EventEmitter();
const signals = [];
const force = process.argv[2] === 'force';
child.kill = (signal) => {
  signals.push(signal);
  if (force && signal === 'SIGTERM') return true;
  queueMicrotask(() => {
    child.exitCode = 0;
    child.emit('exit', 0, null);
  });
  return true;
};
childProcess.spawn = () => child;
net.createServer = () => ({
  once() {},
  listen(_port, _host, ready) {
    ready();
  },
  close(closed) {
    closed();
  },
});
net.Socket.prototype.connect = net.Server.prototype.listen = () => {
  throw new Error('The shutdown probe must not open network connections.');
};
globalThis.fetch = async () => ({ ok: true });
if (force) mock.timers.enable({ apis: ['setTimeout'] });
syncBuiltinESMExports();

const { TestApiProcess } = await import('./api-process.ts');
const api = new TestApiProcess();
await api.start();
const started = performance.now();
const stopping = api.stop();
let signalsBeforeDeadline;
if (force) {
  mock.timers.tick(4999);
  // Drain Promise.race reactions before observing the deadline boundary.
  await nextTurn();
  signalsBeforeDeadline = [...signals];
  mock.timers.tick(1);
}
await stopping;
await api.stop();
if (force) mock.timers.reset();
const stopped = performance.now();
process.once('beforeExit', () => {
  const idleMs = performance.now() - stopped;
  process.stdout.write(
    JSON.stringify({
      signals,
      signalsBeforeDeadline,
      stopMs: stopped - started,
      idleMs,
      elapsedMs: stopped - started + idleMs,
    }),
  );
});
