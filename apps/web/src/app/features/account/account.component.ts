import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  afterNextRender,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { PersonalAnswersSummary } from '@soon/shared';
import { AccountService } from '../../core/account/account.service';
import { accountError } from '../../core/account/account-errors';
import { ambiguousSubmission } from '../../core/http/request-errors';
import { themeTitle } from '../../shared/themes/theme-presentation';

@Component({
  selector: 'app-account',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink],
  templateUrl: './account.component.html',
})
export class AccountComponent implements OnDestroy {
  protected readonly accounts = inject(AccountService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly entries = signal<PersonalAnswersSummary[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadingMore = signal(false);
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly cursorUnavailable = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly confirmDelete = signal(false);
  protected readonly themeTitle = themeTitle;
  private request = 0;
  private destroyed = false;
  private failedBefore: string | undefined;

  constructor() {
    effect(() => {
      const known = this.accounts.known();
      const id = this.accounts.account()?.id;
      this.accounts.identityVersion();
      this.accounts.dataVersion();
      untracked(() => {
        this.request += 1;
        this.entries.set([]);
        this.nextCursor.set(null);
        this.loadingMore.set(false);
        this.cursorUnavailable.set(false);
        this.failedBefore = undefined;
        this.confirmDelete.set(false);
        if (known && id) void this.load();
        else {
          this.loading.set(!known);
          if (!known) void this.checkAccess(this.request);
        }
      });
    });
    afterNextRender(() =>
      this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true }),
    );
  }
  ngOnDestroy(): void {
    this.destroyed = true;
    this.request += 1;
  }
  private async checkAccess(request: number): Promise<void> {
    try {
      await this.accounts.refresh();
    } catch (error) {
      if (this.destroyed || request !== this.request) return;
      this.loading.set(false);
      this.error.set(accountError(error));
    }
  }
  async retry(): Promise<void> {
    if (this.loading() || this.loadingMore() || this.busy()) return;
    this.error.set('');
    try {
      if (!this.accounts.known()) {
        this.loading.set(true);
        await this.accounts.refresh();
      } else if (this.accounts.account())
        await this.load(this.cursorUnavailable() ? undefined : this.failedBefore);
    } catch (error) {
      this.loading.set(false);
      this.error.set(accountError(error));
    }
  }
  async load(before?: string): Promise<void> {
    const id = this.accounts.account()?.id;
    if (!id || !this.accounts.known() || this.destroyed) return;
    const request = ++this.request;
    const identityVersion = this.accounts.identityVersion();
    const dataVersion = this.accounts.dataVersion();
    const current = (): boolean =>
      !this.destroyed &&
      request === this.request &&
      this.accounts.known() &&
      id === this.accounts.account()?.id &&
      identityVersion === this.accounts.identityVersion() &&
      dataVersion === this.accounts.dataVersion();
    const document = this.host.nativeElement.ownerDocument;
    const focusedBefore = document.activeElement;
    this.failedBefore = before;
    this.loading.set(before === undefined);
    this.loadingMore.set(before !== undefined);
    this.cursorUnavailable.set(false);
    this.error.set('');
    try {
      const result = await this.accounts.list(before);
      if (!current()) return;
      const entries = before === undefined ? [] : this.entries();
      const seen = new Set(entries.map((entry) => entry.id));
      const added = result.entries.filter((entry) => {
        if (seen.has(entry.id)) return false;
        seen.add(entry.id);
        return true;
      });
      this.entries.set([...entries, ...added]);
      this.nextCursor.set(result.nextCursor);
      if (before !== undefined && added[0]) {
        const firstId = added[0].id;
        afterNextRender(
          () => {
            if (
              current() &&
              (document.activeElement === focusedBefore || document.activeElement === document.body)
            )
              this.host.nativeElement
                .querySelector<HTMLElement>('#archive-entry-' + firstId)
                ?.focus();
          },
          { injector: this.injector },
        );
      }
    } catch (error) {
      if (!current()) return;
      if (before !== undefined && error instanceof HttpErrorResponse && error.status === 404) {
        this.entries.set([]);
        this.nextCursor.set(null);
        this.cursorUnavailable.set(true);
        this.error.set('Список сохранённых раундов изменился. Обнови его, чтобы продолжить.');
      } else this.error.set(accountError(error));
    } finally {
      if (current()) {
        this.loading.set(false);
        this.loadingMore.set(false);
      }
    }
  }
  async showMore(): Promise<void> {
    const before = this.nextCursor();
    if (!before || this.loading() || this.loadingMore() || this.busy()) return;
    await this.load(before);
  }
  async logout(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.accounts.logout();
      if (!this.destroyed) await this.router.navigateByUrl('/');
    } catch (error) {
      if (!this.destroyed) this.error.set(accountError(error));
    } finally {
      this.busy.set(false);
    }
  }
  async deleteAccount(): Promise<void> {
    if (!this.confirmDelete() || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.accounts.deleteAccount();
      if (!this.destroyed) await this.router.navigateByUrl('/');
    } catch (error) {
      if (this.destroyed) return;
      if (ambiguousSubmission(error)) {
        this.entries.set([]);
        this.error.set(
          'Не получили подтверждение удаления. Проверяем доступ к аккаунту; пока нельзя утверждать, что данные удалены.',
        );
        try {
          await this.accounts.refresh();
        } catch {
          /* The uncertain state remains visible. */
        }
      } else this.error.set(accountError(error));
    } finally {
      this.busy.set(false);
    }
  }
}
