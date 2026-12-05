import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { safeReturnTo, validateEmailRequest, type EmailChallenge } from '@soon/shared';
import { AccountService } from '../../core/account/account.service';
import { accountError } from '../../core/account/account-errors';
import { ambiguousSubmission, retryDelay } from '../../core/http/request-errors';

@Component({
  selector: 'app-login',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './login.component.html',
})
export class LoginComponent {
  protected readonly accounts = inject(AccountService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly returnTo = safeReturnTo(this.route.snapshot.queryParamMap.get('returnTo'));
  protected readonly telegramUrl = `/api/auth/telegram/start?returnTo=${encodeURIComponent(this.returnTo)}`;
  protected readonly telegramAvailable = signal(false);
  protected readonly emailForm = new FormGroup({
    email: new FormControl('', { nonNullable: true }),
  });
  protected readonly codeForm = new FormGroup({ code: new FormControl('', { nonNullable: true }) });
  protected readonly challenge = signal<EmailChallenge | null>(null);
  protected readonly email = signal('');
  protected readonly busy = signal(false);
  protected readonly uncertain = signal(false);
  protected readonly fieldError = signal('');
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly seconds = signal(0);
  protected readonly verificationSeconds = signal(0);
  private deadline = 0;
  private verificationDeadline = 0;

  constructor() {
    if (this.route.snapshot.queryParamMap.get('telegram') === 'failed')
      this.error.set('Не удалось войти через Telegram. Попробуй ещё раз.');
    const timer = setInterval(() => this.tick(), 1000);
    this.destroyRef.onDestroy(() => clearInterval(timer));
    afterNextRender(() => {
      this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
      void this.checkTelegram();
    });
  }

  private async checkTelegram(): Promise<void> {
    const available = await this.accounts.telegramWebAvailable().catch(() => false);
    if (!this.destroyRef.destroyed) this.telegramAvailable.set(available);
  }

  protected async send(): Promise<void> {
    if (this.busy() || this.seconds() > 0) return;
    this.fieldError.set('');
    this.error.set('');
    this.notice.set('');
    let email: string;
    try {
      email = validateEmailRequest({ email: this.emailForm.controls.email.value }).email;
    } catch {
      this.fieldError.set('Проверь адрес email. Например, name@example.com.');
      this.focusField('#login-email');
      return;
    }
    await this.request(email, false);
  }

  protected async resend(): Promise<void> {
    if (this.busy() || this.uncertain() || this.seconds() > 0) return;
    await this.request(this.email(), true);
  }

  protected changeEmail(): void {
    this.challenge.set(null);
    this.fieldError.set('');
    this.error.set('');
    this.notice.set('');
    this.codeForm.reset({ code: '' });
    this.focusAfterRender('#login-email', () => this.challenge() === null);
  }

  protected async verify(): Promise<void> {
    const challenge = this.challenge();
    if (!challenge || this.busy() || this.uncertain() || this.verificationSeconds() > 0) return;
    const code = this.codeForm.controls.code.value.trim();
    if (!/^\d{6}$/.test(code)) {
      this.fieldError.set('Введи код целиком: шесть цифр.');
      this.focusField('#email-code');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    this.fieldError.set('');
    this.notice.set('');
    let reconcile = false;
    try {
      const account = await this.accounts.verify(challenge.challengeId, code);
      if (this.destroyRef.destroyed) return;
      if (account?.email === this.email()) await this.router.navigateByUrl(this.returnTo);
      else this.error.set('Не удалось подтвердить вход. Попробуй запросить новый код.');
    } catch (error) {
      if (this.destroyRef.destroyed) return;
      if (ambiguousSubmission(error)) {
        this.uncertain.set(true);
        this.error.set('Проверяем, выполнен ли вход.');
        reconcile = true;
      } else {
        this.error.set(accountError(error));
        const delay = retryDelay(error);
        if (delay !== null) {
          this.verificationDeadline = Date.now() + delay;
          this.tick();
        }
      }
    } finally {
      if (!this.destroyRef.destroyed) this.busy.set(false);
    }
    if (reconcile) await this.reconcile();
  }

  protected async reconcile(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const account = await this.accounts.refresh();
      if (this.destroyRef.destroyed) return;
      if (account?.email === this.email()) {
        this.uncertain.set(false);
        await this.router.navigateByUrl(this.returnTo);
      } else {
        this.uncertain.set(false);
        this.error.set('Вход не подтверждён. Можно проверить код ещё раз или запросить новый.');
      }
    } catch {
      if (!this.destroyRef.destroyed)
        this.error.set(
          'Пока не удалось проверить вход. Восстанови подключение и повтори проверку.',
        );
    } finally {
      if (!this.destroyRef.destroyed) this.busy.set(false);
    }
  }

  private async request(email: string, repeat: boolean): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    this.fieldError.set('');
    try {
      const challenge = await this.accounts.requestCode(email);
      if (this.destroyRef.destroyed) return;
      this.email.set(email);
      this.challenge.set(challenge);
      this.waitUntil(Date.parse(challenge.resendAt));
      this.codeForm.reset({ code: '' });
      this.notice.set(
        repeat ? 'Новый код отправлен. Используй последнее письмо.' : 'Код отправлен.',
      );
      this.focusAfterRender('#email-code', () => this.challenge() !== null);
    } catch (error) {
      if (this.destroyRef.destroyed) return;
      this.error.set(accountError(error));
      const delay = retryDelay(error);
      if (delay !== null) this.waitUntil(Date.now() + delay);
    } finally {
      if (!this.destroyRef.destroyed) this.busy.set(false);
    }
  }

  private focusField(selector: string): void {
    this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus();
  }

  private focusAfterRender(selector: string, isCurrent: () => boolean): void {
    afterNextRender(
      {
        write: () => {
          if (!this.destroyRef.destroyed && isCurrent()) this.focusField(selector);
        },
      },
      { injector: this.injector },
    );
  }

  private tick(): void {
    this.seconds.set(Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000)));
    this.verificationSeconds.set(
      Math.max(0, Math.ceil((this.verificationDeadline - Date.now()) / 1000)),
    );
  }

  private waitUntil(value: number): void {
    this.deadline = Math.max(this.deadline, value);
    this.tick();
  }
}
