import { Injectable, OnDestroy, signal } from '@angular/core';
import type { SessionState } from '@soon/shared';
import type { Draft, SavedRoom } from './guest-storage.types';

@Injectable({ providedIn: 'root' })
export class BrowserStorageService implements OnDestroy {
  private readonly unavailableState = signal(false);
  readonly unavailable = this.unavailableState.asReadonly();
  readonly roomsKey = 'soon:rooms:v1';
  private readonly cleanupTimer: ReturnType<typeof setInterval>;

  constructor() {
    try {
      localStorage.setItem('soon:storage-check', '1');
      localStorage.removeItem('soon:storage-check');
    } catch {
      this.unavailableState.set(true);
    }
    this.cleanup();
    this.cleanupTimer = setInterval(() => this.cleanup(), 60000);
  }
  ngOnDestroy(): void {
    clearInterval(this.cleanupTimer);
  }
  /** Closed browsers cannot run cleanup; remove expired local data at the next opening. */
  cleanup(): void {
    try {
      const value = this.get(this.roomsKey);
      const rooms = Array.isArray(value) ? value : [];
      const keys = Array.from({ length: localStorage.length }, (_, index) =>
        localStorage.key(index),
      );
      for (const key of keys) {
        if (!key?.startsWith('soon:draft:')) continue;
        const stored = this.get(key);
        if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
          localStorage.removeItem(key);
          continue;
        }
        const envelope = stored as { expiresAt?: unknown; answers?: unknown };
        if (typeof envelope.expiresAt === 'string') {
          if (!(Date.parse(envelope.expiresAt) > Date.now())) localStorage.removeItem(key);
          continue;
        }
        // Older drafts had no TTL. Only existing room metadata can justify retaining them.
        const room = rooms.find((item) => item && key.startsWith(`soon:draft:${item.sessionId}:`));
        if (room && typeof room.expiresAt === 'string' && Date.parse(room.expiresAt) > Date.now())
          this.set(key, { expiresAt: room.expiresAt, answers: stored });
        else localStorage.removeItem(key);
      }
      if (Array.isArray(value)) {
        const active = rooms.filter((room) => room && Date.parse(room.expiresAt) > Date.now());
        if (active.length !== rooms.length) this.set(this.roomsKey, active);
      }
    } catch {
      this.unavailableState.set(true);
    }
  }
  private get(key: string): unknown {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : null;
    } catch {
      this.unavailableState.set(true);
      return null;
    }
  }
  private set(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      this.unavailableState.set(true);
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
  draft(id: string, version: string, slot?: 1 | 2): Draft {
    this.cleanup();
    const envelope = this.get(`soon:draft:${id}:${version}`);
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) return {};
    const stored = envelope as {
      expiresAt?: unknown;
      participantSlot?: unknown;
      answers?: unknown;
    };
    if (
      typeof stored.expiresAt !== 'string' ||
      !(Date.parse(stored.expiresAt) > Date.now()) ||
      (stored.participantSlot !== undefined &&
        slot !== undefined &&
        stored.participantSlot !== slot)
    )
      return {};
    const value = stored.answers;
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
  saveDraft(id: string, version: string, draft: Draft, expiresAt: string, slot: 1 | 2): void {
    if (!(Date.parse(expiresAt) > Date.now())) {
      this.clearDraft(id, version);
      return;
    }
    this.set(`soon:draft:${id}:${version}`, { expiresAt, participantSlot: slot, answers: draft });
  }
  clearDraft(id: string, version: string): void {
    try {
      localStorage.removeItem(`soon:draft:${id}:${version}`);
    } catch {
      this.unavailableState.set(true);
    }
  }
}
