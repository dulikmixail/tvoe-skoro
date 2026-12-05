import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  afterNextRender,
  inject,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccountService } from '../../core/account/account.service';

type TelegramWindow = Window & {
  Telegram?: { WebApp?: { initData: string; ready(): void } };
};

@Component({
  selector: 'app-mini-app',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <section class="account-form-page">
      <div class="account-sheet">
        <h1>Вход через Telegram</h1>
        @if (error()) {
          <p role="alert">{{ error() }}</p>
          <a class="button secondary" routerLink="/">Продолжить без входа</a>
        } @else {
          <p role="status">Входим в аккаунт…</p>
        }
      </div>
    </section>
  `,
})
export class MiniAppComponent {
  private readonly accounts = inject(AccountService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly error = signal('');

  constructor() {
    afterNextRender(() => {
      void this.signIn();
    });
  }

  private async signIn(): Promise<void> {
    const app = (window as TelegramWindow).Telegram?.WebApp;
    app?.ready();
    if (!app?.initData) {
      this.error.set('Открой мини-приложение из профиля бота в Telegram.');
      return;
    }
    const account = await this.accounts.loginFromMiniApp(app.initData).catch(() => null);
    if (this.destroyRef.destroyed) return;
    if (account) {
      await this.router.navigateByUrl('/', { replaceUrl: true });
    } else {
      this.error.set('Не удалось войти. Закрой и снова открой приложение в Telegram.');
    }
  }
}
