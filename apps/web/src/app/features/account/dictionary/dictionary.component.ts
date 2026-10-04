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
import { RouterLink } from '@angular/router';
import { ROOM_THEMES, normalizeDictionarySearch, roomThemeForVersion } from '@soon/shared';
import type { PersonalAnswers, PersonalDictionaryQuery, RoomThemeId } from '@soon/shared';
import { AccountService } from '../../../core/account/account.service';
import { accountError } from '../../../core/account/account-errors';
import { themeTitle } from '../../../shared/themes/theme-presentation';
import { formatRange } from '../../../shared/time/time-format';
import { dictionaryCards } from './dictionary-cards';

interface DictionaryAccess {
  accountId: string;
  identityVersion: number;
  dataVersion: number;
}

type DictionaryFilters = Pick<PersonalDictionaryQuery, 'q' | 'themeId'>;

@Component({
  selector: 'app-dictionary',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink],
  templateUrl: './dictionary.component.html',
  styleUrl: './dictionary.component.css',
})
export class DictionaryComponent {
  protected readonly accounts = inject(AccountService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly snapshots = signal<PersonalAnswers[]>([]);
  private readonly snapshotAccess = signal<DictionaryAccess | null>(null);
  private readonly appliedQuery = signal<DictionaryFilters>({});
  private readonly confirmedAccountId = signal<string | null | undefined>(undefined);
  protected readonly filtersAvailable = computed(
    () =>
      this.accounts.account() !== null ||
      (!this.accounts.known() && typeof this.confirmedAccountId() === 'string'),
  );
  protected readonly searchDraft = signal('');
  protected readonly selectedTheme = signal<RoomThemeId | undefined>(undefined);
  protected readonly themes = ROOM_THEMES;
  protected readonly hasFilters = computed(
    () =>
      Boolean(normalizeDictionarySearch(this.searchDraft())) || this.selectedTheme() !== undefined,
  );
  protected readonly canResetFilters = computed(
    () => this.searchDraft() !== '' || this.selectedTheme() !== undefined,
  );
  protected readonly loading = signal(true);
  protected readonly loadingMore = signal(false);
  protected readonly error = signal('');
  protected readonly cursorUnavailable = signal(false);
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly themeTitle = themeTitle;
  protected readonly format = formatRange;
  protected readonly rounds = computed(() => {
    const access = this.snapshotAccess();
    if (!access || !this.hasAccess(access)) return [];
    const query = this.appliedQuery();
    return this.snapshots()
      .filter((entry) => this.matchesTheme(entry, query))
      .map((entry) => ({ entry, cards: dictionaryCards(entry, query.q) }))
      .filter((round) => round.cards.length > 0);
  });
  protected readonly cardCount = computed(() =>
    this.rounds().reduce((count, round) => count + round.cards.length, 0),
  );
  private request = 0;
  private verification = 0;
  private failedBefore: string | undefined;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    effect(() => {
      const accountId = this.accounts.account()?.id;
      const known = this.accounts.known();
      this.accounts.identityVersion();
      this.accounts.dataVersion();
      untracked(() => {
        if (known) {
          const confirmedAccountId = accountId ?? null;
          if (this.confirmedAccountId() !== confirmedAccountId) {
            this.searchDraft.set('');
            this.selectedTheme.set(undefined);
          }
          this.confirmedAccountId.set(confirmedAccountId);
        }
        this.restartPage();
      });
    });
    afterNextRender(() => {
      this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    });
    this.destroyRef.onDestroy(() => {
      this.request += 1;
      this.verification += 1;
      this.cancelSearchTimer();
      this.clearSnapshots();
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
    this.loadingMore.set(false);
    this.error.set('');
    this.cursorUnavailable.set(false);
    this.failedBefore = undefined;
    this.loading.set(!this.accounts.known() || this.accounts.account() !== null);
  }

  private restartPage(): void {
    this.cancelSearchTimer();
    this.invalidateResults();
    this.appliedQuery.set(this.draftQuery());
    if (this.accounts.known() && this.accounts.account()) void this.loadPage();
    else if (!this.accounts.known()) void this.checkAccess();
  }

  protected changeSearch(value: string): void {
    this.searchDraft.set(value);
    this.cancelSearchTimer();
    this.invalidateResults();
    this.searchTimer = setTimeout(() => {
      this.searchTimer = undefined;
      if (!this.destroyRef.destroyed) this.restartPage();
    }, 300);
  }

  protected submitSearch(event: Event): void {
    event.preventDefault();
    this.restartPage();
  }

  protected chooseTheme(themeId: RoomThemeId | undefined): void {
    this.selectedTheme.set(themeId);
    this.restartPage();
  }

  protected resetFilters(): void {
    this.searchDraft.set('');
    this.selectedTheme.set(undefined);
    this.restartPage();
    this.host.nativeElement
      .querySelector<HTMLInputElement>('#dictionary-search')
      ?.focus({ preventScroll: true });
  }

  private hasAccess(access: DictionaryAccess): boolean {
    return (
      this.accounts.known() &&
      this.accounts.account()?.id === access.accountId &&
      this.accounts.identityVersion() === access.identityVersion &&
      this.accounts.dataVersion() === access.dataVersion
    );
  }

  private clearSnapshots(): void {
    this.snapshots.set([]);
    this.snapshotAccess.set(null);
    this.nextCursor.set(null);
  }

  private async checkAccess(): Promise<void> {
    const verification = ++this.verification;
    const identityVersion = this.accounts.identityVersion();
    this.loading.set(true);
    this.error.set('');
    try {
      await this.accounts.refresh();
    } catch (error) {
      if (
        !this.destroyRef.destroyed &&
        verification === this.verification &&
        identityVersion === this.accounts.identityVersion()
      ) {
        this.loading.set(false);
        this.error.set(accountError(error));
      }
    }
  }

  private async loadPage(before?: string): Promise<void> {
    const accountId = this.accounts.account()?.id;
    if (!accountId || !this.accounts.known() || this.destroyRef.destroyed) return;
    const access: DictionaryAccess = {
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
      this.hasAccess(access);
    const document = this.host.nativeElement.ownerDocument;
    const focusedBefore = document.activeElement;
    this.loading.set(before === undefined);
    this.loadingMore.set(before !== undefined);
    this.error.set('');
    this.cursorUnavailable.set(false);
    this.failedBefore = before;
    try {
      const result = await this.accounts.dictionary({
        ...query,
        ...(before !== undefined ? { before } : {}),
      });
      if (!current()) return;
      const entries = before === undefined ? [] : this.snapshots();
      const seen = new Set(entries.map((entry) => entry.id));
      const added = result.entries.filter((entry) => {
        if (seen.has(entry.id)) return false;
        seen.add(entry.id);
        return true;
      });
      this.snapshotAccess.set(access);
      this.snapshots.set([...entries, ...added]);
      this.nextCursor.set(result.nextCursor);
      const firstAdded = added.find(
        (entry) => this.matchesTheme(entry, query) && dictionaryCards(entry, query.q).length > 0,
      );
      if (before !== undefined && firstAdded && !focusedBefore?.closest('.dictionary-filters')) {
        afterNextRender(
          () => {
            if (
              current() &&
              (document.activeElement === focusedBefore || document.activeElement === document.body)
            ) {
              this.host.nativeElement
                .querySelector<HTMLElement>('#dictionary-round-' + firstAdded.id)
                ?.focus();
            }
          },
          { injector: this.injector },
        );
      }
    } catch (error) {
      if (!current()) return;
      if (before !== undefined && error instanceof HttpErrorResponse && error.status === 404) {
        this.clearSnapshots();
        this.cursorUnavailable.set(true);
        this.error.set('Список сохранённых раундов изменился. Обнови словарик, чтобы продолжить.');
      } else if (error instanceof HttpErrorResponse && error.status === 400) {
        this.error.set(
          'Не удалось применить фильтры. Проверь фразу (до 80 символов) и тему, затем попробуй ещё раз.',
        );
      } else {
        const message = accountError(error);
        this.error.set(
          message === 'Не удалось связаться с сервером. Проверь подключение и попробуй ещё раз.'
            ? 'Не удалось загрузить словарик. Проверь подключение и попробуй ещё раз.'
            : message,
        );
      }
    } finally {
      if (current()) {
        this.loading.set(false);
        this.loadingMore.set(false);
      }
    }
  }

  protected async showMore(): Promise<void> {
    const before = this.nextCursor();
    if (!before || this.loading() || this.loadingMore() || this.cursorUnavailable()) return;
    await this.loadPage(before);
  }

  protected async retry(): Promise<void> {
    if (this.loading() || this.loadingMore()) return;
    if (!this.accounts.known()) {
      await this.checkAccess();
      return;
    }
    if (!this.accounts.account()) return;
    if (this.cursorUnavailable()) {
      this.restartPage();
    } else await this.loadPage(this.failedBefore);
  }
}
