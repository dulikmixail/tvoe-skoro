import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  afterNextRender,
  inject,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { validateEmailRequest, type EmailChallenge } from '@soon/shared';
import { AccountService } from '../../core/account/account.service';
import { accountError } from '../../core/account/account-errors';
import { safeReturnTo } from '../../core/account/safe-return-to';
import { ambiguousSubmission, retryDelay } from '../../core/http/request-errors';

@Component({
  selector: 'app-login',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './login.component.html',
})
export class LoginComponent implements OnDestroy {
  protected readonly accounts = inject(AccountService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly returnTo = safeReturnTo(this.route.snapshot.queryParamMap.get('returnTo'));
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
  private destroyed = false;
  private readonly timer = setInterval(() => this.tick(), 1000);
  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    afterNextRender(() =>
      host.nativeElement.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true }),
    );
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    clearInterval(this.timer);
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
  async send(): Promise<void> {
    if (this.busy() || this.seconds() > 0) return;
    this.fieldError.set('');
    this.error.set('');
    this.notice.set('');
    let email: string;
    try {
      email = validateEmailRequest({ email: this.emailForm.controls.email.value }).email;
    } catch {
      this.fieldError.set('Проверь адрес email. Например, name@example.com.');
      document.getElementById('login-email')?.focus();
      return;
    }
    await this.request(email, false);
  }
  async resend(): Promise<void> {
    if (this.busy() || this.uncertain() || this.seconds() > 0) return;
    await this.request(this.email(), true);
  }
  private async request(email: string, repeat: boolean): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    this.fieldError.set('');
    try {
      const challenge = await this.accounts.requestCode(email);
      if (this.destroyed) return;
      this.email.set(email);
      this.challenge.set(challenge);
      this.waitUntil(Date.parse(challenge.resendAt));
      this.codeForm.reset({ code: '' });
      this.notice.set(
        repeat ? 'Новый код отправлен. Используй последнее письмо.' : 'Код отправлен.',
      );
      setTimeout(() => document.getElementById('email-code')?.focus(), 0);
    } catch (error) {
      if (this.destroyed) return;
      this.error.set(accountError(error));
      const delay = retryDelay(error);
      if (delay !== null) this.waitUntil(Date.now() + delay);
    } finally {
      this.busy.set(false);
    }
  }
  changeEmail(): void {
    this.challenge.set(null);
    this.fieldError.set('');
    this.error.set('');
    this.notice.set('');
    this.codeForm.reset({ code: '' });
    setTimeout(() => document.getElementById('login-email')?.focus(), 0);
  }
  async verify(): Promise<void> {
    const challenge = this.challenge();
    if (!challenge || this.busy() || this.uncertain() || this.verificationSeconds() > 0) return;
    const code = this.codeForm.controls.code.value.trim();
    if (!/^\d{6}$/.test(code)) {
      this.fieldError.set('Введи код целиком: шесть цифр.');
      document.getElementById('email-code')?.focus();
      return;
    }
    this.busy.set(true);
    this.error.set('');
    this.fieldError.set('');
    this.notice.set('');
    let reconcile = false;
    try {
      const account = await this.accounts.verify(challenge.challengeId, code);
      if (this.destroyed) return;
      if (account?.email === this.email()) await this.router.navigateByUrl(this.returnTo);
      else this.error.set('Не удалось подтвердить вход. Попробуй запросить новый код.');
    } catch (error) {
      if (this.destroyed) return;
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
      this.busy.set(false);
    }
    if (reconcile) await this.reconcile();
  }
  async reconcile(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const account = await this.accounts.refresh();
      if (this.destroyed) return;
      if (account?.email === this.email()) {
        this.uncertain.set(false);
        await this.router.navigateByUrl(this.returnTo);
      } else {
        this.uncertain.set(false);
        this.error.set('Вход не подтверждён. Можно проверить код ещё раз или запросить новый.');
      }
    } catch {
      if (!this.destroyed)
        this.error.set(
          'Пока не удалось проверить вход. Восстанови подключение и повтори проверку.',
        );
    } finally {
      this.busy.set(false);
    }
  }
}
