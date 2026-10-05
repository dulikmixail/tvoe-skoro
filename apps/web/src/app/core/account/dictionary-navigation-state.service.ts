import { DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';
import { NavigationStart, Router, Scroll } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type {
  PersonalAnswers,
  PersonalDictionaryQuery,
  PersonalHistoryPage,
  RoomThemeId,
} from '@soon/shared';
import { AccountService } from './account.service';
import { historyPath, isCanonicalHistoryPath } from './history-route';

export interface AccountAccess {
  accountId: string;
  identityVersion: number;
  dataVersion: number;
}

export interface DictionaryPosition {
  entryId: string;
  questionId: string;
}

export interface DictionaryMemory {
  draft: string;
  themeId: RoomThemeId | undefined;
  query: Pick<PersonalDictionaryQuery, 'q' | 'themeId'>;
  entries: PersonalAnswers[];
  access: AccountAccess | null;
  loadedPages: number;
  nextCursor: string | null;
  scrollY: number;
  focus: DictionaryPosition | null;
}

export interface HistoryMemory {
  entryId: string;
  questionId: string;
  page: PersonalHistoryPage | null;
  access: AccountAccess | null;
  loadedPages: number;
  scrollY: number;
  focusEntryId: string | null;
}

interface Journey {
  ownerId: string;
  dictionary: DictionaryMemory | null;
  history: HistoryMemory | null;
  sourceEntryId: string | null;
}

/** A short-lived navigation chain. Nothing here is written to browser storage or history. */
@Injectable({ providedIn: 'root' })
export class DictionaryNavigationStateService {
  private readonly accounts = inject(AccountService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly journey = signal<Journey | null>(null);
  private expiry: ReturnType<typeof setTimeout> | undefined;
  private restoreFrame = 0;
  private restoreGeneration = 0;
  private lastScrollNavigation = 0;

  constructor() {
    effect(() => {
      const known = this.accounts.known();
      const ownerId = this.accounts.account()?.id;
      this.accounts.identityVersion();
      this.accounts.dataVersion();
      untracked(() => {
        const journey = this.journey();
        if (!journey) return;
        if (known && ownerId !== journey.ownerId) {
          this.clear();
          return;
        }
        this.journey.set({
          ...journey,
          dictionary:
            journey.dictionary && !this.hasAccess(journey.dictionary.access)
              ? { ...journey.dictionary, entries: [], access: null, nextCursor: null }
              : journey.dictionary,
          history:
            journey.history && !this.hasAccess(journey.history.access)
              ? { ...journey.history, page: null, access: null }
              : journey.history,
        });
      });
    });
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (event instanceof NavigationStart) {
        this.cancelPositionRestore();
        if (event.url === '/account/dictionary') {
          const journey = this.journey();
          if (journey) this.journey.set({ ...journey, sourceEntryId: null });
        }
        const history = this.journey()?.history;
        if (
          isCanonicalHistoryPath(event.url) &&
          history &&
          event.url !== historyPath(history.entryId, history.questionId)
        )
          this.clear();
        const source = this.journey()?.sourceEntryId;
        if (
          event.url !== '/account/dictionary' &&
          !isCanonicalHistoryPath(event.url) &&
          (!source || event.url !== `/account/answers/${encodeURIComponent(source)}`)
        )
          this.clear();
      } else if (event instanceof Scroll) {
        this.lastScrollNavigation = event.routerEvent.id;
      }
    });
    this.destroyRef.onDestroy(() => {
      this.clear();
      this.cancelPositionRestore();
    });
  }

  access(): AccountAccess | null {
    const accountId = this.accounts.account()?.id;
    return this.accounts.known() && accountId
      ? {
          accountId,
          identityVersion: this.accounts.identityVersion(),
          dataVersion: this.accounts.dataVersion(),
        }
      : null;
  }

  hasAccess(access: AccountAccess | null): boolean {
    const current = this.access();
    return Boolean(
      access &&
      current &&
      current.accountId === access.accountId &&
      current.identityVersion === access.identityVersion &&
      current.dataVersion === access.dataVersion,
    );
  }

  private ownedJourney(): Journey | null {
    const journey = this.journey();
    if (!journey) return null;
    if (this.accounts.known() && this.accounts.account()?.id !== journey.ownerId) return null;
    return journey;
  }

  dictionary(): DictionaryMemory | null {
    const state = this.ownedJourney()?.dictionary;
    if (!state) return null;
    return this.hasAccess(state.access)
      ? state
      : { ...state, entries: [], access: null, nextCursor: null };
  }

  ownerId(): string | null {
    return this.ownedJourney()?.ownerId ?? null;
  }

  history(entryId: string, questionId: string): HistoryMemory | null {
    const state = this.ownedJourney()?.history;
    if (!state || state.entryId !== entryId || state.questionId !== questionId) return null;
    return this.hasAccess(state.access) ? state : { ...state, page: null, access: null };
  }

  rememberDictionary(state: DictionaryMemory): void {
    const access = this.access();
    if (!access || !this.hasAccess(state.access)) return;
    const journey = this.ownedJourney();
    this.journey.set({
      ownerId: access.accountId,
      dictionary: state,
      history: journey?.history ?? null,
      sourceEntryId: null,
    });
    this.renewExpiry();
  }

  beginHistory(entryId: string, questionId: string): void {
    const access = this.access();
    if (!access) return;
    const journey = this.ownedJourney();
    const history = journey?.history;
    this.journey.set({
      ownerId: access.accountId,
      dictionary: journey?.dictionary ?? null,
      history:
        history?.entryId === entryId && history.questionId === questionId
          ? { ...history, scrollY: 0, focusEntryId: null }
          : {
              entryId,
              questionId,
              page: null,
              access: null,
              loadedPages: 1,
              scrollY: 0,
              focusEntryId: null,
            },
      sourceEntryId: null,
    });
    this.renewExpiry();
  }

  rememberHistory(state: HistoryMemory): void {
    const access = this.access();
    if (!access || !this.hasAccess(state.access)) return;
    const journey = this.ownedJourney();
    this.journey.set({
      ownerId: access.accountId,
      dictionary: journey?.dictionary ?? null,
      history: state,
      sourceEntryId: journey?.sourceEntryId ?? null,
    });
    this.renewExpiry();
  }

  beginSource(entryId: string): void {
    const journey = this.ownedJourney();
    if (!journey?.history || !this.access()) return;
    this.journey.set({ ...journey, sourceEntryId: entryId });
    this.renewExpiry();
  }

  sourceReturn(entryId: string): string | null {
    const journey = this.ownedJourney();
    const history = journey?.history;
    return this.access() && journey?.sourceEntryId === entryId && history
      ? historyPath(history.entryId, history.questionId)
      : null;
  }

  private renewExpiry(): void {
    if (this.expiry !== undefined) clearTimeout(this.expiry);
    this.expiry = setTimeout(
      () => {
        const journey = this.journey();
        if (journey)
          this.journey.set({
            ...journey,
            dictionary: journey.dictionary
              ? { ...journey.dictionary, entries: [], access: null, nextCursor: null }
              : null,
            history: journey.history ? { ...journey.history, page: null, access: null } : null,
          });
        this.expiry = undefined;
      },
      5 * 60 * 1000,
    );
  }

  clear(): void {
    this.journey.set(null);
    if (this.expiry !== undefined) clearTimeout(this.expiry);
    this.expiry = undefined;
  }

  cancelPositionRestore(): void {
    this.restoreGeneration += 1;
    cancelAnimationFrame(this.restoreFrame);
  }

  /** Called after rendering; wait for the router's top scroll before restoring a return position. */
  restorePosition(
    host: HTMLElement,
    scrollY: number,
    findTarget: () => HTMLElement | null,
    current: () => boolean,
  ): void {
    this.cancelPositionRestore();
    const generation = this.restoreGeneration;
    const navigationId =
      this.router.currentNavigation()?.id ?? this.router.lastSuccessfulNavigation()?.id ?? 0;
    const focusedBefore = host.ownerDocument.activeElement;
    let frames = 0;
    const restore = (): void => {
      if (generation !== this.restoreGeneration || !current() || !host.isConnected) return;
      // Scroll is emitted on the next task. The frame limit also supports configurations without it.
      if (this.lastScrollNavigation < navigationId && frames++ < 8) {
        this.restoreFrame = requestAnimationFrame(restore);
        return;
      }
      if (
        host.ownerDocument.activeElement !== focusedBefore &&
        host.ownerDocument.activeElement !== host.ownerDocument.body
      )
        return;
      window.scrollTo({ top: scrollY, behavior: 'instant' });
      const target = findTarget();
      if (target) target.focus({ preventScroll: true });
      else host.querySelector<HTMLElement>('h1')?.focus();
    };
    this.restoreFrame = requestAnimationFrame(restore);
  }
}
