import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { serializeGuestBootstrap } from '../../../core/browser-storage/guest-bootstrap-lock';
import type {
  Answer,
  CreatedSession,
  CreateSessionRequest,
  Invitation,
  RoomThemeId,
  SessionResults,
  SessionState,
} from '@soon/shared';

@Injectable({ providedIn: 'root' })
export class RoomApiService {
  private readonly http = inject(HttpClient);
  private bootstrap: Promise<void> | null = null;

  ensureGuest(): Promise<void> {
    if (!this.bootstrap) {
      this.bootstrap = serializeGuestBootstrap(() =>
        firstValueFrom(this.http.post<void>('/api/guest', {}).pipe(timeout(15000))),
      ).finally(() => {
        this.bootstrap = null;
      });
    }
    return this.bootstrap;
  }
  async create(themeId?: RoomThemeId): Promise<CreatedSession> {
    await this.ensureGuest();
    const body: CreateSessionRequest = themeId === undefined ? {} : { themeId };
    return firstValueFrom(
      this.http.post<CreatedSession>('/api/sessions', body).pipe(timeout(15000)),
    );
  }
  invitation(token: string): Promise<Invitation> {
    return firstValueFrom(
      this.http
        .get<Invitation>(`/api/invitations/${encodeURIComponent(token)}`)
        .pipe(timeout(15000)),
    );
  }
  async join(token: string): Promise<{ sessionId: string }> {
    await this.ensureGuest();
    return firstValueFrom(
      this.http
        .post<{ sessionId: string }>(`/api/invitations/${encodeURIComponent(token)}/join`, {})
        .pipe(timeout(15000)),
    );
  }
  state(id: string): Promise<SessionState> {
    return firstValueFrom(
      this.http.get<SessionState>(`/api/sessions/${encodeURIComponent(id)}`).pipe(timeout(15000)),
    );
  }
  async submit(id: string, questionSetVersion: string, answers: Answer[]): Promise<SessionState> {
    await this.ensureGuest();
    return firstValueFrom(
      this.http
        .post<SessionState>(`/api/sessions/${encodeURIComponent(id)}/submit`, {
          questionSetVersion,
          answers,
        })
        .pipe(timeout(15000)),
    );
  }
  results(id: string): Promise<SessionResults> {
    return firstValueFrom(
      this.http
        .get<SessionResults>(`/api/sessions/${encodeURIComponent(id)}/results`)
        .pipe(timeout(15000)),
    );
  }
}
