import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService, errorCode, errorMessage, unavailable } from './api.service';
import { Invitation } from './models';
import { StorageService } from './storage.service';

@Component({
  selector: 'app-invitation', standalone: true, imports: [DatePipe, RouterLink],
  template: `
    <section class="narrow-page invitation-page service-panel">
      @if (loading()) {
        <div class="loading-state" role="status"><span class="loader"></span><p>Проверяем приглашение…</p></div>
      } @else if (terminal()) {
        <div class="state-symbol state-mascots" aria-hidden="true"><img class="skoriki-pair" src="assets/skoriki/club-pair.svg" alt=""></div><p class="eyebrow">ПРИГЛАШЕНИЕ</p>
        <h1>{{ full() ? 'В комнате уже двое' : 'Эта ссылка недоступна' }}</h1>
        <p class="lead">{{ full() ? 'Второе место занял другой браузер. Попросите отправителя создать новое приглашение.' : 'Ссылка могла истечь. Комната доступна 72 часа; вернуться к своему участию можно только в том же браузере.' }}</p>
        <a class="button primary" routerLink="/">На главную <span aria-hidden="true">↗</span></a>
      } @else if (invitation(); as invite) {
        <div class="state-symbol state-mascots" aria-hidden="true"><img class="skoriki-pair" src="assets/skoriki/club-pair.svg" alt=""></div>
        <p class="eyebrow">ПРИГЛАШЕНИЕ ДЛЯ ДВОИХ</p><h1>Узнаем, что для вас <span class="hero-highlight">«скоро»?</span></h1>
        <p class="lead">Кто-то хочет чуть лучше понимать ваше время. Ответьте на пять вопросов — и сравните, что вы имеете в виду.</p>
        <div class="info-card"><div><span class="info-icon" aria-hidden="true">◷</span><p><strong>В своём темпе</strong><span>Около 3 минут. Быть онлайн одновременно не нужно.</span></p></div><div><span class="info-icon" aria-hidden="true">◈</span><p><strong>Сначала каждый за себя</strong><span>Чужие ответы появятся, когда вы оба закончите.</span></p></div></div>
        <p class="expires-line">Комната доступна до {{ invite.expiresAt | date:'d MMMM, HH:mm':'':'ru' }}</p>
        <button type="button" class="button primary full-width" (click)="join()" [disabled]="busy()">{{ busy() ? 'Присоединяемся…' : 'Присоединиться' }} <span aria-hidden="true">↗</span></button>
        <p class="privacy-note">Откройте ссылку в браузере, которым будете пользоваться дальше. После смены устройства или удаления cookies восстановить доступ не получится.</p>
      }
      @if (error() && !terminal()) {
        <div class="notice error" role="alert"><p>{{ error() }}</p>@if (!invitation()) { <button class="text-button" type="button" (click)="load()">Повторить проверку</button> }</div>
      }
    </section>
  `
})
export class InvitationComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly storage = inject(StorageService);
  private readonly token = this.route.snapshot.paramMap.get('token') ?? '';
  readonly invitation = signal<Invitation | null>(null);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly terminal = signal(false);
  readonly full = signal(false);
  ngOnInit(): void { void this.load(); }
  async load(): Promise<void> {
    this.loading.set(true); this.error.set('');
    try {
      const invitation = await this.api.invitation(this.token);
      if (invitation.action === 'resume' && invitation.sessionId) {
        this.storage.remember(invitation.sessionId, invitation.expiresAt);
        await this.router.navigate(['/s', invitation.sessionId], { replaceUrl: true });
      } else if (invitation.action === 'unavailable') {
        this.full.set(true); this.terminal.set(true);
      } else this.invitation.set(invitation);
    } catch (error) { this.error.set(errorMessage(error)); this.terminal.set(unavailable(error)); }
    finally { this.loading.set(false); }
  }
  async join(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.error.set('');
    try {
      const result = await this.api.join(this.token);
      if (this.invitation()) this.storage.remember(result.sessionId, this.invitation()!.expiresAt);
      await this.router.navigate(['/s', result.sessionId], { replaceUrl: true });
    } catch (error) {
      this.error.set(errorMessage(error));
      this.full.set(errorCode(error) === 'SESSION_FULL');
      this.terminal.set(this.full() || unavailable(error));
    } finally { this.busy.set(false); }
  }
}
