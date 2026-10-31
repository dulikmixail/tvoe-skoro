import { Injectable, OnDestroy, effect, inject, signal, untracked } from '@angular/core';
import { Subject } from 'rxjs';
import type { Answer, SessionResults, SessionState } from '@soon/shared';
import { RoomApiService } from '../data-access/room-api.service';
import {
  ambiguousSubmission,
  errorCode,
  errorMessage,
  retryDelay,
  unavailable,
} from '../../../core/http/request-errors';
import { BrowserStorageService } from '../../../core/browser-storage/browser-storage.service';
import { AccountService } from '../../../core/account/account.service';

/** Room-scoped server state, access checks and polling; never owns account identity or form values. */
@Injectable()
export class RoomSessionService implements OnDestroy {
  private readonly api = inject(RoomApiService);
  private readonly accounts = inject(AccountService);
  private readonly storage = inject(BrowserStorageService);
  private readonly acceptedState = new Subject<SessionState>();
  readonly acceptedState$ = this.acceptedState.asObservable();
  private id = '';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private expiresTimer: ReturnType<typeof setTimeout> | null = null;
  private cooldownTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshing = false;
  private externalCheckPending = false;
  private destroyed = false;
  private failures = 0;
  private nextAllowedRequestAt = 0;
  private accessGeneration = 0;
  private seenIdentityVersion: number | null = null;
  private readonly _state = signal<SessionState | null>(null);
  readonly state = this._state.asReadonly();
  private readonly _results = signal<SessionResults | null>(null);
  readonly results = this._results.asReadonly();
  private readonly _loading = signal(true);
  readonly loading = this._loading.asReadonly();
  private readonly _busy = signal(false);
  readonly busy = this._busy.asReadonly();
  private readonly _checking = signal(false);
  readonly checking = this._checking.asReadonly();
  private readonly _rateLimited = signal(false);
  readonly rateLimited = this._rateLimited.asReadonly();
  private readonly _error = signal('');
  readonly error = this._error.asReadonly();
  private readonly _notice = signal('');
  readonly notice = this._notice.asReadonly();
  private readonly _terminal = signal(false);
  readonly terminal = this._terminal.asReadonly();
  private readonly _expired = signal(false);
  readonly expired = this._expired.asReadonly();
  private readonly _offline = signal(!navigator.onLine);
  readonly offline = this._offline.asReadonly();
  private readonly _uncertain = signal(false);
  readonly uncertain = this._uncertain.asReadonly();
  private readonly onVisibility = (): void => {
    this.clearPoll();
    if (
      document.visibilityState === 'visible' &&
      !this.terminal() &&
      !this.results() &&
      !this.busy()
    )
      void this.refresh(false);
  };
  private readonly onOnline = (): void => {
    this._offline.set(false);
    if (document.visibilityState !== 'visible') return;
    if (this.uncertain()) void this.reconcile();
    else void this.refresh(false);
  };
  private readonly onOffline = (): void => {
    this._offline.set(true);
  };
  private readonly onStorage = (event: StorageEvent): void => {
    if (
      event.key !== this.storage.roomsKey ||
      !event.newValue ||
      document.visibilityState !== 'visible' ||
      this.state()?.self.status !== 'answering'
    )
      return;
    try {
      const rooms: unknown = JSON.parse(event.newValue);
      if (
        Array.isArray(rooms) &&
        rooms.some(
          (room) => room?.sessionId === this.id && ['waiting', 'ready'].includes(room.status),
        )
      ) {
        // Storage only signals that a check is needed; final answers always come from the server.
        this.externalCheckPending = this.refreshing || this.busy();
        void this.refresh(false);
      }
    } catch {
      /* Ignore unrelated or malformed local data. */
    }
  };

