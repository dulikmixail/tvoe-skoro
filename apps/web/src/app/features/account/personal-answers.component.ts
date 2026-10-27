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
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { dictionaryPhrase } from '@soon/shared';
import type { PersonalAnswers } from '@soon/shared';
import { AccountService } from '../../core/account/account.service';
import { accountError } from '../../core/account/account-errors';
import { DictionaryNavigationStateService } from '../../core/account/dictionary-navigation-state.service';
import type { AccountAccess } from '../../core/account/dictionary-navigation-state.service';
import { isPersonalEntryId } from '../../core/account/history-route';
import { ambiguousSubmission } from '../../core/http/request-errors';
import { formatRange } from '../../shared/time/time-format';
import { themeTitle } from '../../shared/themes/theme-presentation';

@Component({
  selector: 'app-personal-answers',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink],
  templateUrl: './personal-answers.component.html',
  styleUrl: './personal-answers.component.css',
})
export class PersonalAnswersComponent {
  protected readonly accounts = inject(AccountService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly navigation = inject(DictionaryNavigationStateService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly parameters = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly id = computed(() => this.parameters().get('id') ?? '');
  private readonly snapshot = signal<PersonalAnswers | null>(null);
  private readonly snapshotAccess = signal<AccountAccess | null>(null);
  protected readonly entry = computed(() =>
    this.navigation.hasAccess(this.snapshotAccess()) ? this.snapshot() : null,
  );
  protected readonly historyReturn = computed(() => this.navigation.sourceReturn(this.id()));
  protected readonly returnTo = computed(() => `/account/answers/${encodeURIComponent(this.id())}`);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly confirmDelete = signal(false);
  protected readonly now = signal(Date.now());
  protected readonly phrase = dictionaryPhrase;
  protected readonly themeTitle = themeTitle;
  private request = 0;
  private verification = 0;
  private operation = 0;
  private routeId = '';
  private focusOnLoad = false;
  private operationIdentityVersion = -1;
  private operationOwnerId: string | null | undefined;

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 30000);
    effect(() => {
      const id = this.id();
      const known = this.accounts.known();
      const account = this.accounts.account();
      const identityVersion = this.accounts.identityVersion();
      this.accounts.dataVersion();
      untracked(() => {
        const ownerId = account?.id ?? null;
        if (
          id !== this.routeId ||
          identityVersion !== this.operationIdentityVersion ||
          ownerId !== this.operationOwnerId
        ) {
          this.operation += 1;
          this.busy.set(false);
        }
        this.operationIdentityVersion = identityVersion;
        this.operationOwnerId = ownerId;
        if (id !== this.routeId) {
          this.routeId = id;
          this.focusOnLoad = true;
        }
        this.request += 1;
        this.verification += 1;
        this.snapshot.set(null);
        this.snapshotAccess.set(null);
        this.confirmDelete.set(false);
        this.error.set('');
        if (!known || !account) this.busy.set(false);
        if (known && account) void this.load();
        else if (!known) void this.checkAccess();
        else {
          this.loading.set(false);
          this.focusHeading();
        }
      });
    });
    this.destroyRef.onDestroy(() => {
      this.request += 1;
      this.verification += 1;
      this.operation += 1;
      this.snapshot.set(null);
      this.snapshotAccess.set(null);
      clearInterval(timer);
    });
  }

  protected async retry(): Promise<void> {
    if (this.loading() || this.busy()) return;
    this.error.set('');
    if (!this.accounts.known()) await this.checkAccess();
    else if (this.accounts.account()) await this.load();
  }

  protected roomActive(): boolean {
    return Date.parse(this.entry()?.roomExpiresAt ?? '') > this.now();
  }

  protected answer(questionId: string): string {
    const answer = this.entry()?.answers.find((value) => value.questionId === questionId);
    return answer ? formatRange(answer) : 'Ответ недоступен';
  }

  protected async remove(): Promise<void> {
    if (!this.confirmDelete() || this.busy()) return;
    const access = this.navigation.access();
    if (!access) return;
    const id = this.id();
    const operation = ++this.operation;
    // Our own successful deletion changes dataVersion. Ownership and the route still must match.
    const current = (): boolean =>
      !this.destroyRef.destroyed &&
      operation === this.operation &&
      this.id() === id &&
      this.accounts.known() &&
      this.accounts.account()?.id === access.accountId &&
      this.accounts.identityVersion() === access.identityVersion;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.accounts.deleteEntry(id);
      if (current()) await this.afterDeletion(id);
    } catch (error) {
      if (!current()) return;
      if (ambiguousSubmission(error)) {
        try {
          await this.accounts.entry(id);
          if (current()) this.error.set('Запись ещё доступна. Можно повторить удаление.');
        } catch (check) {
          if (!current()) return;
          if (check instanceof HttpErrorResponse && check.status === 404) {
            // Revalidate cache data after an acknowledged deletion whose first response was lost.
            try {
              await this.accounts.refresh();
            } catch {
              this.navigation.clear();
            }
            if (current()) await this.afterDeletion(id);
          } else
            this.error.set(
              'Пока не удалось проверить удаление. Восстанови подключение и повтори проверку.',
            );
        }
      } else this.error.set(accountError(error));
    } finally {
      if (current()) this.busy.set(false);
    }
  }

  private focusHeading(): void {
    if (!this.focusOnLoad) return;
    this.focusOnLoad = false;
    afterNextRender(
      () => {
        if (!this.destroyRef.destroyed)
          this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  private async checkAccess(): Promise<void> {
    const verification = ++this.verification;
    const identityVersion = this.accounts.identityVersion();
    const id = this.id();
    this.loading.set(true);
    try {
      await this.accounts.refresh();
    } catch (error) {
      if (
        !this.destroyRef.destroyed &&
        verification === this.verification &&
        this.id() === id &&
        identityVersion === this.accounts.identityVersion()
      ) {
        this.loading.set(false);
        this.error.set(accountError(error));
        this.focusHeading();
      }
    }
  }

  private async load(): Promise<void> {
    const access = this.navigation.access();
    if (!access || this.destroyRef.destroyed) return;
    const id = this.id();
    const request = ++this.request;
    const current = (): boolean =>
      !this.destroyRef.destroyed &&
      request === this.request &&
      this.id() === id &&
      this.navigation.hasAccess(access);
    this.loading.set(true);
    this.error.set('');
    if (!isPersonalEntryId(id)) {
      this.loading.set(false);
      this.error.set('Эта личная запись недоступна.');
      this.focusHeading();
      return;
    }
    try {
      const entry = await this.accounts.entry(id);
      if (current()) {
        this.snapshot.set(entry);
        this.snapshotAccess.set(access);
      }
    } catch (error) {
      if (current()) this.error.set(accountError(error));
    } finally {
      if (current()) {
        this.loading.set(false);
        this.focusHeading();
      }
    }
  }

  private async afterDeletion(id: string): Promise<void> {
    await this.router.navigateByUrl(this.navigation.sourceReturn(id) ?? '/account');
  }
}
