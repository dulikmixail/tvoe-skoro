import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import type {
  Account,
  AccountState,
  EmailChallenge,
  PersonalAnswers,
  PersonalAnswersList,
  PersonalAnswersState,
  PersonalDictionaryPage,
  PersonalDictionaryQuery,
  PersonalHistoryPage,
  PersonalHistoryQuery,
} from '@soon/shared';
import { ambiguousSubmission } from '../http/request-errors';

export interface AccountReadAccess {
  readonly accountId: string;
  readonly identityVersion: number;
  readonly dataVersion: number;
}

@Injectable({ providedIn: 'root' })
export class AccountService {
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private pending: Promise<Account | null> | null = null;
  private generation = 0;
  private channel: BroadcastChannel | null = null;
  private readonly _account = signal<Account | null>(null);
  private readonly _known = signal(false);
  private readonly _identityVersion = signal(0);
  private readonly _dataVersion = signal(0);
  readonly account = this._account.asReadonly();
  readonly known = this._known.asReadonly();
  readonly identityVersion = this._identityVersion.asReadonly();
  readonly dataVersion = this._dataVersion.asReadonly();
  readonly readAccess = computed<AccountReadAccess | null>(() => {
    const accountId = this.account()?.id;
    return this.known() && accountId
      ? { accountId, identityVersion: this.identityVersion(), dataVersion: this.dataVersion() }
      : null;
  });

