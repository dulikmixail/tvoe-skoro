import '@angular/compiler';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  createEnvironmentInjector,
  destroyPlatform,
  type EnvironmentInjector,
} from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import {
  ActivatedRoute,
  NavigationStart,
  Router,
  convertToParamMap,
  type Event as RouterEvent,
} from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import {
  EVERYDAY_THEME,
  type Account,
  type PersonalAnswers,
  type PersonalHistoryPage,
  type RoomTheme,
} from '@soon/shared';
import { AccountService } from '../../apps/web/src/app/core/account/account.service';
import { DictionaryNavigationStateService } from '../../apps/web/src/app/core/account/dictionary-navigation-state.service';
import { historyPath } from '../../apps/web/src/app/core/account/history-route';
import {
  DictionaryStateService,
  type DictionaryViewEvent,
} from '../../apps/web/src/app/features/account/dictionary/dictionary-state.service';
import {
  HistoryStateService,
  type HistoryViewEvent,
} from '../../apps/web/src/app/features/account/history/history-state.service';

export const fixtureTime = Date.UTC(2026, 9, 31, 12);
export const dictionaryUrl = '/api/account/dictionary';
export const accountUrl = '/api/account';
export const owner: Account = { id: fixtureId(9000), email: 'owner@integration.invalid' };

export function fixtureId(index: number): string {
  return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
}

export function savedEntry(index: number, theme: RoomTheme = EVERYDAY_THEME): PersonalAnswers {
  return {
    id: fixtureId(index),
    sourceSessionId: fixtureId(index + 1000),
    questionSetVersion: theme.questionSetVersion,
    savedAt: new Date(fixtureTime - index * 1000).toISOString(),
    completedAt: new Date(fixtureTime - index * 1000).toISOString(),
    roomExpiresAt: new Date(fixtureTime + 72 * 3600000).toISOString(),
    questions: theme.questions.map((question) => ({ ...question })),
    answers: theme.questions.map((question) => ({
      questionId: question.id,
      minMinutes: question.minMinutes,
      maxMinutes: question.minMinutes,
    })),
  };
}

export function historyPage(
  indices: number[],
  nextCursor: string | null = null,
): PersonalHistoryPage {
  return {
    questionSetVersion: EVERYDAY_THEME.questionSetVersion,
    question: { ...EVERYDAY_THEME.questions[0]! },
    entries: indices.map((index) => ({
      entryId: fixtureId(index),
      completedAt: new Date(fixtureTime - index * 1000).toISOString(),
      answer: { minMinutes: 10, maxMinutes: 20 },
    })),
    nextCursor,
  };
}

export function historyUrl(
  entryId = fixtureId(1),
  questionId = EVERYDAY_THEME.questions[0]!.id,
): string {
  return `/api/account/answers/${encodeURIComponent(entryId)}/history/${encodeURIComponent(questionId)}`;
}

export function httpFailure(status: number, code = ''): HttpErrorResponse {
  return new HttpErrorResponse({ status, error: { code } });
}

