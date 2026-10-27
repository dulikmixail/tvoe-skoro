import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Subject } from 'rxjs';
import { normalizeDictionarySearch, roomThemeForVersion } from '@soon/shared';
import type { PersonalAnswers, PersonalDictionaryQuery, RoomThemeId } from '@soon/shared';
import { AccountService } from '../../../core/account/account.service';
import { accountError } from '../../../core/account/account-errors';
import { DictionaryNavigationStateService } from '../../../core/account/dictionary-navigation-state.service';
import type {
  AccountAccess,
  DictionaryMemory,
} from '../../../core/account/dictionary-navigation-state.service';
import { dictionaryCards } from './dictionary-cards';

type DictionaryFilters = Pick<PersonalDictionaryQuery, 'q' | 'themeId'>;

export interface DictionaryPageRequest {
  isCurrent(): boolean;
}

export type DictionaryViewEvent =
  | { type: 'cancelRestore' }
  | { type: 'loadStarted'; request: DictionaryPageRequest }
  | { type: 'pageAppended'; request: DictionaryPageRequest; entryId: string }
  | {
      type: 'restorePosition';
      position: Pick<DictionaryMemory, 'scrollY' | 'focus'>;
      isCurrent: () => boolean;
    };

/** Page-scoped dictionary data and navigation memory; DOM and rendering belong to the component. */
@Injectable()
export class DictionaryStateService {
  private readonly accounts = inject(AccountService);
  private readonly navigation = inject(DictionaryNavigationStateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly viewEvents = new Subject<DictionaryViewEvent>();
  readonly viewEvents$ = this.viewEvents.asObservable();
  private readonly snapshots = signal<PersonalAnswers[]>([]);
  private readonly snapshotAccess = signal<AccountAccess | null>(null);
  private readonly loadedPages = signal(0);
  private readonly appliedQuery = signal<DictionaryFilters>({});
  private readonly confirmedAccountId = signal<string | null | undefined>(undefined);
  readonly filtersAvailable = computed(
    () =>
      this.accounts.account() !== null ||
      (!this.accounts.known() && typeof this.confirmedAccountId() === 'string'),
  );
  private readonly searchDraftState = signal('');
  readonly searchDraft = this.searchDraftState.asReadonly();
  private readonly selectedThemeState = signal<RoomThemeId | undefined>(undefined);
  readonly selectedTheme = this.selectedThemeState.asReadonly();
  readonly hasFilters = computed(
    () =>
      Boolean(normalizeDictionarySearch(this.searchDraft())) || this.selectedTheme() !== undefined,
  );
  readonly canResetFilters = computed(
    () => this.searchDraft() !== '' || this.selectedTheme() !== undefined,
  );
  private readonly loadingState = signal(true);
  readonly loading = this.loadingState.asReadonly();
  private readonly loadingMoreState = signal(false);
  readonly loadingMore = this.loadingMoreState.asReadonly();
  private readonly errorState = signal('');
  readonly error = this.errorState.asReadonly();
  private readonly cursorUnavailableState = signal(false);
  readonly cursorUnavailable = this.cursorUnavailableState.asReadonly();
  private readonly nextCursorState = signal<string | null>(null);
  readonly nextCursor = this.nextCursorState.asReadonly();
  readonly rounds = computed(() => {
    const access = this.snapshotAccess();
    if (!access || !this.navigation.hasAccess(access)) return [];
    const query = this.appliedQuery();
    return this.snapshots()
      .filter((entry) => this.matchesTheme(entry, query))
      .map((entry) => ({ entry, cards: dictionaryCards(entry, query.q) }))
      .filter((round) => round.cards.length > 0);
  });
  readonly cardCount = computed(() =>
    this.rounds().reduce((count, round) => count + round.cards.length, 0),
  );
  private request = 0;
  private verification = 0;
  private failedBefore: string | undefined;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private desiredPages = 1;
  private failedPages = 1;
  private returnPosition: Pick<DictionaryMemory, 'scrollY' | 'focus'> | null = null;

  readonly returning: boolean;

  constructor() {
    let memory = this.navigation.dictionary();
    this.returning = memory !== null;
    if (memory) {
      this.searchDraftState.set(memory.draft);
      this.selectedThemeState.set(memory.themeId);
      this.confirmedAccountId.set(this.navigation.ownerId());
      this.desiredPages = Math.max(1, memory.loadedPages);
      this.returnPosition = { scrollY: memory.scrollY, focus: memory.focus };
    }
    let initial = true;
    effect(() => {
      const accountId = this.accounts.account()?.id;
      const known = this.accounts.known();
      this.accounts.identityVersion();
      this.accounts.dataVersion();
      untracked(() => {
        if (known) {
          const confirmedAccountId = accountId ?? null;
          if (this.confirmedAccountId() !== confirmedAccountId) {
            this.searchDraftState.set('');
            this.selectedThemeState.set(undefined);
            this.desiredPages = 1;
            this.loadedPages.set(0);
            this.returnPosition = null;
          }
          this.confirmedAccountId.set(confirmedAccountId);
        }
        if (initial && memory && this.navigation.hasAccess(memory.access)) {
          this.appliedQuery.set(memory.query);
          this.snapshots.set(memory.entries);
          this.snapshotAccess.set(memory.access);
          this.nextCursorState.set(memory.nextCursor);
          this.loadedPages.set(memory.loadedPages);
          this.loadingState.set(false);
          this.restoreReturnPosition();
        } else this.restartPage(Math.max(this.desiredPages, this.loadedPages()));
        initial = false;
        memory = null;
      });
    });
    this.destroyRef.onDestroy(() => {
      this.request += 1;
      this.verification += 1;
      this.cancelSearchTimer();
      this.clearSnapshots();
      this.viewEvents.complete();
    });
  }

  private matchesTheme(entry: PersonalAnswers, query: DictionaryFilters): boolean {
    return (
      query.themeId === undefined ||
      roomThemeForVersion(entry.questionSetVersion)?.id === query.themeId
    );
  }

  private draftQuery(): DictionaryFilters {
    const q = normalizeDictionarySearch(this.searchDraft());
    const themeId = this.selectedTheme();
    return {
      ...(q ? { q } : {}),
      ...(themeId !== undefined ? { themeId } : {}),
    };
  }

  private cancelSearchTimer(): void {
    if (this.searchTimer !== undefined) clearTimeout(this.searchTimer);
    this.searchTimer = undefined;
  }

  private invalidateResults(): void {
    // Invalidate on every edit, before the debounce can send the next query.
    this.request += 1;
    this.verification += 1;
    this.clearSnapshots();
    this.loadingMoreState.set(false);
    this.errorState.set('');
    this.cursorUnavailableState.set(false);
    this.failedBefore = undefined;
    this.viewEvents.next({ type: 'cancelRestore' });
    this.loadingState.set(!this.accounts.known() || this.accounts.account() !== null);
  }

  private restartPage(pages = 1): void {
    this.desiredPages = Math.max(1, pages);
    this.cancelSearchTimer();
    this.invalidateResults();
    this.appliedQuery.set(this.draftQuery());
    if (this.accounts.known() && this.accounts.account())
      void this.loadPage(undefined, this.desiredPages);
    else if (!this.accounts.known()) void this.checkAccess();
  }

  changeSearch(value: string): void {
    this.returnPosition = null;
    this.desiredPages = 1;
    this.searchDraftState.set(value);
    this.cancelSearchTimer();
    this.invalidateResults();
    this.searchTimer = setTimeout(() => {
      this.searchTimer = undefined;
      if (!this.destroyRef.destroyed) this.restartPage();
    }, 300);
  }

  submitSearch(): void {
    this.returnPosition = null;
    this.restartPage();
  }

  chooseTheme(themeId: RoomThemeId | undefined): void {
    this.returnPosition = null;
    this.selectedThemeState.set(themeId);
    this.restartPage();
  }

  resetFilters(): void {
    this.returnPosition = null;
    this.searchDraftState.set('');
    this.selectedThemeState.set(undefined);
    this.restartPage();
  }

  private clearSnapshots(): void {
    this.snapshots.set([]);
    this.snapshotAccess.set(null);
    this.nextCursorState.set(null);
    this.loadedPages.set(0);
  }

  private async checkAccess(): Promise<void> {
    const verification = ++this.verification;
    const identityVersion = this.accounts.identityVersion();
    this.loadingState.set(true);
    this.errorState.set('');
    try {
      await this.accounts.refresh();
    } catch (error) {
      if (
        !this.destroyRef.destroyed &&
        verification === this.verification &&
        identityVersion === this.accounts.identityVersion()
      ) {
        this.loadingState.set(false);
        this.errorState.set(accountError(error));
      }
    }
  }

  private async loadPage(before?: string, pages = 1): Promise<void> {
    const accountId = this.accounts.account()?.id;
    if (!accountId || !this.accounts.known() || this.destroyRef.destroyed) return;
    const access: AccountAccess = {
      accountId,
      identityVersion: this.accounts.identityVersion(),
      dataVersion: this.accounts.dataVersion(),
    };
    const query = this.appliedQuery();
    const request = ++this.request;
    const current = (): boolean =>
      !this.destroyRef.destroyed &&
      request === this.request &&
      this.appliedQuery() === query &&
      this.navigation.hasAccess(access);
    const pageRequest: DictionaryPageRequest = { isCurrent: current };
    this.viewEvents.next({ type: 'loadStarted', request: pageRequest });
    this.loadingState.set(before === undefined);
    this.loadingMoreState.set(before !== undefined);
    this.errorState.set('');
    this.cursorUnavailableState.set(false);
    let cursor = before;
    try {
      for (let index = 0; index < pages; index += 1) {
        this.failedBefore = cursor;
        this.failedPages = pages - index;
        const result = await this.accounts.dictionary({
          ...query,
          ...(cursor !== undefined ? { before: cursor } : {}),
        });
        if (!current()) return;
        const entries = cursor === undefined ? [] : this.snapshots();
        const seen = new Set(entries.map((entry) => entry.id));
        const added = result.entries.filter((entry) => {
          if (seen.has(entry.id)) return false;
          seen.add(entry.id);
          return true;
        });
        this.snapshotAccess.set(access);
        this.snapshots.set([...entries, ...added]);
        this.nextCursorState.set(result.nextCursor);
        this.loadedPages.update((value) => (cursor === undefined ? 1 : value + 1));
        const firstAdded = added.find(
          (entry) => this.matchesTheme(entry, query) && dictionaryCards(entry, query.q).length > 0,
        );
        if (before !== undefined && pages === 1 && firstAdded) {
          this.viewEvents.next({
            type: 'pageAppended',
            request: pageRequest,
            entryId: firstAdded.id,
          });
        }
        if (!result.nextCursor) break;
        cursor = result.nextCursor;
      }
      this.desiredPages = Math.max(1, this.loadedPages());
      this.restoreReturnPosition();
    } catch (error) {
      if (!current()) return;
      if (cursor !== undefined && error instanceof HttpErrorResponse && error.status === 404) {
        this.clearSnapshots();
        this.desiredPages = 1;
        this.cursorUnavailableState.set(true);
        this.errorState.set(
          'Список сохранённых раундов изменился. Обнови словарик, чтобы продолжить.',
        );
      } else if (error instanceof HttpErrorResponse && error.status === 400) {
        this.errorState.set(
          'Не удалось применить фильтры. Проверь фразу (до 80 символов) и тему, затем попробуй ещё раз.',
        );
      } else {
        const message = accountError(error);
        this.errorState.set(
          message === 'Не удалось связаться с сервером. Проверь подключение и попробуй ещё раз.'
            ? 'Не удалось загрузить словарик. Проверь подключение и попробуй ещё раз.'
            : message,
        );
      }
      if (this.snapshots().length) this.restoreReturnPosition();
    } finally {
      if (current()) {
        this.loadingState.set(false);
        this.loadingMoreState.set(false);
      }
    }
  }

  async showMore(): Promise<void> {
    const before = this.nextCursor();
    if (!before || this.loading() || this.loadingMore() || this.cursorUnavailable()) return;
    await this.loadPage(before);
  }

  async retry(): Promise<void> {
    if (this.loading() || this.loadingMore()) return;
    if (!this.accounts.known()) {
      await this.checkAccess();
      return;
    }
    if (!this.accounts.account()) return;
    if (this.cursorUnavailable()) {
      this.restartPage();
    } else await this.loadPage(this.failedBefore, this.failedPages);
  }

  rememberForHistory(entryId: string, questionId: string, scrollY: number): boolean {
    const access = this.snapshotAccess();
    if (!access || !this.navigation.hasAccess(access)) return false;
    this.navigation.rememberDictionary({
      draft: this.searchDraft(),
      themeId: this.selectedTheme(),
      query: this.appliedQuery(),
      entries: this.snapshots(),
      access,
      loadedPages: this.loadedPages(),
      nextCursor: this.nextCursor(),
      scrollY,
      focus: { entryId, questionId },
    });
    return true;
  }

  private restoreReturnPosition(): void {
    const position = this.returnPosition;
    if (!position) return;
    this.returnPosition = null;
    const query = this.appliedQuery();
    const access = this.snapshotAccess();
    this.viewEvents.next({
      type: 'restorePosition',
      position,
      isCurrent: () =>
        !this.destroyRef.destroyed &&
        this.appliedQuery() === query &&
        this.navigation.hasAccess(access),
    });
  }
}
