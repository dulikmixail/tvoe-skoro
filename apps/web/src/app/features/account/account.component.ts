import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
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
  protected readonly entries = signal<PersonalAnswersSummary[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly confirmDelete = signal(false);
  protected readonly themeTitle = themeTitle;
  private request = 0;
  private destroyed = false;

  constructor() {
    effect(() => {
      const known = this.accounts.known();
      const id = this.accounts.account()?.id;
      this.accounts.identityVersion();
      this.accounts.dataVersion();
      untracked(() => {
        this.request += 1;
        this.entries.set([]);
        this.confirmDelete.set(false);
        if (known && id) void this.load();
        else this.loading.set(!known);
      });
    });
    void this.accounts.refresh().catch((error) => {
      this.loading.set(false);
      this.error.set(accountError(error));
    });
  }
  ngOnDestroy(): void {
    this.destroyed = true;
    this.request += 1;
  }
  async retry(): Promise<void> {
    this.error.set('');
    this.loading.set(true);
    try {
      await this.accounts.refresh();
      if (this.accounts.account()) await this.load();
      else this.loading.set(false);
    } catch (error) {
      this.loading.set(false);
      this.error.set(accountError(error));
    }
  }
  async load(): Promise<void> {
    const id = this.accounts.account()?.id;
    if (!id || this.destroyed) return;
    const request = ++this.request;
    this.loading.set(true);
    this.error.set('');
    try {
      const result = await this.accounts.list();
      if (!this.destroyed && request === this.request && id === this.accounts.account()?.id)
        this.entries.set(result.entries);
    } catch (error) {
      if (!this.destroyed && request === this.request) this.error.set(accountError(error));
    } finally {
      if (!this.destroyed && request === this.request) this.loading.set(false);
    }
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
