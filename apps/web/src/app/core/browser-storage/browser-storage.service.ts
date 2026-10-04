import { Injectable, signal } from '@angular/core';
import type { SessionState } from '@soon/shared';
import type { Draft, SavedRoom } from './guest-storage.types';

@Injectable({ providedIn: 'root' })
export class BrowserStorageService {
  readonly unavailable = signal(false);
  readonly roomsKey = 'soon:rooms:v1';

  constructor() {
    try {
      localStorage.setItem('soon:storage-check', '1');
      localStorage.removeItem('soon:storage-check');
    } catch {
      this.unavailable.set(true);
    }
  }
  private get(key: string): unknown {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : null;
    } catch {
      this.unavailable.set(true);
      return null;
    }
  }
  private set(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      this.unavailable.set(true);
    }
  }
  rooms(): SavedRoom[] {
    const value = this.get(this.roomsKey);
    if (!Array.isArray(value)) return [];
    return value
      .filter(
        (item): item is SavedRoom =>
          !!item &&
          typeof item.sessionId === 'string' &&
          typeof item.expiresAt === 'string' &&
          Date.parse(item.expiresAt) > Date.now() &&
          ['answering', 'waiting', 'ready'].includes(item.status),
      )
      .map(({ questionSetVersion, ...room }) => ({
        ...room,
        ...(typeof questionSetVersion === 'string' && questionSetVersion.length > 0
          ? { questionSetVersion }
          : {}),
      }));
  }
  remember(
    sessionId: string,
    expiresAt: string,
    status: SavedRoom['status'] = 'answering',
    questionSetVersion?: string,
  ): void {
    const rooms = this.rooms();
    const existing = rooms.find((room) => room.sessionId === sessionId);
    const version =
      questionSetVersion === undefined ? existing?.questionSetVersion : questionSetVersion;
    const room = {
      sessionId,
      expiresAt,
      status,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      ...(typeof version === 'string' && version.length > 0 ? { questionSetVersion: version } : {}),
    };
    this.set(
      this.roomsKey,
      [room, ...rooms.filter((item) => item.sessionId !== sessionId)].slice(0, 30),
    );
  }
  update(state: SessionState): void {
    this.remember(
      state.sessionId,
      state.expiresAt,
      state.status === 'ready'
        ? 'ready'
        : state.self.status === 'submitted'
          ? 'waiting'
          : 'answering',
      state.questionSetVersion,
    );
  }
  forget(id: string): void {
    this.set(
      this.roomsKey,
      this.rooms().filter((room) => room.sessionId !== id),
    );
  }
  draft(id: string, version: string): Draft {
    const value = this.get(`soon:draft:${id}:${version}`);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const safe: Draft = {};
    for (const [key, item] of Object.entries(value)) {
      if (!item || typeof item !== 'object') continue;
      const min = (item as { minMinutes?: unknown }).minMinutes;
      const max = (item as { maxMinutes?: unknown }).maxMinutes;
      safe[key] = {
        minMinutes: typeof min === 'number' && Number.isFinite(min) ? min : null,
        maxMinutes: typeof max === 'number' && Number.isFinite(max) ? max : null,
      };
    }
    return safe;
  }
  saveDraft(id: string, version: string, draft: Draft): void {
    this.set(`soon:draft:${id}:${version}`, draft);
  }
  clearDraft(id: string, version: string): void {
    try {
      localStorage.removeItem(`soon:draft:${id}:${version}`);
    } catch {
      this.unavailable.set(true);
    }
  }
}
