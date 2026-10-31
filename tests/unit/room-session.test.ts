import '@angular/compiler';
import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { createEnvironmentInjector, destroyPlatform, signal } from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import { QUESTIONS, type Answer, type SessionResults, type SessionState } from '@soon/shared';
import { AccountService } from '../../apps/web/src/app/core/account/account.service';
import { BrowserStorageService } from '../../apps/web/src/app/core/browser-storage/browser-storage.service';
import { RoomApiService } from '../../apps/web/src/app/features/rooms/data-access/room-api.service';
import { RoomSessionService } from '../../apps/web/src/app/features/rooms/room/room-session.service';

const now = Date.UTC(2026, 9, 31, 12);
const roomId = 'fixture-room';
const answers: Answer[] = QUESTIONS.map((question) => ({
  questionId: question.id,
  minMinutes: question.minMinutes,
  maxMinutes: question.maxMinutes,
}));

function state(selfStatus: 'answering' | 'submitted' = 'submitted'): SessionState {
  return {
    sessionId: roomId,
    questionSetVersion: 'time-ru-v1',
    questions: [...QUESTIONS],
    expiresAt: new Date(now + 3600000).toISOString(),
    status: 'waiting_for_partner',
    self: { slot: 1, status: selfStatus, answers: selfStatus === 'submitted' ? answers : null },
    partnerStatus: 'not_joined',
  };
}

function results(): SessionResults {
  return {
    sessionId: roomId,
    questionSetVersion: 'time-ru-v1',
    questions: [...QUESTIONS],
    comparisons: [],
  };
}

function httpError(status: number, code = '', retryAfter?: string): HttpErrorResponse {
  return new HttpErrorResponse({
    status,
    error: { code },
    headers: new HttpHeaders(retryAfter === undefined ? {} : { 'Retry-After': retryAfter }),
  });
}

class BrowserEvents extends EventTarget {
  readonly listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean,
  ): void {
    if (listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)!.add(listener);
    }
    super.addEventListener(type, listener, options);
  }

  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean,
  ): void {
    if (listener) this.listeners.get(type)?.delete(listener);
    super.removeEventListener(type, listener, options);
  }
}

function request<T>(id: string, finished: () => void) {
  let resolve = (_value: T): void => {};
  let reject = (_error: unknown): void => {};
  let settled = false;
  const promise = new Promise<T>((onSuccess, onFailure) => {
    resolve = onSuccess;
    reject = onFailure;
  });
  return {
    id,
    at: Date.now(),
    promise,
    resolve(value: T) {
      assert.equal(settled, false, 'A test response can be delivered only once.');
      settled = true;
      finished();
      resolve(value);
    },
    reject(error: unknown) {
      assert.equal(settled, false, 'A test response can be delivered only once.');
      settled = true;
      finished();
      reject(error);
    },
  };
}

