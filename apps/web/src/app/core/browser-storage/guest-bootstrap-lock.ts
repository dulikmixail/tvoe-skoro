type BootstrapLocks = Pick<LockManager, 'request'>;
type BootstrapStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

const queuePrefix = 'soon:guest-bootstrap:queue:';
const leaseMilliseconds = 45000;
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 25));
let localQueue: Promise<unknown> = Promise.resolve();

interface Ticket {
  choosing: boolean;
  ticket: number;
  expiresAt: number;
}

function tickets(storage: BootstrapStorage): Array<{ key: string; value: Ticket }> {
  const found: Array<{ key: string; value: Ticket }> = [];
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
  for (const key of keys) {
    if (!key?.startsWith(queuePrefix)) continue;
    try {
      const value = JSON.parse(storage.getItem(key) ?? 'null') as Ticket | null;
      if (
        !value ||
        typeof value.choosing !== 'boolean' ||
        !Number.isSafeInteger(value.ticket) ||
        value.ticket < 0 ||
        !Number.isFinite(value.expiresAt) ||
        value.expiresAt <= Date.now()
      ) {
        storage.removeItem(key);
        continue;
      }
      found.push({ key, value });
    } catch {
      storage.removeItem(key);
    }
  }
  return found;
}

/** Lamport's bakery fallback stores queue metadata only, never browser authorization. */
async function withStorageLock<T>(
  storage: BootstrapStorage,
  operation: () => Promise<T>,
): Promise<T> {
  // getRandomValues also works on HTTP LAN pages, where randomUUID/Web Locks may be absent.
  const id = [...crypto.getRandomValues(new Uint32Array(4))]
    .map((part) => part.toString(16).padStart(8, '0'))
    .join('');
  const key = queuePrefix + id;
  const value: Ticket = { choosing: true, ticket: 0, expiresAt: Date.now() + leaseMilliseconds };
  storage.setItem(key, JSON.stringify(value));
  let renewal: ReturnType<typeof setInterval> | undefined;
  try {
    value.ticket = Math.max(0, ...tickets(storage).map((entry) => entry.value.ticket)) + 1;
    value.choosing = false;
    storage.setItem(key, JSON.stringify(value));
    renewal = setInterval(() => {
      value.expiresAt = Date.now() + leaseMilliseconds;
      try {
        storage.setItem(key, JSON.stringify(value));
      } catch {
        // An existing lease still covers the HTTP timeout; no secret is retained here.
      }
    }, 5000);
    const deadline = Date.now() + leaseMilliseconds;
    while (
      tickets(storage).some(
        (other) =>
          other.key !== key &&
          (other.value.choosing ||
            other.value.ticket < value.ticket ||
            (other.value.ticket === value.ticket && other.key < key)),
      )
    ) {
      if (Date.now() >= deadline)
        throw new Error('Другая вкладка ещё проверяет гостевой доступ. Попробуй немного позже.');
      await pause();
    }
    return await operation();
  } finally {
    if (renewal !== undefined) clearInterval(renewal);
    try {
      storage.removeItem(key);
    } catch {
      // Storage may become blocked mid-request; the metadata lease expires automatically.
    }
  }
}

export function serializeGuestBootstrap<T>(
  operation: () => Promise<T>,
  environment: { locks?: BootstrapLocks; storage?: BootstrapStorage } = {
    locks: typeof navigator === 'undefined' ? undefined : navigator.locks,
  },
): Promise<T> {
  if (environment.locks) {
    let started = false;
    return environment.locks
      .request('soon-guest-bootstrap', { mode: 'exclusive' }, () => {
        started = true;
        return operation();
      })
      .catch((error: unknown) => {
        if (!started && error instanceof Error && error.name === 'SecurityError')
          return serializeGuestBootstrap(operation, { storage: environment.storage });
        throw error;
      });
  }
  let storage = environment.storage;
  if (!storage) {
    try {
      storage = localStorage;
      const key = queuePrefix + 'check';
      storage.setItem(key, '');
      storage.removeItem(key);
    } catch {
      storage = undefined;
    }
  }
  // Browsers with neither API still support a single tab without persistent storage.
  const queueStorage = storage;
  const result = localQueue.then(() =>
    queueStorage ? withStorageLock(queueStorage, operation) : operation(),
  );
  localQueue = result.catch(() => {});
  return result;
}
