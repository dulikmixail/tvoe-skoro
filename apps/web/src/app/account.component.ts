import { DatePipe } from '@angular/common';
import { Component, OnDestroy, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { PersonalAnswersSummary } from '@soon/shared';
import { AccountService, accountError } from './account.service';
import { ambiguousSubmission } from './api.service';

@Component({
  selector: 'app-account', standalone: true, imports: [DatePipe, RouterLink],
  template: `
    <section class="account-page">
      <a class="back-link" routerLink="/">← На главную</a>
      <p class="eyebrow">ТВОЁ МЕСТО В КЛУБЕ СКОРО</p>
      <h1>Мои <span class="hero-highlight">ответы.</span></h1>
      @if ((!accounts.known() && !error()) || loading()) {
        <div class="loading-state" role="status"><span class="loader"></span><p>Открываем личные ответы…</p></div>
      } @else if (accounts.account(); as account) {
        <div class="account-toolbar"><p class="account-email">{{ account.email }}</p><button type="button" class="text-button" (click)="logout()" [disabled]="busy()">{{ busy() && !confirmDelete() ? 'Выходим…' : 'Выйти' }}</button></div>
        <p class="lead">Здесь только твои ответы, которые ты сам решил сохранить. Они доступны с любого устройства после входа.</p>
        @if (entries().length) {
          <div class="archive-list">
            @for (entry of entries(); track entry.id) {
              <a class="archive-card" [routerLink]="['/account/answers', entry.id]"><span class="archive-mark" aria-hidden="true">◷</span><div><h2>Моё «скоро»</h2><p>Раунд {{ entry.completedAt | date:'d MMMM y, HH:mm':'':'ru' }}</p><span class="small muted">5 личных ответов</span></div><span aria-hidden="true">↗</span></a>
            }
          </div>
        } @else if (!error()) {
          <div class="account-empty"><img src="assets/skoriki/club-pair.svg" alt="" aria-hidden="true"><h2>У твоего времени<br>ещё всё впереди.</h2><p>После общего результата можно отдельно сохранить свои пять ответов. Вход сам по себе не добавляет комнаты в этот раздел.</p><a routerLink="/" class="button primary">Пригласить друга <span aria-hidden="true">↗</span></a></div>
        }
        <p class="privacy-note">Личные записи хранятся до твоего удаления. Общая комната, сравнение и ответы другого участника доступны только 72 часа после создания комнаты.</p>
        <section class="account-deletion">
          <h2>Твои данные — твоё решение</h2>
          @if (confirmDelete()) {
            <div class="delete-confirmation" role="group" aria-label="Подтверждение удаления аккаунта"><p><strong>Удалить аккаунт и все личные ответы?</strong> Все устройства выйдут из аккаунта. Гостевые ответы в общей комнате останутся до прежнего окончания её 72 часов.</p><div class="account-actions"><button type="button" class="button danger" (click)="deleteAccount()" [disabled]="busy()">{{ busy() ? 'Удаляем…' : 'Да, удалить аккаунт' }}</button><button type="button" class="button secondary" (click)="confirmDelete.set(false)" [disabled]="busy()">Оставить аккаунт</button></div></div>
          } @else { <button type="button" class="text-button danger-link" (click)="confirmDelete.set(true)" [disabled]="busy()">Удалить аккаунт и мои личные ответы</button> }
        </section>
      } @else {
        <div class="account-empty"><h2>Войди, чтобы открыть<br>свои ответы.</h2><p>Новый и существующий аккаунт входят одинаково: по коду на email.</p><a routerLink="/login" [queryParams]="{ returnTo: '/account' }" class="button primary">Войти по email <span aria-hidden="true">↗</span></a></div>
      }
      @if (error()) { <div class="notice error" role="alert"><p>{{ error() }}</p>@if (!busy()) { <button type="button" class="text-button" (click)="retry()">Повторить проверку</button> }</div> }
    </section>
  `
})
export class AccountComponent implements OnDestroy {
  readonly accounts = inject(AccountService);
  private readonly router = inject(Router);
  readonly entries = signal<PersonalAnswersSummary[]>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly confirmDelete = signal(false);
  private request = 0;
  private destroyed = false;

  constructor() {
    effect(() => {
      const known = this.accounts.known();
      const id = this.accounts.account()?.id;
      this.accounts.identityVersion();
      this.accounts.dataVersion();
      untracked(() => {
        this.request += 1; this.entries.set([]); this.confirmDelete.set(false);
        if (known && id) void this.load();
        else this.loading.set(!known);
      });
    });
    void this.accounts.refresh().catch(error => { this.loading.set(false); this.error.set(accountError(error)); });
  }
  ngOnDestroy(): void { this.destroyed = true; this.request += 1; }
  async retry(): Promise<void> {
    this.error.set(''); this.loading.set(true);
    try { await this.accounts.refresh(); if (this.accounts.account()) await this.load(); else this.loading.set(false); }
    catch (error) { this.loading.set(false); this.error.set(accountError(error)); }
  }
  async load(): Promise<void> {
    const id = this.accounts.account()?.id; if (!id || this.destroyed) return;
    const request = ++this.request;
    this.loading.set(true); this.error.set('');
    try {
      const result = await this.accounts.list();
      if (!this.destroyed && request === this.request && id === this.accounts.account()?.id) this.entries.set(result.entries);
    } catch (error) { if (!this.destroyed && request === this.request) this.error.set(accountError(error)); }
    finally { if (!this.destroyed && request === this.request) this.loading.set(false); }
  }
  async logout(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.error.set('');
    try { await this.accounts.logout(); if (!this.destroyed) await this.router.navigateByUrl('/'); }
    catch (error) { if (!this.destroyed) this.error.set(accountError(error)); }
    finally { this.busy.set(false); }
  }
  async deleteAccount(): Promise<void> {
    if (!this.confirmDelete() || this.busy()) return;
    this.busy.set(true); this.error.set('');
    try { await this.accounts.deleteAccount(); if (!this.destroyed) await this.router.navigateByUrl('/'); }
    catch (error) {
      if (this.destroyed) return;
      if (ambiguousSubmission(error)) {
        this.entries.set([]);
        this.error.set('Не получили подтверждение удаления. Проверяем доступ к аккаунту; пока нельзя утверждать, что данные удалены.');
        try { await this.accounts.refresh(); } catch { /* The uncertain state remains visible. */ }
      } else this.error.set(accountError(error));
    } finally { this.busy.set(false); }
  }
}