async function setup(context: TestContext) {
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const window = new BrowserEvents();
  const document = Object.assign(new BrowserEvents(), { visibilityState: 'visible' });
  const navigator = { onLine: true };
  const frames = new Set<number>();
  let frameId = 0;
  const requestAnimationFrame = (callback: FrameRequestCallback): number => {
    const id = ++frameId;
    frames.add(id);
    queueMicrotask(() => {
      if (frames.delete(id)) callback(0);
    });
    return id;
  };
  const cancelAnimationFrame = (id: number): void => {
    frames.delete(id);
  };
  for (const [name, value] of Object.entries({
    window,
    document,
    navigator,
    requestAnimationFrame,
    cancelAnimationFrame,
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  const identityVersion = signal(0);
  let active = 0;
  let maximum = 0;
  function pending<T>(id: string) {
    maximum = Math.max(maximum, ++active);
    return request<T>(id, () => {
      active -= 1;
    });
  }
  const reads: ReturnType<typeof request<SessionState>>[] = [];
  const resultReads: ReturnType<typeof request<SessionResults>>[] = [];
  const submissions: Array<
    ReturnType<typeof request<SessionState>> & { version: string; answers: Answer[] }
  > = [];
  const api = {
    state(id: string) {
      const call = pending<SessionState>(id);
      reads.push(call);
      return call.promise;
    },
    results(id: string) {
      const call = pending<SessionResults>(id);
      resultReads.push(call);
      return call.promise;
    },
    submit(id: string, version: string, values: Answer[]) {
      const call = { ...pending<SessionState>(id), version, answers: values };
      submissions.push(call);
      return call.promise;
    },
  };
  const updates: SessionState[] = [];
  const cleared: Array<{ id: string; version: string }> = [];
  const forgotten: string[] = [];
  const storage = {
    roomsKey: 'fixture:rooms',
    update: (value: SessionState) => updates.push(value),
    clearDraft: (id: string, version: string) => cleared.push({ id, version }),
    forget: (id: string) => forgotten.push(id),
  };
  // A real application supplies the public effect scheduler; no Angular internals are mocked.
  const app = await createApplication({
    providers: [
      { provide: DOCUMENT, useValue: document },
      { provide: RoomApiService, useValue: api },
      { provide: AccountService, useValue: { identityVersion: identityVersion.asReadonly() } },
      { provide: BrowserStorageService, useValue: storage },
    ],
  });
  const injector = createEnvironmentInjector([RoomSessionService], app.injector);
  const room = injector.get(RoomSessionService);
  await app.whenStable();
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const accepted: SessionState[] = [];
  let completed = false;
  room.acceptedState$.subscribe({
    next: (value) => accepted.push(value),
    complete: () => {
      completed = true;
    },
  });
  const settle = async () => {
    await nextTurn();
    context.mock.timers.tick(0);
    await app.whenStable();
    await nextTurn();
  };
  return {
    room,
    reads,
    resultReads,
    submissions,
    identityVersion,
    updates,
    cleared,
    forgotten,
    accepted,
    document,
    window,
    navigator,
    storage,
    get active() {
      return active;
    },
    get maximum() {
      return maximum;
    },
    get completed() {
      return completed;
    },
    settle,
    async advance(milliseconds: number) {
      context.mock.timers.tick(milliseconds);
      await settle();
    },
    visibility(value: 'hidden' | 'visible') {
      document.visibilityState = value;
      document.dispatchEvent(new Event('visibilitychange'));
    },
    online(value: boolean) {
      navigator.onLine = value;
      window.dispatchEvent(new Event(value ? 'online' : 'offline'));
    },
    hint(value: unknown = [{ sessionId: roomId, status: 'waiting' }], key = storage.roomsKey) {
      const event = new Event('storage');
      Object.assign(event, { key, newValue: JSON.stringify(value) });
      window.dispatchEvent(event);
    },
    destroy: () => injector.destroy(),
    async close() {
      if (!injector.destroyed) injector.destroy();
      await settle();
      app.destroy();
      destroyPlatform();
      context.mock.timers.reset();
      for (const [name, original] of originals) {
        if (original) Object.defineProperty(globalThis, name, original);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}

it('coalesces refresh triggers and blocks submission while the first status request is pending', async (context) => {
  const fixture = await setup(context);
  try {
    const { room, reads } = fixture;
    room.start(roomId);
    await room.refresh();
    await room.reconcile();
    fixture.visibility('visible');
    fixture.online(true);
    await room.submit(answers);
    assert.equal(reads.length, 1);
    assert.equal(room.checking(), true);
    assert.equal(fixture.submissions.length, 0);
    reads[0]!.resolve(state('answering'));
    await fixture.settle();
    assert.equal(room.loading(), false);
    assert.equal(room.checking(), false);
    assert.equal(room.canSubmit(), true);
    assert.equal(fixture.maximum, 1);
    await fixture.advance(30000);
    assert.equal(reads.length, 1); // An idle editor needs no periodic polling.
  } finally {
    await fixture.close();
  }
});

it('polls a waiting room five seconds after each completed request without overlap', async (context) => {
  const fixture = await setup(context);
  try {
    fixture.room.start(roomId);
    fixture.reads[0]!.resolve(state());
    await fixture.settle();
    await fixture.advance(4999);
    assert.equal(fixture.reads.length, 1);
    await fixture.advance(1);
    assert.equal(fixture.reads.length, 2);
    await fixture.advance(20000);
    assert.equal(fixture.reads.length, 2);
    fixture.reads[1]!.resolve(state());
    await fixture.settle();
    await fixture.advance(5000);
    assert.equal(fixture.reads.length, 3);
    assert.deepEqual(
      fixture.reads.map((call) => call.at - now),
      [0, 5000, 30000],
    );
    assert.equal(fixture.maximum, 1);
  } finally {
    await fixture.close();
  }
});

it('backs off to ten and thirty seconds after failures and resets to five after success', async (context) => {
  const fixture = await setup(context);
  try {
    fixture.room.start(roomId);
    for (const [index, delay] of [10000, 30000, 30000].entries()) {
      fixture.reads[index]!.reject(httpError(503));
      await fixture.settle();
      assert.equal(fixture.room.loading(), false);
      assert.notEqual(fixture.room.error(), '');
      await fixture.advance(delay - 1);
      assert.equal(fixture.reads.length, index + 1);
      await fixture.advance(1);
      assert.equal(fixture.reads.length, index + 2);
    }
    fixture.reads[3]!.resolve(state());
    await fixture.settle();
    assert.equal(fixture.room.error(), '');
    await fixture.advance(5000);
    assert.deepEqual(
      fixture.reads.map((call) => call.at - now),
      [0, 10000, 40000, 70000, 75000],
    );
    assert.equal(fixture.maximum, 1);
  } finally {
    await fixture.close();
  }
});

for (const retryAfter of ['8', new Date(now + 8000).toUTCString()]) {
  it(`respects Retry-After ${retryAfter} across manual and browser refresh triggers`, async (context) => {
    const fixture = await setup(context);
    try {
      const { room, reads } = fixture;
      room.start(roomId);
      reads[0]!.reject(httpError(429, 'RATE_LIMITED', retryAfter));
      await fixture.settle();
      assert.equal(room.rateLimited(), true);
      assert.equal(room.checking(), false);
      await room.refresh();
      await room.reconcile();
      fixture.online(true);
      fixture.visibility('hidden');
      fixture.visibility('visible');
      await fixture.advance(7999);
      assert.equal(reads.length, 1);
      assert.equal(room.rateLimited(), true);
      await fixture.advance(1);
      assert.equal(reads.length, 2);
      assert.equal(room.rateLimited(), false);
      reads[1]!.resolve(state());
      await fixture.settle();
      assert.equal(room.error(), '');
      assert.equal(fixture.maximum, 1);
    } finally {
      await fixture.close();
    }
  });
}

it('pauses hidden polling, accepts an in-flight response and checks immediately on return', async (context) => {
  const fixture = await setup(context);
  try {
    fixture.room.start(roomId);
    fixture.reads[0]!.resolve(state());
    await fixture.settle();
    await fixture.advance(4000);
    fixture.visibility('hidden');
    await fixture.advance(30000);
    assert.equal(fixture.reads.length, 1);
    fixture.visibility('visible');
    assert.equal(fixture.reads.length, 2);
    fixture.visibility('hidden');
    fixture.reads[1]!.resolve(state());
    await fixture.settle();
    await fixture.advance(30000);
    assert.equal(fixture.reads.length, 2);
    fixture.visibility('visible');
    fixture.visibility('visible');
    assert.equal(fixture.reads.length, 3);
    assert.equal(fixture.maximum, 1);
  } finally {
    await fixture.close();
  }
});

it('keeps results errors until a successful retry and stops polling only after results arrive', async (context) => {
  const fixture = await setup(context);
  try {
    const ready: SessionState = { ...state(), status: 'ready', partnerStatus: 'submitted' };
    fixture.room.start(roomId);
    fixture.reads[0]!.resolve(ready);
    await fixture.settle();
    assert.equal(fixture.room.checking(), true);
    assert.equal(fixture.resultReads.length, 1);
    fixture.resultReads[0]!.reject(httpError(503));
    await fixture.settle();
    assert.notEqual(fixture.room.error(), '');
    await fixture.advance(10000);
    fixture.reads[1]!.resolve(ready);
    await fixture.settle();
    assert.notEqual(fixture.room.error(), '');
    fixture.online(true);
    fixture.visibility('visible');
    await fixture.room.refresh();
    assert.equal(fixture.reads.length, 2);
    assert.equal(fixture.resultReads.length, 2);
    const comparison = results();
    fixture.resultReads[1]!.resolve(comparison);
    await fixture.settle();
    assert.equal(fixture.room.results(), comparison);
    assert.equal(fixture.room.error(), '');
    await fixture.advance(60000);
    fixture.visibility('hidden');
    fixture.visibility('visible');
    fixture.online(true);
    assert.equal(fixture.reads.length, 2);
    assert.equal(fixture.maximum, 1);
  } finally {
    await fixture.close();
  }
});

for (const [status, code] of [
  [401, 'GUEST_SESSION_REQUIRED'],
  [404, 'SESSION_NOT_FOUND'],
  [410, 'SESSION_EXPIRED'],
] as const) {
  it(`stops automatic and manual checks after ${status} ${code}`, async (context) => {
    const fixture = await setup(context);
    try {
      fixture.room.start(roomId);
      fixture.reads[0]!.resolve(state());
      await fixture.settle();
      const checking = fixture.room.refresh();
      fixture.reads[1]!.reject(httpError(status, code));
      await checking;
      assert.equal(fixture.room.terminal(), true);
      assert.equal(fixture.room.expired(), status === 410);
      assert.deepEqual(fixture.forgotten, [roomId]);
      await fixture.advance(30000);
      fixture.visibility('visible');
      fixture.online(true);
      await fixture.room.refresh();
      assert.equal(fixture.reads.length, 2);
    } finally {
      await fixture.close();
    }
  });
}

it('expires a room at its deadline and ignores a later status response', async (context) => {
  const fixture = await setup(context);
  try {
    fixture.room.start(roomId);
    fixture.reads[0]!.resolve({
      ...state('answering'),
      expiresAt: new Date(now + 1000).toISOString(),
    });
    await fixture.settle();
    const checking = fixture.room.refresh();
    await fixture.advance(1000);
    assert.equal(fixture.room.expired(), true);
    assert.equal(fixture.room.canSubmit(), false);
    fixture.reads[1]!.resolve(state());
    await checking;
    assert.equal(fixture.updates.length, 1);
    assert.equal(fixture.accepted.length, 1);
    assert.deepEqual(fixture.forgotten, [roomId]);
    assert.deepEqual(fixture.cleared, [{ id: roomId, version: 'time-ru-v1' }]);
    await fixture.advance(30000);
    assert.equal(fixture.reads.length, 2);
  } finally {
    await fixture.close();
  }
});

for (const phase of ['state', 'results', 'submit'] as const) {
  it(`removes listeners and rejects late ${phase} after its owner is destroyed`, async (context) => {
    const fixture = await setup(context);
    try {
      fixture.room.start(roomId);
      let submitting: Promise<void> | undefined;
      if (phase !== 'state') {
        fixture.reads[0]!.resolve(
          phase === 'results'
            ? { ...state(), status: 'ready', partnerStatus: 'submitted' }
            : state('answering'),
        );
        await fixture.settle();
        if (phase === 'submit') submitting = fixture.room.submit(answers);
      }
      const acceptedBefore = fixture.accepted.length;
      fixture.destroy();
      assert.equal(fixture.completed, true);
      assert.equal(
        [...fixture.document.listeners.values()].some((set) => set.size > 0),
        false,
      );
      for (const type of ['online', 'offline', 'storage'])
        assert.equal(fixture.window.listeners.get(type)?.size ?? 0, 0);
      if (phase === 'state') fixture.reads[0]!.resolve(state());
      else if (phase === 'results') fixture.resultReads[0]!.resolve(results());
      else fixture.submissions[0]!.resolve(state());
      await submitting;
      await fixture.settle();
      fixture.identityVersion.set(1);
      fixture.visibility('visible');
      fixture.online(true);
      fixture.hint();
      await fixture.advance(3600000);
      assert.equal(fixture.reads.length, 1);
      assert.equal(fixture.accepted.length, acceptedBefore);
      assert.equal(fixture.updates.length, acceptedBefore);
      assert.equal(fixture.room.results(), null);
      assert.deepEqual(fixture.forgotten, []);
    } finally {
      await fixture.close();
    }
  });
}

it('cancels poll, expiry and cooldown timers on destruction', async (context) => {
  const fixture = await setup(context);
  try {
    fixture.room.start(roomId);
    fixture.reads[0]!.resolve(state());
    await fixture.settle();
    const checking = fixture.room.refresh();
    fixture.reads[1]!.reject(httpError(429, 'RATE_LIMITED', '8'));
    await checking;
    assert.equal(fixture.room.rateLimited(), true);
    fixture.destroy();
    await fixture.advance(3600000);
    assert.equal(fixture.room.rateLimited(), true);
    assert.equal(fixture.room.expired(), false);
    assert.equal(fixture.reads.length, 2);
    assert.deepEqual(fixture.forgotten, []);
  } finally {
    await fixture.close();
  }
});

for (const outcome of ['success', 'failure'] as const) {
  it(`rejects stale status ${outcome} and checks the latest identity without overlapping requests`, async (context) => {
    const fixture = await setup(context);
    try {
      fixture.room.start(roomId);
      fixture.identityVersion.set(1);
      await fixture.settle();
      fixture.identityVersion.set(2);
      await fixture.settle();
      assert.equal(fixture.room.state(), null);
      assert.equal(fixture.reads.length, 1);
      if (outcome === 'success') fixture.reads[0]!.resolve(state());
      else fixture.reads[0]!.reject(httpError(401, 'GUEST_SESSION_REQUIRED'));
      await fixture.settle();
      assert.equal(fixture.reads.length, 2);
      assert.equal(fixture.room.loading(), true);
      assert.equal(fixture.room.checking(), true);
      assert.equal(fixture.room.terminal(), false);
      assert.equal(fixture.room.error(), '');
      assert.deepEqual(fixture.updates, []);
      assert.deepEqual(fixture.cleared, []);
      const current = {
        ...state('answering'),
        self: { slot: 2 as const, status: 'answering' as const, answers: null },
      };
      fixture.reads[1]!.resolve(current);
      await fixture.settle();
      assert.equal(fixture.room.state(), current);
      assert.equal(fixture.room.loading(), false);
      assert.deepEqual(fixture.accepted, [current]);
      assert.equal(fixture.maximum, 1);
    } finally {
      await fixture.close();
    }
  });
}

it('redacts ready data and rejects stale results after an identity change', async (context) => {
  const fixture = await setup(context);
  try {
    fixture.room.start(roomId);
    fixture.reads[0]!.resolve({ ...state(), status: 'ready', partnerStatus: 'submitted' });
    await fixture.settle();
    fixture.identityVersion.set(1);
    await fixture.settle();
    assert.equal(fixture.room.state(), null);
    assert.equal(fixture.room.results(), null);
    fixture.resultReads[0]!.resolve(results());
    await fixture.settle();
    assert.equal(fixture.room.results(), null);
    assert.equal(fixture.reads.length, 2);
    fixture.reads[1]!.resolve(state('answering'));
    await fixture.settle();
    assert.equal(fixture.room.canSubmit(), true);
    assert.equal(fixture.maximum, 1);
  } finally {
    await fixture.close();
  }
});

for (const outcome of ['success', 'failure'] as const) {
  it(`rejects stale submit ${outcome} and checks access before accepting the next state`, async (context) => {
    const fixture = await setup(context);
    try {
      fixture.room.start(roomId);
      fixture.reads[0]!.resolve(state('answering'));
      await fixture.settle();
      const submitting = fixture.room.submit(answers);
      assert.equal(fixture.room.busy(), true);
      assert.equal(fixture.room.canSubmit(), false);
      await fixture.room.submit(answers);
      await fixture.room.refresh();
      fixture.identityVersion.set(1);
      await fixture.settle();
      assert.equal(fixture.room.state(), null);
      assert.equal(fixture.room.loading(), true);
      assert.equal(fixture.reads.length, 1);
      assert.equal(fixture.submissions.length, 1);
      assert.equal(fixture.submissions[0]!.id, roomId);
      assert.equal(fixture.submissions[0]!.version, 'time-ru-v1');
      assert.deepEqual(fixture.submissions[0]!.answers, answers);
      if (outcome === 'success') fixture.submissions[0]!.resolve(state());
      else fixture.submissions[0]!.reject(httpError(401, 'GUEST_SESSION_REQUIRED'));
      await submitting;
      assert.equal(fixture.room.busy(), false);
      assert.equal(fixture.room.checking(), true);
      assert.equal(fixture.room.loading(), true);
      assert.equal(fixture.room.terminal(), false);
      assert.equal(fixture.room.error(), '');
      assert.equal(fixture.room.notice(), '');
      assert.equal(fixture.room.uncertain(), false);
      assert.equal(fixture.reads.length, 2);
      assert.deepEqual(fixture.cleared, []);
      const current = state('answering');
      fixture.reads[1]!.resolve(current);
      await fixture.settle();
      assert.equal(fixture.room.state(), current);
      assert.equal(fixture.room.canSubmit(), true);
      assert.equal(fixture.accepted.length, 2);
      assert.equal(fixture.maximum, 1);
    } finally {
      await fixture.close();
    }
  });
}

for (const confirmed of ['answering', 'submitted'] as const) {
  it(`reconciles a lost submit response as ${confirmed} without sending the answers twice`, async (context) => {
    const fixture = await setup(context);
    try {
      fixture.room.start(roomId);
      fixture.reads[0]!.resolve(state('answering'));
      await fixture.settle();
      const submitting = fixture.room.submit(answers);
      fixture.submissions[0]!.reject(httpError(0));
      await fixture.settle();
      assert.equal(fixture.room.uncertain(), true);
      assert.equal(fixture.room.canSubmit(), false);
      assert.equal(fixture.room.checking(), true);
      assert.deepEqual(fixture.cleared, []);
      await fixture.room.submit(answers);
      await fixture.room.reconcile();
      assert.equal(fixture.reads.length, 2);
      fixture.reads[1]!.resolve(state(confirmed));
      await submitting;
      assert.equal(fixture.room.uncertain(), false);
      assert.equal(fixture.room.canSubmit(), confirmed === 'answering');
      assert.match(
        fixture.room.notice(),
        confirmed === 'answering' ? /Можно отправить/ : /подтверждена/,
      );
      assert.equal(fixture.cleared.length, confirmed === 'submitted' ? 1 : 0);
      assert.equal(fixture.submissions.length, 1);
      assert.equal(fixture.maximum, 1);
    } finally {
      await fixture.close();
    }
  });
}

it('coalesces valid cross-tab hints behind an active read and accepts only server answers', async (context) => {
  const fixture = await setup(context);
  try {
    fixture.room.start(roomId);
    fixture.reads[0]!.resolve(state('answering'));
    await fixture.settle();
    fixture.hint([{ sessionId: roomId, status: 'waiting' }], 'unrelated:key');
    fixture.hint([{ sessionId: 'another-room', status: 'waiting' }]);
    fixture.hint({ malformed: true });
    assert.equal(fixture.reads.length, 1);
    const checking = fixture.room.refresh();
    fixture.hint();
    fixture.hint();
    fixture.hint();
    assert.equal(fixture.reads.length, 2);
    assert.equal(fixture.room.state()?.self.status, 'answering');
    assert.deepEqual(fixture.cleared, []);
    fixture.reads[1]!.resolve(state('answering'));
    await checking;
    assert.equal(fixture.reads.length, 3);
    fixture.reads[2]!.resolve(state());
    await fixture.settle();
    assert.equal(fixture.room.state()?.self.status, 'submitted');
    assert.match(fixture.room.notice(), /другой вкладки/);
    assert.equal(fixture.cleared.length, 1);
    assert.equal(fixture.maximum, 1);
  } finally {
    await fixture.close();
  }
});

it('remembers a cross-tab hint during submission and checks it after Retry-After', async (context) => {
  const fixture = await setup(context);
  try {
    fixture.room.start(roomId);
    fixture.reads[0]!.resolve(state('answering'));
    await fixture.settle();
    const submitting = fixture.room.submit(answers);
    fixture.hint();
    assert.equal(fixture.reads.length, 1);
    fixture.submissions[0]!.reject(httpError(429, 'RATE_LIMITED', '2'));
    await submitting;
    assert.equal(fixture.room.rateLimited(), true);
    assert.equal(fixture.room.canSubmit(), false);
    assert.deepEqual(fixture.cleared, []);
    await fixture.advance(1999);
    assert.equal(fixture.reads.length, 1);
    await fixture.advance(1);
    assert.equal(fixture.reads.length, 2);
    fixture.reads[1]!.resolve(state());
    await fixture.settle();
    assert.equal(fixture.room.state()?.self.status, 'submitted');
    assert.match(fixture.room.notice(), /другой вкладки/);
    assert.equal(fixture.cleared.length, 1);
    assert.equal(fixture.submissions.length, 1);
    assert.equal(fixture.maximum, 1);
  } finally {
    await fixture.close();
  }
});

it('clears previously loaded answers and results before checking a changed identity', async (context) => {
  const fixture = await setup(context);
  try {
    fixture.room.start(roomId);
    fixture.reads[0]!.resolve({ ...state(), status: 'ready', partnerStatus: 'submitted' });
    await fixture.settle();
    fixture.resultReads[0]!.resolve(results());
    await fixture.settle();
    assert.ok(fixture.room.results());
    fixture.identityVersion.set(1);
    await fixture.settle();
    assert.equal(fixture.room.state(), null);
    assert.equal(fixture.room.results(), null);
    assert.equal(fixture.room.loading(), true);
    assert.equal(fixture.room.checking(), true);
    assert.equal(fixture.reads.length, 2);
    fixture.reads[1]!.resolve(state('answering'));
    await fixture.settle();
    assert.equal(fixture.room.canSubmit(), true);
    assert.equal(fixture.maximum, 1);
  } finally {
    await fixture.close();
  }
});

it('keeps polling paused when connectivity returns in a hidden tab', async (context) => {
  const fixture = await setup(context);
  try {
    fixture.room.start(roomId);
    fixture.reads[0]!.resolve(state());
    await fixture.settle();
    fixture.visibility('hidden');
    fixture.online(false);
    assert.equal(fixture.room.offline(), true);
    fixture.online(true);
    assert.equal(fixture.room.offline(), false);
    await fixture.advance(30000);
    assert.equal(fixture.reads.length, 1);
    fixture.visibility('visible');
    assert.equal(fixture.reads.length, 2);
    assert.equal(fixture.maximum, 1);
  } finally {
    await fixture.close();
  }
});
