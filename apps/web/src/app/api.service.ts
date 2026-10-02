import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { Answer, Invitation, SessionResults, SessionState } from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private bootstrap: Promise<void> | null = null;

  ensureGuest(): Promise<void> {
    if (!this.bootstrap) {
      this.bootstrap = firstValueFrom(this.http.post<void>('/api/guest', {}).pipe(timeout(15000)))
        .finally(() => { this.bootstrap = null; });
    }
    return this.bootstrap;
  }
  async create(): Promise<{ sessionId: string; inviteUrl: string; expiresAt: string }> {
    await this.ensureGuest();
    return firstValueFrom(this.http.post<{ sessionId: string; inviteUrl: string; expiresAt: string }>('/api/sessions', {}).pipe(timeout(15000)));
  }
  invitation(token: string): Promise<Invitation> {
    return firstValueFrom(this.http.get<Invitation>(`/api/invitations/${encodeURIComponent(token)}`).pipe(timeout(15000)));
  }
  async join(token: string): Promise<{ sessionId: string }> {
    await this.ensureGuest();
    return firstValueFrom(this.http.post<{ sessionId: string }>(`/api/invitations/${encodeURIComponent(token)}/join`, {}).pipe(timeout(15000)));
  }
  state(id: string): Promise<SessionState> {
    return firstValueFrom(this.http.get<SessionState>(`/api/sessions/${encodeURIComponent(id)}`).pipe(timeout(15000)));
  }
  async submit(id: string, questionSetVersion: string, answers: Answer[]): Promise<SessionState> {
    await this.ensureGuest();
    return firstValueFrom(this.http.post<SessionState>(`/api/sessions/${encodeURIComponent(id)}/submit`, { questionSetVersion, answers }).pipe(timeout(15000)));
  }
  results(id: string): Promise<SessionResults> {
    return firstValueFrom(this.http.get<SessionResults>(`/api/sessions/${encodeURIComponent(id)}/results`).pipe(timeout(15000)));
  }
}

export function errorCode(error: unknown): string {
  return error instanceof HttpErrorResponse && typeof error.error?.code === 'string' ? error.error.code : '';
}
export function retryDelay(error: unknown): number | null {
  if (!(error instanceof HttpErrorResponse) || error.status !== 429) return null;
  const value = error.headers.get('Retry-After');
  if (!value) return 30000;
  const seconds = Number(value);
  return Number.isFinite(seconds) ? Math.max(1000, seconds * 1000) : Math.max(1000, Date.parse(value) - Date.now()) || 30000;
}
export function unavailable(error: unknown): boolean {
  return error instanceof HttpErrorResponse && [401, 404, 410].includes(error.status);
}
export function ambiguousSubmission(error: unknown): boolean {
  return !(error instanceof HttpErrorResponse) || error.status === 0 || error.status >= 500;
}
export function errorMessage(error: unknown): string {
  const code = errorCode(error);
  if (code === 'SESSION_FULL') return 'Второе место уже занято. Попросите отправителя создать новое приглашение.';
  if (code === 'ANSWERS_LOCKED') return 'Ответы уже отправлены из другой вкладки. Загружаем сохранённую версию.';
  if (code === 'VALIDATION_ERROR') return 'Проверьте ответы: нужны все пять диапазонов в пределах шкалы и с указанным шагом.';
  if (code === 'RESULTS_NOT_READY') return 'Второй участник ещё не закончил. Сравнение появится автоматически.';
  if (error instanceof HttpErrorResponse && error.status === 429) return 'Слишком много запросов. Подождите немного перед повторной попыткой.';
  if (unavailable(error)) return 'Комната недоступна или срок ссылки истёк. Открой её в исходном браузере либо войди в аккаунт с ранее сохранёнными ответами.';
  if (ambiguousSubmission(error)) return 'Не удалось связаться с сервером. Проверьте подключение и попробуйте ещё раз.';
  return 'Не удалось выполнить запрос. Попробуйте ещё раз.';
}
