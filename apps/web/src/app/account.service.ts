import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import type { Account, AccountState, EmailChallenge, PersonalAnswers, PersonalAnswersList, PersonalAnswersState } from '@soon/shared';
import { ambiguousSubmission, errorCode } from './api.service';

@Injectable({ providedIn: 'root' })
export class AccountService {
  private readonly http = inject(HttpClient);
  private pending: Promise<Account | null> | null = null;
  private generation = 0;
  private channel: BroadcastChannel | null = null;
  readonly account = signal<Account | null>(null);
  readonly known = signal(false);
  readonly identityVersion = signal(0);
  readonly dataVersion = signal(0);

  constructor() {
    try {
      this.channel = new BroadcastChannel('soon-account-changed');
      this.channel.onmessage = () => {
        // The event carries no identity or secret; the server is authoritative.
        this.clearIdentity();
        void this.refresh().catch(() => {});
      };
    } catch { /* Focus checks also work when BroadcastChannel is unavailable. */ }
    window.addEventListener('focus', () => { void this.refresh().catch(() => {}); });
    window.addEventListener('online', () => { void this.refresh().catch(() => {}); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.refresh().catch(() => {});
    });
    void this.refresh().catch(() => {});
  }

  refresh(): Promise<Account | null> {
    if (!this.pending) {
      const generation = this.generation;
      const request = firstValueFrom(this.http.get<AccountState>('/api/account').pipe(timeout(15000)))
        .then(state => {
          if (generation === this.generation) { this.accept(state.account); this.dataVersion.update(value => value + 1); }
          return this.account();
        })
        .finally(() => { if (this.pending === request) this.pending = null; });
      this.pending = request;
    }
    return this.pending;
  }
  private accept(account: Account | null): void {
    if (this.account()?.id !== account?.id) this.identityVersion.update(value => value + 1);
    if (this.account()?.id !== account?.id || this.account()?.email !== account?.email) this.account.set(account);
    this.known.set(true);
  }
  private clearIdentity(): void {
    this.generation += 1;
    this.pending = null;
    this.accept(null);
    this.known.set(false);
    this.identityVersion.update(value => value + 1);
  }
  private changed(account: Account | null): void {
    this.clearIdentity();
    this.accept(account);
    try { this.channel?.postMessage({ changed: true }); } catch { /* No browser storage is required. */ }
  }
  private dataChanged(): void {
    this.dataVersion.update(value => value + 1);
    try { this.channel?.postMessage({ changed: true }); } catch { /* Focus checks remain available. */ }
  }
  private async protectedRequest<T>(request: Promise<T>): Promise<T> {
    try { return await request; }
    catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) this.changed(null);
      throw error;
    }
  }
  requestCode(email: string): Promise<EmailChallenge> {
    return firstValueFrom(this.http.post<EmailChallenge>('/api/auth/request-code', { email }).pipe(timeout(15000)));
  }
  async verify(challengeId: string, code: string): Promise<Account | null> {
    const state = await firstValueFrom(this.http.post<AccountState>('/api/auth/verify-code', { challengeId, code }).pipe(timeout(15000)));
    this.changed(state.account);
    return state.account;
  }
  async logout(): Promise<void> {
    this.clearIdentity();
    try {
      await firstValueFrom(this.http.post<void>('/api/auth/logout', {}).pipe(timeout(15000)));
      this.changed(null);
    } catch (error) {
      try { const account = await this.refresh(); if (ambiguousSubmission(error) && !account) { this.changed(null); return; } }
      catch { /* A visible retry can restore the authoritative state. */ }
      throw error;
    }
  }
  async deleteAccount(): Promise<void> {
    try {
      await this.protectedRequest(firstValueFrom(this.http.delete<void>('/api/account', { body: { confirmation: 'delete-account' } }).pipe(timeout(15000))));
      this.changed(null);
    } catch (error) {
      if (ambiguousSubmission(error)) { this.clearIdentity(); this.dataChanged(); }
      throw error;
    }
  }
  list(): Promise<PersonalAnswersList> {
    return this.protectedRequest(firstValueFrom(this.http.get<PersonalAnswersList>('/api/account/answers').pipe(timeout(15000))));
  }
  entry(id: string): Promise<PersonalAnswers> {
    return this.protectedRequest(firstValueFrom(this.http.get<PersonalAnswers>(`/api/account/answers/${encodeURIComponent(id)}`).pipe(timeout(15000))));
  }
  async deleteEntry(id: string): Promise<void> {
    await this.protectedRequest(firstValueFrom(this.http.delete<void>(`/api/account/answers/${encodeURIComponent(id)}`).pipe(timeout(15000))));
    this.dataChanged();
  }
  claimState(id: string): Promise<PersonalAnswersState> {
    return this.protectedRequest(firstValueFrom(this.http.get<PersonalAnswersState>(`/api/sessions/${encodeURIComponent(id)}/personal-answers`).pipe(timeout(15000))));
  }
  async save(id: string): Promise<PersonalAnswersState> {
    const result = await this.protectedRequest(firstValueFrom(this.http.post<PersonalAnswersState>(`/api/sessions/${encodeURIComponent(id)}/personal-answers`, { consent: true }).pipe(timeout(15000))));
    this.dataChanged();
    return result;
  }
}

export function accountError(error: unknown): string {
  const code = errorCode(error);
  if (code === 'EMAIL_UNAVAILABLE') return 'Не удалось отправить письмо. Попробуй позже.';
  if (code === 'CODE_INVALID' || code === 'INVALID_CODE' || code === 'CHALLENGE_INVALID' || code === 'CODE_EXPIRED') return 'Код не подошёл или истёк. Проверь его или запроси новый.';
  if (code === 'GUEST_PROOF_REQUIRED') return 'Для сохранения открой этот раунд в браузере, где отвечал.';
  if (code === 'PARTICIPATION_CLAIMED') return 'Эти ответы уже сохранены в другом аккаунте. Мы не стали менять привязку.';
  if (code === 'ACCOUNT_ALREADY_IN_ROOM') return 'Этот аккаунт уже связан с другим участием в этом раунде. Сохранить оба участия в один аккаунт нельзя.';
  if (code === 'ARCHIVE_DELETED') return 'Эта личная запись была удалена. Её нельзя сохранить заново из этой комнаты.';
  if (code === 'SESSION_EXPIRED') return 'Срок этого раунда закончился. Его уже нельзя сохранить. Можно начать новый.';
  if (code === 'RESULTS_NOT_READY') return 'Сохранить свои ответы можно после завершения раунда обоими участниками.';
  if (error instanceof HttpErrorResponse && error.status === 401) return 'Сеанс входа закончился. Войди снова по email.';
  if (error instanceof HttpErrorResponse && error.status === 429) return 'Слишком много запросов. Подожди немного перед повторной попыткой.';
  if (error instanceof HttpErrorResponse && error.status === 404) return 'Эта запись или комната недоступна.';
  if (code === 'VALIDATION_ERROR' && error instanceof HttpErrorResponse && typeof error.error?.message === 'string') return error.error.message;
  return 'Не удалось связаться с сервером. Проверь подключение и попробуй ещё раз.';
}

export function safeReturnTo(value: string | null): string {
  return value && /^(?:\/|\/account|\/(?:s|save)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(value) ? value : '/account';
}
