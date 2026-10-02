import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { PersonalAnswers } from '@soon/shared';
import { AccountService, accountError } from './account.service';
import { ambiguousSubmission } from './api.service';
import { formatRange, phrase } from './models';

@Component({
  selector: 'app-personal-answers', standalone: true, imports: [DatePipe, RouterLink],
  template: `
    <section class="account-page personal-detail">
      <a class="back-link" routerLink="/account">← Все мои ответы</a>
      @if ((!accounts.known() && !error()) || loading()) {
        <div class="loading-state" role="status"><span class="loader"></span><p>Открываем твой раунд…</p></div>
      } @else if (!accounts.account()) {
        <h1>Твои ответы —<br>в твоём аккаунте.</h1><p class="lead">Войди по email, чтобы открыть личные записи.</p><a class="button primary" routerLink="/login" [queryParams]="{ returnTo: '/account' }">Войти по email</a>
      } @else if (entry(); as saved) {
        <p class="eyebrow">ПЯТЬ ЛИЧНЫХ ОЩУЩЕНИЙ ВРЕМЕНИ</p>
        <h1>Моё <span class="hero-highlight">«скоро».</span></h1>
        <p class="lead">Раунд {{ saved.completedAt | date:'d MMMM y, HH:mm':'':'ru' }}.</p>
        <p class="small muted">Сохранено {{ saved.savedAt | date:'d MMMM y, HH:mm':'':'ru' }}</p>
        <div class="personal-answer-list detail-answer-list">
          @for (question of saved.questions; track question.id; let i = $index) {
            <article class="personal-answer-row"><span class="answer-number">0{{ i + 1 }}</span><div><h2>{{ phrase(question.id) }}</h2><p>{{ question.context }}</p><p>{{ question.text }}</p></div><strong>{{ answer(question.id) }}</strong></article>
          }
        </div>
        @if (roomActive()) { <a class="button secondary" [routerLink]="['/s', saved.sourceSessionId]">Открыть общее сравнение <span aria-hidden="true">↗</span></a><p class="privacy-note">Общая комната доступна до {{ saved.roomExpiresAt | date:'d MMMM, HH:mm':'':'ru' }}. В личной записи сохранены только твои ответы.</p> }
        @else { <p class="privacy-note">Срок общей комнаты уже закончился. Твои личные ответы остаются здесь до удаления. Ответов другого участника и сравнения в этой записи нет.</p> }
        <section class="account-deletion">
          @if (confirmDelete()) {
            <div class="delete-confirmation" role="group" aria-label="Подтверждение удаления личной записи"><h2>Удалить эти пять ответов?</h2><p>Запись исчезнет из аккаунта. Общая гостевая комната останется до прежнего окончания её срока. Повторно сохранить эту запись из той же комнаты нельзя.</p><div class="account-actions"><button type="button" class="button danger" (click)="remove()" [disabled]="busy()">{{ busy() ? 'Удаляем…' : 'Да, удалить запись' }}</button><button type="button" class="button secondary" (click)="confirmDelete.set(false)" [disabled]="busy()">Оставить ответы</button></div></div>
          } @else { <button type="button" class="text-button danger-link" (click)="confirmDelete.set(true)">Удалить эту личную запись</button> }
        </section>
      }
      @if (error()) { <div class="notice error" role="alert"><p>{{ error() }}</p><button type="button" class="text-button" (click)="retry()" [disabled]="busy()">Повторить проверку</button></div> }
    </section>
  `
})
export class PersonalAnswersComponent implements OnDestroy {
  readonly accounts = inject(AccountService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';
  readonly entry = signal<PersonalAnswers | null>(null);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly confirmDelete = signal(false);
  readonly now = signal(Date.now());
  readonly phrase = phrase;
  private request = 0;
  private destroyed = false;
  private readonly timer = setInterval(() => this.now.set(Date.now()), 30000);

  constructor() {
    effect(() => {
      const known = this.accounts.known(); const account = this.accounts.account(); this.accounts.identityVersion();
      this.accounts.dataVersion();
      untracked(() => {
        this.request += 1; this.entry.set(null); this.confirmDelete.set(false);
        if (known && account) void this.load(); else this.loading.set(!known);
      });
    });
    void this.accounts.refresh().catch(error => { this.loading.set(false); this.error.set(accountError(error)); });
  }
  ngOnDestroy(): void { this.destroyed = true; this.request += 1; clearInterval(this.timer); }
  async retry(): Promise<void> {
    this.error.set(''); this.loading.set(true);
    try { await this.accounts.refresh(); if (this.accounts.account()) await this.load(); else this.loading.set(false); }
    catch (error) { this.loading.set(false); this.error.set(accountError(error)); }
  }
  roomActive(): boolean { return Date.parse(this.entry()?.roomExpiresAt ?? '') > this.now(); }
  answer(questionId: string): string { const answer = this.entry()?.answers.find(value => value.questionId === questionId); return answer ? formatRange(answer) : '—'; }
  async load(): Promise<void> {
    const accountId = this.accounts.account()?.id; if (!accountId || this.destroyed) return;
    const request = ++this.request; this.loading.set(true); this.error.set('');
    try {
      const entry = await this.accounts.entry(this.id);
      if (!this.destroyed && request === this.request && accountId === this.accounts.account()?.id) this.entry.set(entry);
    } catch (error) { if (!this.destroyed && request === this.request) { this.entry.set(null); this.error.set(accountError(error)); } }
    finally { if (!this.destroyed && request === this.request) this.loading.set(false); }
  }
  async remove(): Promise<void> {
    if (!this.confirmDelete() || this.busy()) return;
    const accountId = this.accounts.account()?.id;
    this.busy.set(true); this.error.set('');
    try {
      await this.accounts.deleteEntry(this.id);
      if (!this.destroyed && accountId === this.accounts.account()?.id) await this.router.navigateByUrl('/account');
    } catch (error) {
      if (this.destroyed || accountId !== this.accounts.account()?.id) return;
      if (ambiguousSubmission(error)) {
        try {
          await this.accounts.entry(this.id);
          this.error.set('Запись ещё доступна. Можно повторить удаление.');
        } catch (check) {
          if (check instanceof HttpErrorResponse && check.status === 404 && accountId === this.accounts.account()?.id) await this.router.navigateByUrl('/account');
          else this.error.set('Пока не удалось проверить удаление. Восстанови подключение и повтори проверку.');
        }
      } else this.error.set(accountError(error));
    } finally { this.busy.set(false); }
  }
}