  constructor() {
    try {
      this.channel = new BroadcastChannel('soon-account-changed');
      this.channel.onmessage = () => {
        // The event carries no identity or secret; the server is authoritative.
        this.clearIdentity();
        void this.refresh().catch(() => {});
      };
    } catch {
      /* Focus checks also work when BroadcastChannel is unavailable. */
    }
    const refresh = (): void => {
      void this.refresh().catch(() => {});
    };
    const visibility = (): void => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', visibility);
    this.destroyRef.onDestroy(() => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', visibility);
      this.channel?.close();
      this.generation += 1;
      this.pending = null;
    });
    void this.refresh().catch(() => {});
  }

  hasReadAccess(access: AccountReadAccess | null): boolean {
    const current = this.readAccess();
    return Boolean(
      access &&
      current &&
      access.accountId === current.accountId &&
      access.identityVersion === current.identityVersion &&
      access.dataVersion === current.dataVersion,
    );
  }

  /** A mutation may change dataVersion itself; same-owner freshness checks retain its ownership. */
  captureMutation(): () => boolean {
    const generation = this.generation;
    const identityVersion = this.identityVersion();
    return () => generation === this.generation && identityVersion === this.identityVersion();
  }

  refresh(): Promise<Account | null> {
    if (!this.pending) {
      const generation = this.generation;
      // Retain the last owner for navigation metadata, but hide private data while checking.
      this._known.set(false);
      const request = firstValueFrom(
        this.http.get<AccountState>('/api/account').pipe(timeout(15000)),
      )
        .then((state) => {
          if (generation === this.generation) {
            this.accept(state.account);
            this._dataVersion.update((value) => value + 1);
          }
          return this.account();
        })
        .finally(() => {
          if (this.pending === request) this.pending = null;
        });
      this.pending = request;
    }
    return this.pending;
  }
  private accept(account: Account | null): void {
    if (this.account()?.id !== account?.id) this._identityVersion.update((value) => value + 1);
    if (this.account()?.id !== account?.id || this.account()?.email !== account?.email)
      this._account.set(account);
    this._known.set(true);
  }
  private clearIdentity(): void {
    this.generation += 1;
    this.pending = null;
    this.accept(null);
    this._known.set(false);
    this._identityVersion.update((value) => value + 1);
  }
  private changed(account: Account | null): void {
    this.clearIdentity();
    this.accept(account);
    try {
      this.channel?.postMessage({ changed: true });
    } catch {
      /* No browser storage is required. */
    }
  }
  private dataChanged(): void {
    this._dataVersion.update((value) => value + 1);
    try {
      this.channel?.postMessage({ changed: true });
    } catch {
      /* Focus checks remain available. */
    }
  }
  private async protectedRequest<T>(request: Promise<T>): Promise<T> {
    const generation = this.generation;
    const identityVersion = this.identityVersion();
    const dataVersion = this.dataVersion();
    const accountId = this.account()?.id;
    try {
      return await request;
    } catch (error) {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        generation === this.generation &&
        identityVersion === this.identityVersion() &&
        dataVersion === this.dataVersion() &&
        accountId === this.account()?.id
      )
        this.changed(null);
      throw error;
    }
  }
  requestCode(email: string): Promise<EmailChallenge> {
    return firstValueFrom(
      this.http.post<EmailChallenge>('/api/auth/request-code', { email }).pipe(timeout(15000)),
    );
  }
  async telegramWebAvailable(): Promise<boolean> {
    const options = await firstValueFrom(
      this.http.get<{ web: boolean }>('/api/auth/telegram/options').pipe(timeout(5000)),
    );
    return options.web;
  }
  verify(challengeId: string, code: string): Promise<Account | null> {
    return this.login('/api/auth/verify-code', { challengeId, code });
  }
  loginFromMiniApp(initData: string): Promise<Account | null> {
    return this.login('/api/auth/telegram/mini-app', { initData });
  }
  private async login(url: string, body: Record<string, string>): Promise<Account | null> {
    const generation = this.generation;
    const state = await firstValueFrom(
      this.http.post<AccountState>(url, body).pipe(timeout(15000)),
    );
    if (generation !== this.generation) return this.account();
    this.changed(state.account);
    return state.account;
  }
  async logout(): Promise<void> {
    this.clearIdentity();
    const generation = this.generation;
    try {
      await firstValueFrom(this.http.post<void>('/api/auth/logout', {}).pipe(timeout(15000)));
      if (generation === this.generation) this.changed(null);
    } catch (error) {
      if (generation !== this.generation) return;
      try {
        const account = await this.refresh();
        if (ambiguousSubmission(error) && !account) {
          this.changed(null);
          return;
        }
      } catch {
        /* A visible retry can restore the authoritative state. */
      }
      throw error;
    }
  }
  async deleteAccount(): Promise<void> {
    const current = this.captureMutation();
    try {
      await this.protectedRequest(
        firstValueFrom(
          this.http
            .delete<void>('/api/account', { body: { confirmation: 'delete-account' } })
            .pipe(timeout(15000)),
        ),
      );
      if (current()) this.changed(null);
    } catch (error) {
      if (current() && ambiguousSubmission(error)) {
        this.clearIdentity();
        this.dataChanged();
      }
      throw error;
    }
  }
  list(before?: string): Promise<PersonalAnswersList> {
    return this.protectedRequest(
      firstValueFrom(
        this.http
          .get<PersonalAnswersList>('/api/account/answers', {
            params: before === undefined ? {} : { before },
          })
          .pipe(timeout(15000)),
      ),
    );
  }
  dictionary(query: PersonalDictionaryQuery = {}): Promise<PersonalDictionaryPage> {
    const params: Record<string, string> = {};
    if (query.before !== undefined) params.before = query.before;
    if (query.q !== undefined) params.q = query.q;
    if (query.themeId !== undefined) params.themeId = query.themeId;
    return this.protectedRequest(
      firstValueFrom(
        this.http
          .get<PersonalDictionaryPage>('/api/account/dictionary', {
            params,
          })
          .pipe(timeout(15000)),
      ),
    );
  }
  history(
    entryId: string,
    questionId: string,
    query: PersonalHistoryQuery = {},
  ): Promise<PersonalHistoryPage> {
    const params: Record<string, string> = {};
    if (query.before !== undefined) params.before = query.before;
    return this.protectedRequest(
      firstValueFrom(
        this.http
          .get<PersonalHistoryPage>(
            `/api/account/answers/${encodeURIComponent(entryId)}/history/${encodeURIComponent(questionId)}`,
            { params },
          )
          .pipe(timeout(15000)),
      ),
    );
  }
  entry(id: string): Promise<PersonalAnswers> {
    return this.protectedRequest(
      firstValueFrom(
        this.http
          .get<PersonalAnswers>(`/api/account/answers/${encodeURIComponent(id)}`)
          .pipe(timeout(15000)),
      ),
    );
  }
  async deleteEntry(id: string): Promise<void> {
    const current = this.captureMutation();
    await this.protectedRequest(
      firstValueFrom(
        this.http
          .delete<void>(`/api/account/answers/${encodeURIComponent(id)}`)
          .pipe(timeout(15000)),
      ),
    );
    if (current()) this.dataChanged();
  }
  claimState(id: string): Promise<PersonalAnswersState> {
    return this.protectedRequest(
      firstValueFrom(
        this.http
          .get<PersonalAnswersState>(`/api/sessions/${encodeURIComponent(id)}/personal-answers`)
          .pipe(timeout(15000)),
      ),
    );
  }
  async save(id: string): Promise<PersonalAnswersState> {
    const current = this.captureMutation();
    const result = await this.protectedRequest(
      firstValueFrom(
        this.http
          .post<PersonalAnswersState>(`/api/sessions/${encodeURIComponent(id)}/personal-answers`, {
            consent: true,
          })
          .pipe(timeout(15000)),
      ),
    );
    if (current()) this.dataChanged();
    return result;
  }
}
