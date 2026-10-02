import { Component, OnDestroy, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { validateEmailRequest, type EmailChallenge } from '@soon/shared';
import { AccountService, accountError, safeReturnTo } from './account.service';
import { ambiguousSubmission, retryDelay } from './api.service';

@Component({
  selector: 'app-login', standalone: true, imports: [ReactiveFormsModule, RouterLink],
  template: `
    <section class="account-form-page">
      <a class="back-link" [routerLink]="returnTo">← {{ returnTo.startsWith('/save/') ? 'Вернуться к ответам' : 'Без входа' }}</a>
      <div class="account-sheet">
        <p class="eyebrow">ТВОЁ МЕСТО В КЛУБЕ СКОРО</p>
        @if (challenge(); as request) {
          <h1>Письмо уже<br><span class="hero-highlight">в пути.</span></h1>
          <p class="lead">Введи шесть цифр из письма на <strong class="account-email">{{ email() }}</strong>.</p>
          <p class="small muted">Код действует 10 минут. Если письмо не видно, проверь папку «Спам».</p>
          <form [formGroup]="codeForm" (ngSubmit)="verify()" novalidate>
            <label class="account-field-label" for="email-code">Код из письма</label>
            <input id="email-code" class="account-input code-input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" formControlName="code" aria-describedby="login-error" [attr.aria-invalid]="!!fieldError()" [readonly]="busy() || uncertain()">
            <p id="login-error" class="field-error" aria-live="polite">{{ fieldError() }}</p>
            <button type="submit" class="button primary full-width" [disabled]="busy() || uncertain() || verificationSeconds() > 0">{{ busy() ? 'Проверяем код…' : verificationSeconds() > 0 ? 'Проверить через ' + verificationSeconds() + ' с' : 'Войти' }} <span aria-hidden="true">↗</span></button>
          </form>
          <div class="account-form-links">
            <button type="button" class="text-button" (click)="resend()" [disabled]="busy() || uncertain() || seconds() > 0">{{ seconds() > 0 ? 'Новый код через ' + seconds() + ' с' : 'Отправить новый код' }}</button>
            <button type="button" class="text-button" (click)="changeEmail()" [disabled]="busy() || uncertain()">Другой email</button>
          </div>
        } @else {
          <h1>Оставим твоё<br><span class="hero-highlight">«скоро»?</span></h1>
          <p class="lead">Войди по email, чтобы открывать свои сохранённые ответы с любого устройства.</p>
          <p class="small muted">Если аккаунта ещё нет, он появится после проверки кода. Сохранение ответов — отдельный шаг: другие комнаты и черновики не добавляются автоматически.</p>
          <form [formGroup]="emailForm" (ngSubmit)="send()" novalidate>
            <label class="account-field-label" for="login-email">Твой email</label>
            <input id="login-email" class="account-input" type="email" autocomplete="email" maxlength="254" formControlName="email" placeholder="name@example.com" aria-describedby="login-error" [attr.aria-invalid]="!!fieldError()" [readonly]="busy()">
            <p id="login-error" class="field-error" aria-live="polite">{{ fieldError() }}</p>
            <button type="submit" class="button primary full-width" [disabled]="busy() || seconds() > 0">{{ busy() ? 'Отправляем письмо…' : seconds() > 0 ? 'Можно повторить через ' + seconds() + ' с' : 'Получить код' }} <span aria-hidden="true">↗</span></button>
          </form>
        }
        @if (error()) { <div class="notice error" role="alert"><p>{{ error() }}</p>@if (uncertain()) { <button type="button" class="text-button" (click)="reconcile()" [disabled]="busy()">Проверить вход</button> }</div> }
        @if (notice()) { <p class="notice success" role="status">{{ notice() }}</p> }
        <p class="account-footnote">Вход действует 30 дней или до выхода. Можно закрыть форму и продолжить без аккаунта. Ответы и черновики останутся на месте.</p>
      </div>
    </section>
  `
})
export class LoginComponent implements OnDestroy {
  readonly accounts = inject(AccountService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly returnTo = safeReturnTo(this.route.snapshot.queryParamMap.get('returnTo'));
  readonly emailForm = new FormGroup({ email: new FormControl('', { nonNullable: true }) });
  readonly codeForm = new FormGroup({ code: new FormControl('', { nonNullable: true }) });
  readonly challenge = signal<EmailChallenge | null>(null);
  readonly email = signal('');
  readonly busy = signal(false);
  readonly uncertain = signal(false);
  readonly fieldError = signal('');
  readonly error = signal('');
  readonly notice = signal('');
  readonly seconds = signal(0);
  readonly verificationSeconds = signal(0);
  private deadline = 0;
  private verificationDeadline = 0;
  private destroyed = false;
  private readonly timer = setInterval(() => this.tick(), 1000);

  ngOnDestroy(): void { this.destroyed = true; clearInterval(this.timer); }
  private tick(): void {
    this.seconds.set(Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000)));
    this.verificationSeconds.set(Math.max(0, Math.ceil((this.verificationDeadline - Date.now()) / 1000)));
  }
  private waitUntil(value: number): void { this.deadline = Math.max(this.deadline, value); this.tick(); }
  async send(): Promise<void> {
    if (this.busy() || this.seconds() > 0) return;
    this.fieldError.set(''); this.error.set(''); this.notice.set('');
    let email: string;
    try { email = validateEmailRequest({ email: this.emailForm.controls.email.value }).email; }
    catch { this.fieldError.set('Проверь адрес email. Например, name@example.com.'); document.getElementById('login-email')?.focus(); return; }
    await this.request(email, false);
  }
  async resend(): Promise<void> {
    if (this.busy() || this.uncertain() || this.seconds() > 0) return;
    await this.request(this.email(), true);
  }
  private async request(email: string, repeat: boolean): Promise<void> {
    this.busy.set(true); this.error.set(''); this.fieldError.set('');
    try {
      const challenge = await this.accounts.requestCode(email);
      if (this.destroyed) return;
      this.email.set(email); this.challenge.set(challenge);
      this.waitUntil(Date.parse(challenge.resendAt));
      this.codeForm.reset({ code: '' });
      this.notice.set(repeat ? 'Новый код отправлен. Используй последнее письмо.' : 'Код отправлен.');
      setTimeout(() => document.getElementById('email-code')?.focus(), 0);
    } catch (error) {
      if (this.destroyed) return;
      this.error.set(accountError(error));
      const delay = retryDelay(error); if (delay !== null) this.waitUntil(Date.now() + delay);
    } finally { this.busy.set(false); }
  }
  changeEmail(): void {
    this.challenge.set(null); this.fieldError.set(''); this.error.set(''); this.notice.set(''); this.codeForm.reset({ code: '' });
    setTimeout(() => document.getElementById('login-email')?.focus(), 0);
  }
  async verify(): Promise<void> {
    const challenge = this.challenge();
    if (!challenge || this.busy() || this.uncertain() || this.verificationSeconds() > 0) return;
    const code = this.codeForm.controls.code.value.trim();
    if (!/^\d{6}$/.test(code)) { this.fieldError.set('Введи код целиком: шесть цифр.'); document.getElementById('email-code')?.focus(); return; }
    this.busy.set(true); this.error.set(''); this.fieldError.set(''); this.notice.set('');
    let reconcile = false;
    try {
      const account = await this.accounts.verify(challenge.challengeId, code);
      if (this.destroyed) return;
      if (account?.email === this.email()) await this.router.navigateByUrl(this.returnTo);
      else this.error.set('Не удалось подтвердить вход. Попробуй запросить новый код.');
    } catch (error) {
      if (this.destroyed) return;
      if (ambiguousSubmission(error)) { this.uncertain.set(true); this.error.set('Проверяем, выполнен ли вход.'); reconcile = true; }
      else {
        this.error.set(accountError(error));
        const delay = retryDelay(error);
        if (delay !== null) { this.verificationDeadline = Date.now() + delay; this.tick(); }
      }
    } finally { this.busy.set(false); }
    if (reconcile) await this.reconcile();
  }
  async reconcile(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const account = await this.accounts.refresh();
      if (this.destroyed) return;
      if (account?.email === this.email()) { this.uncertain.set(false); await this.router.navigateByUrl(this.returnTo); }
      else { this.uncertain.set(false); this.error.set('Вход не подтверждён. Можно проверить код ещё раз или запросить новый.'); }
    } catch { if (!this.destroyed) this.error.set('Пока не удалось проверить вход. Восстанови подключение и повтори проверку.'); }
    finally { this.busy.set(false); }
  }
}