  constructor() {
    effect(() => {
      const version = this.accounts.identityVersion();
      untracked(() => {
        if (this.seenIdentityVersion === null) {
          this.seenIdentityVersion = version;
          return;
        }
        if (version === this.seenIdentityVersion) return;
        this.seenIdentityVersion = version;
        this.accessChanged();
      });
    });
  }
  start(id: string): void {
    this.id = id;
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('online', this.onOnline);
    window.addEventListener('offline', this.onOffline);
    window.addEventListener('storage', this.onStorage);
    void this.refresh(true);
  }
  ngOnDestroy(): void {
    this.destroyed = true;
    this.clearPoll();
    this.acceptedState.complete();
    if (this.expiresTimer) clearTimeout(this.expiresTimer);
    if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('offline', this.onOffline);
    window.removeEventListener('storage', this.onStorage);
  }
  private clearPoll(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  private accessChanged(): void {
    if (this.destroyed || this.expired()) return;
    this.accessGeneration += 1;
    this.clearPoll();
    // Previously authorized answers must disappear before checking new cookies.
    // Guest drafts remain untouched; the server decides which participation is accessible.
    this._results.set(null);
    this._state.set(null);
    this._error.set('');
    this._notice.set('');
    this._terminal.set(false);
    this._loading.set(true);
    if (this.refreshing || this.busy()) this.externalCheckPending = true;
    else void this.refresh(true);
  }
  private schedule(delay = 5000): void {
    this.clearPoll();
    if (
      this.destroyed ||
      this.terminal() ||
      this.results() ||
      document.visibilityState !== 'visible'
    )
      return;
    if (
      this.state()?.self.status !== 'submitted' &&
      !this.uncertain() &&
      !this.error() &&
      !this.loading()
    )
      return;
    this.timer = setTimeout(
      () => {
        void this.refresh(false);
      },
      Math.max(delay, this.nextAllowedRequestAt - Date.now()),
    );
  }
  async refresh(initial = false): Promise<void> {
    if (this.refreshing || this.busy() || this.destroyed || this.terminal() || this.results())
      return;
    if (Date.now() < this.nextAllowedRequestAt) {
      this.schedule(this.nextAllowedRequestAt - Date.now());
      return;
    }
    this.clearPoll();
    this.refreshing = true;
    this._checking.set(true);
    const generation = this.accessGeneration;
    if (initial) this._loading.set(true);
    let delay = 5000;
    try {
      const state = await this.api.state(this.id);
      if (this.destroyed || this.terminal() || generation !== this.accessGeneration) return;
      this.acceptState(state);
      if (this.terminal()) return;
      if (this.uncertain()) {
        this._uncertain.set(false);
        this._notice.set(
          state.self.status === 'submitted'
            ? 'Отправка подтверждена. Ваши ответы сохранены.'
            : 'Сервер не получил ответы. Можно отправить их ещё раз.',
        );
      }
      if (state.status === 'ready') {
        const results = await this.api.results(this.id);
        if (this.destroyed || this.terminal() || generation !== this.accessGeneration) return;
        if (Date.parse(state.expiresAt) <= Date.now()) {
          this.expire();
          return;
        }
        this._results.set(results);
      }
      // A ready room is refreshed successfully only after its results have loaded.
      this._error.set('');
      this._offline.set(false);
      this.failures = 0;
    } catch (error) {
      if (this.destroyed || this.terminal() || generation !== this.accessGeneration) return;
      this.handleError(error);
      this.failures += 1;
      delay = retryDelay(error) ?? (this.failures === 1 ? 10000 : 30000);
    } finally {
      this.refreshing = false;
      this._checking.set(false);
      if (generation === this.accessGeneration) this._loading.set(false);
      if (this.externalCheckPending) {
        this.externalCheckPending = false;
        if (document.visibilityState === 'visible') void this.refresh(false);
      } else this.schedule(delay);
    }
  }
  private acceptState(state: SessionState): void {
    if (this.destroyed || this.terminal()) return;
    const previous = this.state();
    this._state.set(state);
    this.storage.update(state);
    if (state.status === 'expired' || Date.parse(state.expiresAt) <= Date.now()) {
      this.expire();
      return;
    }
    if (this.expiresTimer) clearTimeout(this.expiresTimer);
    this.expiresTimer = setTimeout(
      () => this.expire(),
      Math.max(0, Date.parse(state.expiresAt) - Date.now()),
    );
    if (state.self.status === 'submitted') {
      this.storage.clearDraft(state.sessionId, state.questionSetVersion);
      if (previous?.self.status === 'answering' && !this.busy() && !this.uncertain())
        this._notice.set('Ответы отправлены из другой вкладки. Показываем сохранённую версию.');
    }
    this.acceptedState.next(state);
  }

  private expire(): void {
    this._expired.set(true);
    this._terminal.set(true);
    this._loading.set(false);
    this.clearPoll();
    this._results.set(null);
    this.storage.forget(this.id);
    const state = this.state();
    if (state) this.storage.clearDraft(this.id, state.questionSetVersion);
  }
  private handleError(error: unknown): void {
    this._error.set(errorMessage(error));
    const delay = retryDelay(error);
    if (delay !== null) {
      this.nextAllowedRequestAt = Date.now() + delay;
      this._rateLimited.set(true);
      if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
      this.cooldownTimer = setTimeout(() => this._rateLimited.set(false), delay);
    }
    if (unavailable(error)) {
      if (errorCode(error) === 'SESSION_EXPIRED') this.expire();
      else {
        this._terminal.set(true);
        this.clearPoll();
        this._results.set(null);
        this.storage.forget(this.id);
      }
    }
    if (ambiguousSubmission(error)) this._offline.set(!navigator.onLine);
  }
  dismissError(): void {
    this._error.set('');
  }
  canSubmit(): boolean {
    const state = this.state();
    if (
      !state ||
      this.busy() ||
      this.refreshing ||
      this.uncertain() ||
      this.terminal() ||
      this.rateLimited() ||
      state.self.status !== 'answering'
    )
      return false;
    if (Date.parse(state.expiresAt) <= Date.now()) {
      this.expire();
      return false;
    }
    return true;
  }
  async submit(answers: Answer[]): Promise<void> {
    const state = this.state();
    if (
      !state ||
      this.busy() ||
      this.refreshing ||
      this.uncertain() ||
      this.terminal() ||
      this.rateLimited() ||
      state.self.status !== 'answering'
    )
      return;
    if (Date.parse(state.expiresAt) <= Date.now()) {
      this.expire();
      return;
    }
    this._busy.set(true);
    this._error.set('');
    this.clearPoll();
    const generation = this.accessGeneration;
    try {
      const result = await this.api.submit(this.id, state.questionSetVersion, answers);
      if (this.destroyed || this.terminal() || generation !== this.accessGeneration) return;
      this.acceptState(result);
      if (!this.terminal()) this._notice.set('Ответы отправлены и сохранены.');
    } catch (error) {
      if (this.destroyed || this.terminal() || generation !== this.accessGeneration) return;
      this.handleError(error);
      if (ambiguousSubmission(error) || errorCode(error) === 'ANSWERS_LOCKED') {
        this._uncertain.set(true);
        this._error.set(
          'Проверяем, успел ли сервер сохранить ответы. Черновик остаётся в этом браузере.',
        );
      }
    } finally {
      this._busy.set(false);
      if (this.externalCheckPending && !this.refreshing) {
        this.externalCheckPending = false;
        if (!this.destroyed && document.visibilityState === 'visible') void this.refresh(true);
      }
    }
    if (generation !== this.accessGeneration) return;
    if (this.uncertain()) await this.reconcile();
    else if (!this.terminal() && this.state()?.self.status === 'submitted')
      await this.refresh(false);
  }
  async reconcile(): Promise<void> {
    if (!this.checking()) await this.refresh(false);
  }
}
