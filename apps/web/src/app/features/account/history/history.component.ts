import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationStart, Router, RouterLink } from '@angular/router';
import { dictionaryPhrase, isHistoryQuestionId } from '@soon/shared';
import type { PersonalHistoryPage, Question } from '@soon/shared';
import { AccountService } from '../../../core/account/account.service';
import { accountError } from '../../../core/account/account-errors';
import { DictionaryNavigationStateService } from '../../../core/account/dictionary-navigation-state.service';
import type {
  AccountAccess,
  HistoryMemory,
} from '../../../core/account/dictionary-navigation-state.service';
import { historyPath, isPersonalEntryId } from '../../../core/account/history-route';
import { themeTitle } from '../../../shared/themes/theme-presentation';
import { formatRange } from '../../../shared/time/time-format';
import { historyScale, historyTicks } from './history-display';

@Component({
  selector: 'app-history',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink],
  templateUrl: './history.component.html',
  styleUrl: './history.component.css',
})
export class HistoryComponent {
  protected readonly accounts = inject(AccountService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly navigation = inject(DictionaryNavigationStateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly parameters = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly snapshot = signal<PersonalHistoryPage | null>(null);
  private readonly snapshotAccess = signal<AccountAccess | null>(null);
  private readonly loadedPages = signal(0);
  protected readonly entryId = computed(() => this.parameters().get('entryId') ?? '');
  protected readonly questionId = computed(() => this.parameters().get('questionId') ?? '');
  protected readonly returnTo = computed(() => historyPath(this.entryId(), this.questionId()));
  protected readonly page = computed(() =>
    this.navigation.hasAccess(this.snapshotAccess()) ? this.snapshot() : null,
  );
  protected readonly records = computed(() => {
    const page = this.page();
    return (
      page?.entries.map((entry) => ({
        ...entry,
        scale: historyScale(page.question, entry.answer),
      })) ?? []
    );
  });
  protected readonly ticks = computed(() =>
    this.page() ? historyTicks(this.page()!.question) : [],
  );
  protected readonly loading = signal(true);
  protected readonly loadingMore = signal(false);
  protected readonly error = signal('');
  protected readonly unavailable = signal(false);
  protected readonly cursorUnavailable = signal(false);
  protected readonly phrase = dictionaryPhrase;
  protected readonly themeTitle = themeTitle;
  protected readonly format = formatRange;
  private request = 0;
  private verification = 0;
  private failedBefore: string | undefined;
  private failedPages = 1;
  private desiredPages = 1;
  private routeKey = '';
  private confirmedOwnerId: string | null | undefined;
  private focusEntryId: string | null = null;
  private returnPosition: Pick<HistoryMemory, 'scrollY' | 'focusEntryId'> | null = null;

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
          this.loading.set(false);
          this.unavailable.set(true);
        } else if (known && account) {
          if (memory?.page && this.navigation.hasAccess(memory.access)) {
            this.snapshot.set(memory.page);
            this.snapshotAccess.set(memory.access);
            this.loadedPages.set(memory.loadedPages);
            this.loading.set(false);
            this.restoreReturnPosition();
          } else void this.loadPage(undefined, this.desiredPages);
        } else if (!known) void this.checkAccess();
        else this.loading.set(false);
        if (routeChanged && !memory) this.focusHeading();
      });
    });
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (
        event instanceof NavigationStart &&
        (event.url === '/account/dictionary' || /^\/account\/answers\/[0-9a-f-]+$/i.test(event.url))
      )
        this.remember();
    });
    this.destroyRef.onDestroy(() => {
      this.request += 1;
      this.verification += 1;
      this.clearSnapshot();
      this.navigation.cancelPositionRestore();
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
    this.loading.set(!this.accounts.known() || this.accounts.account() !== null);
    this.loadingMore.set(false);
    this.error.set('');
    this.unavailable.set(false);
    this.cursorUnavailable.set(false);
    this.failedBefore = undefined;
    this.navigation.cancelPositionRestore();
  }

  private async checkAccess(): Promise<void> {
    const verification = ++this.verification;
    const routeKey = this.routeKey;
    const identityVersion = this.accounts.identityVersion();
    this.loading.set(true);
    try {
      await this.accounts.refresh();
    } catch (error) {
      if (
        !this.destroyRef.destroyed &&
        verification === this.verification &&
        routeKey === this.routeKey &&
        identityVersion === this.accounts.identityVersion()
      ) {
        this.loading.set(false);
        this.error.set(accountError(error));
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
    const access = this.navigation.access();
    if (!access || this.destroyRef.destroyed) return;
    const entryId = this.entryId();
    const questionId = this.questionId();
    const request = ++this.request;
    const current = (): boolean =>
      !this.destroyRef.destroyed &&
      request === this.request &&
      this.entryId() === entryId &&
      this.questionId() === questionId &&
      this.navigation.hasAccess(access);
    const document = this.host.nativeElement.ownerDocument;
    const focusedBefore = document.activeElement;
    this.loading.set(before === undefined);
    this.loadingMore.set(before !== undefined);
    this.error.set('');
    this.unavailable.set(false);
    this.cursorUnavailable.set(false);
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
        if (previous && !this.sameSituation(previous, result)) {
          this.clearSnapshot();
          this.cursorUnavailable.set(true);
          this.desiredPages = 1;
          this.error.set('История изменилась. Обнови её, чтобы продолжить.');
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
          const addedId = added[0].entryId;
          afterNextRender(
            () => {
              if (
                current() &&
                (document.activeElement === focusedBefore ||
                  document.activeElement === document.body)
              )
                this.host.nativeElement
                  .querySelector<HTMLElement>('#history-record-' + addedId)
                  ?.focus();
            },
            { injector: this.injector },
          );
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
        if (cursor === undefined) this.unavailable.set(true);
        else {
          this.cursorUnavailable.set(true);
          this.error.set('Сохранённые записи изменились. Обнови историю, чтобы продолжить.');
        }
      } else if (error instanceof HttpErrorResponse && error.status === 400) {
        this.error.set(
          'Не удалось открыть историю. Проверь ссылку и попробуй загрузить ответы снова.',
        );
      } else this.error.set(accountError(error));
      if (this.snapshot()) this.restoreReturnPosition();
    } finally {
      if (current()) {
        this.loading.set(false);
        this.loadingMore.set(false);
      }
    }
  }

  protected async showMore(): Promise<void> {
    const before = this.page()?.nextCursor;
    if (before && !this.loading() && !this.loadingMore() && !this.cursorUnavailable())
      await this.loadPage(before);
  }

  protected tickPosition(question: Question, value: number): number {
    const span = question.maxMinutes - question.minMinutes;
    return span === 0 ? 0 : ((value - question.minMinutes) / span) * 100;
  }

  protected async retry(): Promise<void> {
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

  private remember(): void {
    const page = this.page();
    const access = this.snapshotAccess();
    if (!page || !this.navigation.hasAccess(access)) return;
    this.navigation.rememberHistory({
      entryId: this.entryId(),
      questionId: this.questionId(),
      page,
      access,
      loadedPages: this.loadedPages(),
      scrollY: window.scrollY,
      focusEntryId: this.focusEntryId,
    });
  }

  protected openSource(event: MouseEvent, entryId: string): void {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    if (!this.page()) return;
    this.focusEntryId = entryId;
    this.remember();
    this.navigation.beginSource(entryId);
    void this.router.navigateByUrl(`/account/answers/${encodeURIComponent(entryId)}`);
  }

  private focusHeading(): void {
    afterNextRender(
      () => {
        if (!this.destroyRef.destroyed)
          this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  private restoreReturnPosition(): void {
    const position = this.returnPosition;
    if (!position) return;
    this.returnPosition = null;
    const access = this.snapshotAccess();
    const routeKey = this.routeKey;
    afterNextRender(
      () =>
        this.navigation.restorePosition(
          this.host.nativeElement,
          position.scrollY,
          () =>
            position.focusEntryId
              ? this.host.nativeElement.querySelector<HTMLElement>(
                  '#history-source-' + position.focusEntryId,
                )
              : null,
          () =>
            !this.destroyRef.destroyed &&
            this.routeKey === routeKey &&
            this.navigation.hasAccess(access),
        ),
      { injector: this.injector },
    );
  }
}
