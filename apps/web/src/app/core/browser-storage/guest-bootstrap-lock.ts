type BootstrapLocks = Pick<LockManager, 'request'>;
type BootstrapDatabase = Pick<IDBFactory, 'open'>;

const databaseName = 'soon:guest-bootstrap';
const queueStore = 'queue';
const leaseMilliseconds = 45000;
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 25));
let localQueue: Promise<unknown> = Promise.resolve();

interface Ticket {
  expiresAt: number;
}

function activeTicket(value: unknown): value is Ticket {
  return (
    typeof value === 'object' &&
    value !== null &&
    'expiresAt' in value &&
    typeof value.expiresAt === 'number' &&
    Number.isFinite(value.expiresAt) &&
    value.expiresAt > Date.now()
  );
}

function openQueue(factory: BootstrapDatabase): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(databaseName, 1);
    let abandoned = false;
    request.onupgradeneeded = () => {
      if (abandoned) request.transaction?.abort();
      else request.result.createObjectStore(queueStore, { autoIncrement: true });
    };
    request.onblocked = () => {
      abandoned = true;
      reject(new Error('Другая вкладка ещё обновляет гостевой доступ. Попробуй немного позже.'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      if (abandoned) database.close();
      else {
        database.onversionchange = () => database.close();
        resolve(database);
      }
    };
  });
}

/** Resolve after commit: another tab must see the ticket before bootstrap can start. */
function queueRequest<T>(
  database: IDBDatabase,
  change: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(queueStore, 'readwrite');
    const request = change(transaction.objectStore(queueStore));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error ?? new Error('Гостевой доступ прерван.'));
  });
}

/** Only expiring queue metadata is persisted; authorization remains in the HTTP-only cookie. */
async function withDatabaseLock<T>(
  factory: BootstrapDatabase,
  operation: () => Promise<T>,
): Promise<T> {
  let database: IDBDatabase;
  try {
    database = await openQueue(factory);
  } catch (error) {
    // Storage policy denial still permits one tab; failures after enqueue never retry the request.
    if (error instanceof Error && error.name === 'SecurityError') return operation();
    throw error;
  }
  let ticket: IDBValidKey | undefined;
  let renewal: ReturnType<typeof setInterval> | undefined;
  try {
    ticket = await queueRequest(database, (store) =>
      store.add({ expiresAt: Date.now() + leaseMilliseconds } satisfies Ticket),
    );
    const ownTicket = ticket;
    renewal = setInterval(() => {
      void queueRequest(database, (store) => {
        const request = store.get(ownTicket);
        request.onsuccess = () => {
          // A removed/expired ticket must never jump ahead of its new owner.
          if (activeTicket(request.result))
            store.put({ expiresAt: Date.now() + leaseMilliseconds } satisfies Ticket, ownTicket);
        };
        return request;
      }).catch(() => {
        // The existing lease covers the bounded HTTP request if storage becomes unavailable.
      });
    }, 5000);
    const deadline = Date.now() + leaseMilliseconds;
    while (true) {
      const first = await queueRequest(database, (store) => {
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (cursor && !activeTicket(cursor.value)) {
            cursor.delete();
            cursor.continue();
          }
        };
        return request;
      });
      if (first?.key === ownTicket) return await operation();
      if (Date.now() >= deadline)
        throw new Error('Другая вкладка ещё проверяет гостевой доступ. Попробуй немного позже.');
      await pause();
    }
  } finally {
    if (renewal !== undefined) clearInterval(renewal);
    const ownTicket = ticket;
    try {
      if (ownTicket !== undefined) await queueRequest(database, (store) => store.delete(ownTicket));
    } catch {
      // Cleanup cannot turn an accepted cookie into a failed bootstrap; the lease expires.
    } finally {
      database.close();
    }
  }
}

export function serializeGuestBootstrap<T>(
  operation: () => Promise<T>,
  environment: { locks?: BootstrapLocks; indexedDB?: BootstrapDatabase } = {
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
          return serializeGuestBootstrap(operation, { indexedDB: environment.indexedDB });
        throw error;
      });
  }
  let factory = environment.indexedDB;
  if (!factory) {
    try {
      factory = globalThis.indexedDB;
    } catch {
      // A blocked storage getter leaves only the per-tab queue available.
    }
  }
  const databaseFactory = factory;
  const result = localQueue.then(() =>
    databaseFactory ? withDatabaseLock(databaseFactory, operation) : operation(),
  );
  localQueue = result.catch(() => {});
  return result;
}
