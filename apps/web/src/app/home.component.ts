import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { ApiService, errorMessage } from './api.service';
import { StorageService } from './storage.service';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [RouterLink, DatePipe],
  template: `
    <div class="home-grid">
      <section class="hero-copy">
        <p class="eyebrow">МАЛЕНЬКОЕ ОТКРЫТИЕ О ВАС</p>
        <h1>Твоё <span class="hero-highlight">«скоро»</span><br>— это сколько?</h1>
        <p class="hero-description">Одни слова.<br>Два ощущения времени.</p>
        <p class="hero-explainer">Ответьте вдвоём на пять вопросов и узнайте, что каждый имеет в виду.</p>
        <button class="button primary hero-button" type="button" (click)="create()" [disabled]="busy()">
          {{ busy() ? 'Создаём приглашение…' : 'Пригласить друга' }} <span aria-hidden="true">↗</span>
        </button>
        <div class="hero-facts"><span>5 вопросов</span><span class="fact-dot">·</span><span>Около 3 минут</span><span class="fact-dot">·</span><span>Без регистрации</span></div>
        @if (error()) { <p class="notice error" role="alert">{{ error() }}</p> }
      </section>
      <section class="illustration club-hero-art" role="img" aria-label="Два Скорика с разными лентами времени. Пример: «Скоро буду» — для одного 20–30, для другого 5–10 минут.">
        <div class="speech-bubble" aria-hidden="true">«Скоро буду»</div>
        <img class="skoriki-duo hero-duo" src="assets/skoriki/club-duo.svg" alt="" aria-hidden="true">
        <div class="example-values hero-art-values" aria-hidden="true"><span class="hero-art-value">20–30 мин</span><span class="hero-art-value">5–10 мин</span></div>
        <p class="illustration-caption hero-art-caption" aria-hidden="true">Наше «скоро» немного растянулось.</p>
      </section>
    </div>
    <section class="steps-section" aria-labelledby="how-title">
      <div class="section-heading"><h2 id="how-title">Пять вопросов. Одно «а-а-а, вот как!»</h2><span class="section-note">У каждого может быть свой ответ</span></div>
      <div class="steps-grid">
        <article class="step"><span class="step-number">1</span><div><h3>Отправьте ссылку</h3><p>Другу, партнёру или тому, с кем хочется лучше понимать друг друга.</p></div></article>
        <article class="step"><span class="step-number">2</span><div><h3>Ответьте каждый за себя</h3><p>Ответы скрыты, пока вы оба не закончите. Можно проходить в разное время.</p></div></article>
        <article class="step"><span class="step-number">3</span><div><h3>Откройте ваше время</h3><p>Сравните диапазоны. Здесь нет правильного «скоро».</p></div></article>
      </div>
    </section>
    @if (rooms().length) {
      <section class="saved-section" aria-labelledby="saved-title"><h2 id="saved-title">Ваши комнаты</h2><p class="muted">Можно продолжить в этом браузере.</p><div class="saved-list">
        @for (room of rooms(); track room.sessionId) {
          <a class="saved-room" [routerLink]="['/s', room.sessionId]"><div><strong>{{ room.status === 'answering' ? 'Продолжить ответы' : room.status === 'waiting' ? 'Ждём другого участника' : 'Посмотреть сравнение' }}</strong><span>Доступна до {{ room.expiresAt | date:'d MMM, HH:mm':'':'ru' }}</span></div><span aria-hidden="true">↗</span></a>
        }
      </div></section>
    }
    <p class="privacy-note">Комната и ответы доступны 72 часа. Возврат — в том же браузере с сохранёнными cookies. После окончания срока данные удаляются из приложения в течение часа.</p>
  `
})
export class HomeComponent {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly storage = inject(StorageService);
  readonly rooms = signal(this.storage.rooms());
  readonly busy = signal(false);
  readonly error = signal('');
  async create(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.error.set('');
    try {
      const result = await this.api.create();
      this.storage.remember(result.sessionId, result.expiresAt);
      await this.router.navigate(['/s', result.sessionId]);
    } catch (error) { this.error.set(errorMessage(error)); }
    finally { this.busy.set(false); }
  }
}
