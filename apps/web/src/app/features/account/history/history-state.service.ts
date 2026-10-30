import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { Subject } from 'rxjs';
import { isHistoryQuestionId } from '@soon/shared';
import type { PersonalHistoryPage } from '@soon/shared';
import { AccountService, type AccountReadAccess } from '../../../core/account/account.service';
import { accountError } from '../../../core/account/account-errors';
import { DictionaryNavigationStateService } from '../../../core/account/dictionary-navigation-state.service';
import type { HistoryMemory } from '../../../core/account/dictionary-navigation-state.service';
import { historyPath, isPersonalEntryId } from '../../../core/account/history-route';
import { historyScale, historyTicks } from './history-display';

type HistoryPosition = Pick<HistoryMemory, 'scrollY' | 'focusEntryId'>;

export interface HistoryPageRequest {
  isCurrent(): boolean;
}

export type HistoryViewEvent =
  | { type: 'cancelRestore' }
  | { type: 'focusHeading' }
  | { type: 'loadStarted'; request: HistoryPageRequest }
  | { type: 'pageAppended'; request: HistoryPageRequest; entryId: string }
  | { type: 'restorePosition'; position: HistoryPosition; isCurrent: () => boolean };

/** Page-scoped history of one saved situation; DOM, rendering and navigation belong to the component. */
@Injectable()
export class HistoryStateService {
  private readonly accounts = inject(AccountService);
  private readonly navigation = inject(DictionaryNavigationStateService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly viewEvents = new Subject<HistoryViewEvent>();
  readonly viewEvents$ = this.viewEvents.asObservable();
  private readonly parameters = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly snapshot = signal<PersonalHistoryPage | null>(null);
  private readonly snapshotAccess = signal<AccountReadAccess | null>(null);
  private readonly loadedPages = signal(0);
  readonly entryId = computed(() => this.parameters().get('entryId') ?? '');
  readonly questionId = computed(() => this.parameters().get('questionId') ?? '');
  readonly returnTo = computed(() => historyPath(this.entryId(), this.questionId()));
  readonly page = computed(() =>
    this.accounts.hasReadAccess(this.snapshotAccess()) ? this.snapshot() : null,
  );
  readonly records = computed(() => {
    const page = this.page();
    return (
      page?.entries.map((entry) => ({
        ...entry,
        scale: historyScale(page.question, entry.answer),
      })) ?? []
    );
  });
  readonly ticks = computed(() => {
    const page = this.page();
    return page ? historyTicks(page.question) : [];
  });
  private readonly _loading = signal(true);
  readonly loading = this._loading.asReadonly();
  private readonly _loadingMore = signal(false);
  readonly loadingMore = this._loadingMore.asReadonly();
  private readonly _error = signal('');
  readonly error = this._error.asReadonly();
  private readonly _unavailable = signal(false);
  readonly unavailable = this._unavailable.asReadonly();
  private readonly _cursorUnavailable = signal(false);
  readonly cursorUnavailable = this._cursorUnavailable.asReadonly();
  private request = 0;
  private verification = 0;
  private failedBefore: string | undefined;
  private failedPages = 1;
  private desiredPages = 1;
  private routeKey = '';
  private confirmedOwnerId: string | null | undefined;
  private focusEntryId: string | null = null;
  private returnPosition: HistoryPosition | null = null;

  constructor() {
    if (this.navigation.history(this.entryId(), this.questionId()))
      this.confirmedOwnerId = this.navigation.ownerId();
    effect(() => {
      const entryId = this.entryId();
      const questionId = this.questionId();
      const known = this.accounts.known();
      const account = this.accounts.account();
      this.accounts.identityVersion();
      this.accounts.dataVersion();
      untracked(() => {
        if (known) {
          const ownerId = account?.id ?? null;
          if (ownerId !== this.confirmedOwnerId) {
            this.desiredPages = 1;
            this.loadedPages.set(0);
            this.focusEntryId = null;
            this.returnPosition = null;
          }
          this.confirmedOwnerId = ownerId;
        }
        const key = `${entryId}/${questionId}`;
        const routeChanged = key !== this.routeKey;
        if (routeChanged) {
          this.routeKey = key;
          this.desiredPages = 1;
          this.focusEntryId = null;
          this.returnPosition = null;
        } else this.desiredPages = Math.max(this.desiredPages, this.loadedPages());
        const memory = routeChanged ? this.navigation.history(entryId, questionId) : null;
        if (memory) {
          this.desiredPages = Math.max(1, memory.loadedPages);
          this.returnPosition = { scrollY: memory.scrollY, focusEntryId: memory.focusEntryId };
        }
        this.invalidate();
        if (!isPersonalEntryId(entryId) || !isHistoryQuestionId(questionId)) {
          this._loading.set(false);
          this._unavailable.set(true);
        } else if (known && account) {
          if (memory?.page && this.accounts.hasReadAccess(memory.access)) {
            this.snapshot.set(memory.page);
            this.snapshotAccess.set(memory.access);
            this.loadedPages.set(memory.loadedPages);
            this._loading.set(false);
            this.restoreReturnPosition();
          } else void this.loadPage(undefined, this.desiredPages);
        } else if (!known) void this.checkAccess();
        else this._loading.set(false);
        if (routeChanged && !memory) this.viewEvents.next({ type: 'focusHeading' });
      });
    });
    this.destroyRef.onDestroy(() => {
      this.request += 1;
      this.verification += 1;
      this.clearSnapshot();
      this.viewEvents.complete();
    });
  }

  private clearSnapshot(): void {
    this.snapshot.set(null);
    this.snapshotAccess.set(null);
    this.loadedPages.set(0);
  }

  private invalidate(): void {
    this.request += 1;
    this.verification += 1;
    this.clearSnapshot();
    this._loading.set(!this.accounts.known() || this.accounts.account() !== null);
    this._loadingMore.set(false);
    this._error.set('');
    this._unavailable.set(false);
    this._cursorUnavailable.set(false);
    this.failedBefore = undefined;
    this.viewEvents.next({ type: 'cancelRestore' });
  }

  private async checkAccess(): Promise<void> {
    const verification = ++this.verification;
    const routeKey = this.routeKey;
    const identityVersion = this.accounts.identityVersion();
    this._loading.set(true);
    try {
      await this.accounts.refresh();
    } catch (error) {
      if (
        !this.destroyRef.destroyed &&
        verification === this.verification &&
        routeKey === this.routeKey &&
        identityVersion === this.accounts.identityVersion()
      ) {
        this._loading.set(false);
        this._error.set(accountError(error));
      }
    }
  }

  private sameSituation(left: PersonalHistoryPage, right: PersonalHistoryPage): boolean {
    return (
      left.questionSetVersion === right.questionSetVersion &&
      (['id', 'context', 'text', 'minMinutes', 'maxMinutes', 'step'] as const).every(
        (field) => left.question[field] === right.question[field],
      )
    );
  }

  private async loadPage(before?: string, pages = 1): Promise<void> {
    const access = this.accounts.readAccess();
    if (!access || this.destroyRef.destroyed) return;
    const entryId = this.entryId();
    const questionId = this.questionId();
    const request = ++this.request;
    const current = (): boolean =>
      !this.destroyRef.destroyed &&
      request === this.request &&
      this.entryId() === entryId &&
      this.questionId() === questionId &&
      this.accounts.hasReadAccess(access);
    const pageRequest: HistoryPageRequest = { isCurrent: current };
    this.viewEvents.next({ type: 'loadStarted', request: pageRequest });
    this._loading.set(before === undefined);
    this._loadingMore.set(before !== undefined);
    this._error.set('');
    this._unavailable.set(false);
    this._cursorUnavailable.set(false);
    let cursor = before;
    try {
      for (let index = 0; index < pages; index += 1) {
        this.failedBefore = cursor;
        this.failedPages = pages - index;
        const result = await this.accounts.history(
          entryId,
          questionId,
          cursor === undefined ? {} : { before: cursor },
        );
        if (!current()) return;
        const previous = cursor === undefined ? null : this.snapshot();
        // A cursor is valid only for the same saved situation; otherwise pages must not be merged.
        if (previous && !this.sameSituation(previous, result)) {
          this.clearSnapshot();
          this._cursorUnavailable.set(true);
          this.desiredPages = 1;
          this._error.set('История изменилась. Обнови её, чтобы продолжить.');
          return;
        }
        const entries = previous?.entries ?? [];
        const seen = new Set(entries.map((entry) => entry.entryId));
        const added = result.entries.filter((entry) => {
          if (seen.has(entry.entryId)) return false;
          seen.add(entry.entryId);
          return true;
        });
        this.snapshot.set({ ...result, entries: [...entries, ...added] });
        this.snapshotAccess.set(access);
        this.loadedPages.update((value) => (cursor === undefined ? 1 : value + 1));
        if (before !== undefined && pages === 1 && added[0]) {
          this.viewEvents.next({
            type: 'pageAppended',
            request: pageRequest,
            entryId: added[0].entryId,
          });
        }
        if (!result.nextCursor) break;
        cursor = result.nextCursor;
      }
      this.desiredPages = Math.max(1, this.loadedPages());
      this.restoreReturnPosition();
    } catch (error) {
      if (!current()) return;
      if (error instanceof HttpErrorResponse && error.status === 404) {
        this.clearSnapshot();
        this.desiredPages = 1;
        if (cursor === undefined) this._unavailable.set(true);
        else {
          this._cursorUnavailable.set(true);
          this._error.set('Сохранённые записи изменились. Обнови историю, чтобы продолжить.');
        }
      } else if (error instanceof HttpErrorResponse && error.status === 400) {
        this._error.set(
          'Не удалось открыть историю. Проверь ссылку и попробуй загрузить ответы снова.',
        );
      } else this._error.set(accountError(error));
      if (this.snapshot()) this.restoreReturnPosition();
    } finally {
      if (current()) {
        this._loading.set(false);
        this._loadingMore.set(false);
      }
    }
  }

  async showMore(): Promise<void> {
    const before = this.page()?.nextCursor;
    if (before && !this.loading() && !this.loadingMore() && !this.cursorUnavailable())
      await this.loadPage(before);
  }

  async retry(): Promise<void> {
    if (this.loading() || this.loadingMore()) return;
    if (!this.accounts.known()) {
      await this.checkAccess();
      return;
    }
    if (!this.accounts.account()) return;
    if (this.cursorUnavailable() || this.unavailable()) {
      this.invalidate();
      await this.loadPage();
    } else await this.loadPage(this.failedBefore, this.failedPages);
  }

  /** Stores the accessible page for a return from the dictionary or a personal source entry. */
  remember(scrollY: number): void {
    const page = this.page();
    const access = this.snapshotAccess();
    if (!page || !this.accounts.hasReadAccess(access)) return;
    this.navigation.rememberHistory({
      entryId: this.entryId(),
      questionId: this.questionId(),
      page,
      access,
      loadedPages: this.loadedPages(),
      scrollY,
      focusEntryId: this.focusEntryId,
    });
  }

  /** Returns false when no accessible page can be restored after opening the source entry. */
  rememberSource(entryId: string, scrollY: number): boolean {
    if (!this.page()) return false;
    this.focusEntryId = entryId;
    this.remember(scrollY);
    return true;
  }

  private restoreReturnPosition(): void {
    const position = this.returnPosition;
    if (!position) return;
    this.returnPosition = null;
    const access = this.snapshotAccess();
    const routeKey = this.routeKey;
    this.viewEvents.next({
      type: 'restorePosition',
      position,
      isCurrent: () =>
        !this.destroyRef.destroyed &&
        this.routeKey === routeKey &&
        this.accounts.hasReadAccess(access),
    });
  }
}