export async function accountPageFixture(
  context: TestContext,
  initialAccess: 'signedIn' | 'signedOut' | 'unknown' = 'signedIn',
) {
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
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
    navigator: { onLine: true },
    requestAnimationFrame,
    cancelAnimationFrame,
    BroadcastChannel: class {
      postMessage() {}
      close() {}
    },
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: fixtureTime });
  const requests: Array<{
    method: string;
    url: string;
    params: Record<string, string>;
    body: unknown;
    at: number;
    reply(value: unknown): void;
    fail(error: unknown): void;
  }> = [];
  function request(
    method: string,
    url: string,
    body?: unknown,
    options?: { params?: Record<string, string> },
  ) {
    const response = new Subject<unknown>();
    let settled = false;
    requests.push({
      method,
      url,
      body,
      params: { ...options?.params },
      at: Date.now(),
      reply(value) {
        assert.equal(settled, false);
        settled = true;
        response.next(value);
        response.complete();
      },
      fail(error) {
        assert.equal(settled, false);
        settled = true;
        response.error(error);
      },
    });
    return response.asObservable();
  }
  const http = {
    get: (url: string, options?: { params?: Record<string, string> }) =>
      request('GET', url, undefined, options),
    post: (url: string, body: unknown) => request('POST', url, body),
    delete: (url: string) => request('DELETE', url),
  };
  const routerEvents = new Subject<RouterEvent>();
  const app = await createApplication({
    providers: [
      { provide: DOCUMENT, useValue: document },
      { provide: HttpClient, useValue: http },
      { provide: Router, useValue: { events: routerEvents.asObservable() } },
      AccountService,
      DictionaryNavigationStateService,
    ],
  });
  const scopes: EnvironmentInjector[] = [];
  context.after(() => {
    for (const scope of scopes) if (!scope.destroyed) scope.destroy();
    app.destroy();
    destroyPlatform();
    context.mock.timers.reset();
    for (const [name, original] of originals) {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  const accounts = app.injector.get(AccountService);
  const navigation = app.injector.get(DictionaryNavigationStateService);
  const settle = async () => {
    await nextTurn();
    context.mock.timers.tick(0);
    await app.whenStable();
    await nextTurn();
  };
  const calls = (url: string) => requests.filter((call) => call.url === url);
  const last = (url: string) => {
    const call = calls(url).at(-1);
    assert.ok(call, 'Expected a recorded HTTP request.');
    return call;
  };
  if (initialAccess !== 'unknown') {
    last(accountUrl).reply({ account: initialAccess === 'signedIn' ? owner : null });
  }
  await settle();
  let navigationId = 0;
  const navigate = (url: string) => routerEvents.next(new NavigationStart(++navigationId, url));
  return {
    accounts,
    navigation,
    requests,
    calls,
    last,
    settle,
    navigate,
    async advance(milliseconds: number) {
      context.mock.timers.tick(milliseconds);
      await settle();
    },
    async confirm(account: Account | null = owner) {
      const checking = accounts.refresh();
      last(accountUrl).reply({ account });
      await checking;
      await settle();
    },
    async signOut() {
      const signingOut = accounts.logout();
      last('/api/auth/logout').reply(undefined);
      await signingOut;
      await settle();
    },
    dictionary() {
      navigate('/account/dictionary');
      const scope = createEnvironmentInjector([DictionaryStateService], app.injector);
      scopes.push(scope);
      const service = scope.get(DictionaryStateService);
      const events: DictionaryViewEvent[] = [];
      let completed = false;
      service.viewEvents$.subscribe({
        next: (event) => events.push(event),
        complete: () => {
          completed = true;
        },
      });
      return {
        service,
        events,
        destroy: () => scope.destroy(),
        get completed() {
          return completed;
        },
      };
    },
    history(entryId = fixtureId(1), questionId = EVERYDAY_THEME.questions[0]!.id) {
      navigate(historyPath(entryId, questionId));
      const parameters = new BehaviorSubject(convertToParamMap({ entryId, questionId }));
      const scope = createEnvironmentInjector(
        [
          HistoryStateService,
          {
            provide: ActivatedRoute,
            useValue: {
              paramMap: parameters.asObservable(),
              snapshot: { paramMap: parameters.value },
            },
          },
        ],
        app.injector,
      );
      scopes.push(scope);
      const service = scope.get(HistoryStateService);
      const events: HistoryViewEvent[] = [];
      let completed = false;
      service.viewEvents$.subscribe({
        next: (event) => events.push(event),
        complete: () => {
          completed = true;
        },
      });
      return {
        service,
        events,
        destroy: () => scope.destroy(),
        get completed() {
          return completed;
        },
        route(nextEntry: string, nextQuestion: string) {
          navigate(historyPath(nextEntry, nextQuestion));
          parameters.next(convertToParamMap({ entryId: nextEntry, questionId: nextQuestion }));
        },
      };
    },
  };
}
