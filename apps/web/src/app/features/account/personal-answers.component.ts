import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { PersonalAnswers } from '@soon/shared';
import { AccountService } from '../../core/account/account.service';
import { accountError } from '../../core/account/account-errors';
import { ambiguousSubmission } from '../../core/http/request-errors';
import { formatRange, phrase } from '../../shared/time/time-format';
import { themeTitle } from '../../shared/themes/theme-presentation';

@Component({
  selector: 'app-personal-answers',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink],
  templateUrl: './personal-answers.component.html',
  styleUrl: './personal-answers.component.css',
})
export class PersonalAnswersComponent implements OnDestroy {
  protected readonly accounts = inject(AccountService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';
  protected readonly entry = signal<PersonalAnswers | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly confirmDelete = signal(false);
  protected readonly now = signal(Date.now());
  protected readonly phrase = phrase;
  protected readonly themeTitle = themeTitle;
  private request = 0;
  private destroyed = false;
  private readonly timer = setInterval(() => this.now.set(Date.now()), 30000);

  constructor() {
    effect(() => {
      const known = this.accounts.known();
      const account = this.accounts.account();
      this.accounts.identityVersion();
      this.accounts.dataVersion();
      untracked(() => {
        this.request += 1;
        this.entry.set(null);
        this.confirmDelete.set(false);
        if (known && account) void this.load();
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
    clearInterval(this.timer);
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
  roomActive(): boolean {
    return Date.parse(this.entry()?.roomExpiresAt ?? '') > this.now();
  }
  answer(questionId: string): string {
    const answer = this.entry()?.answers.find((value) => value.questionId === questionId);
    return answer ? formatRange(answer) : '—';
  }
  async load(): Promise<void> {
    const accountId = this.accounts.account()?.id;
    if (!accountId || this.destroyed) return;
    const request = ++this.request;
    this.loading.set(true);
    this.error.set('');
    try {
      const entry = await this.accounts.entry(this.id);
      if (!this.destroyed && request === this.request && accountId === this.accounts.account()?.id)
        this.entry.set(entry);
    } catch (error) {
      if (!this.destroyed && request === this.request) {
        this.entry.set(null);
        this.error.set(accountError(error));
      }
    } finally {
      if (!this.destroyed && request === this.request) this.loading.set(false);
    }
  }
  async remove(): Promise<void> {
    if (!this.confirmDelete() || this.busy()) return;
    const accountId = this.accounts.account()?.id;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.accounts.deleteEntry(this.id);
      if (!this.destroyed && accountId === this.accounts.account()?.id)
        await this.router.navigateByUrl('/account');
    } catch (error) {
      if (this.destroyed || accountId !== this.accounts.account()?.id) return;
      if (ambiguousSubmission(error)) {
        try {
          await this.accounts.entry(this.id);
          this.error.set('Запись ещё доступна. Можно повторить удаление.');
        } catch (check) {
          if (
            check instanceof HttpErrorResponse &&
            check.status === 404 &&
            accountId === this.accounts.account()?.id
          )
            await this.router.navigateByUrl('/account');
          else
            this.error.set(
              'Пока не удалось проверить удаление. Восстанови подключение и повтори проверку.',
            );
        }
      } else this.error.set(accountError(error));
    } finally {
      this.busy.set(false);
    }
  }
}
