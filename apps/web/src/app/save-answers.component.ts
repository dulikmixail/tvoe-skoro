import { DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { PersonalAnswersState, SessionState } from '@soon/shared';
import { AccountService, accountError } from './account.service';
import { ApiService, ambiguousSubmission, retryDelay } from './api.service';
import { formatRange, phrase } from './models';

@Component({
  selector: 'app-save-answers', standalone: true, imports: [DatePipe, ReactiveFormsModule, RouterLink],
  template: `
    <section class="account-form-page save-answers-page">
      <a class="back-link" [routerLink]="['/s', id]">← К сравнению</a>
      <div class="account-sheet">
        <p class="eyebrow">ТОЛЬКО ТВОЁ «СКОРО»</p>
        @if (loading()) {
          <div class="loading-state" role="status"><span class="loader"></span><p>Проверяем твои ответы…</p></div>
        } @else if (!accounts.account()) {
          <h1>Своё время —<br><span class="hero-highlight">с собой.</span></h1>
          <p class="lead">Войди по email, чтобы сохранить свои пять ответов и вернуться к ним с другого устройства.</p>
          <p class="account-footnote">После входа ты увидишь свои ответы и отдельно подтвердишь сохранение. Сравнение и ответы другого участника остаются в общей комнате на прежние 72 часа.</p>
          <a class="button primary full-width" routerLink="/login" [queryParams]="{ returnTo: '/save/' + id }">Продолжить по email <span aria-hidden="true">↗</span></a>
          <a class="text-button account-cancel" [routerLink]="['/s', id]">Продолжить без сохранения</a>
        } @else if (claim()?.status === 'saved') {
          <div class="saved-mascots" aria-hidden="true"><img src="assets/skoriki/club-pair.svg" alt=""></div>
          <h1>Твоё «скоро»<br><span class="hero-highlight">с тобой.</span></h1>
          <p class="lead">Только твои пять ответов сохранены в аккаунте <strong class="account-email">{{ accounts.account()?.email }}</strong>.</p>
          <p class="account-footnote">Они доступны до удаления личной записи или аккаунта. Общая комната и сравнение по-прежнему исчезнут через 72 часа после её создания.</p>
          @if (claim()?.entryId; as entryId) { <a class="button primary full-width" [routerLink]="['/account/answers', entryId]">Открыть мои ответы <span aria-hidden="true">↗</span></a> }
          <a class="text-button account-cancel" [routerLink]="['/s', id]">Вернуться к сравнению</a>
        } @else if (claim()?.status === 'deleted') {
          <h1>Личная запись<br>удалена.</h1>
          <p class="lead">Эти ответы не появятся в аккаунте снова. Общая комната доступна до окончания её срока.</p>
          <a class="button secondary" [routerLink]="['/s', id]">К сравнению</a>
        } @else if (room(); as session) {
          <h1>Оставим своё<br><span class="hero-highlight">«скоро»?</span></h1>
          <p class="lead">Вот пять ответов, которые сохранятся в твоём аккаунте.</p>
          <p class="account-email-line">{{ accounts.account()?.email }} <a class="text-button" routerLink="/login" [queryParams]="{ returnTo: '/save/' + id }">Другой аккаунт</a></p>
          <div class="personal-answer-list">
            @for (question of session.questions; track question.id; let i = $index) {
              <article class="personal-answer-row"><span class="answer-number">0{{ i + 1 }}</span><div><h2>{{ phrase(question.id) }}</h2><p>{{ question.text }}</p></div><strong>{{ answer(question.id) }}</strong></article>
            }
          </div>
          <form (submit)="submit($event)" novalidate>
            <label class="consent-field" for="save-consent"><input id="save-consent" type="checkbox" [formControl]="consent" [attr.disabled]="busy() || uncertain() ? '' : null"><span>Сохранить только мои пять ответов до удаления мной личной записи или аккаунта.</span></label>
            <p class="account-footnote">Ответы другого участника, сравнение, другие комнаты и черновики не сохраняются в аккаунт. Срок этой общей комнаты — до {{ session.expiresAt | date:'d MMMM, HH:mm':'':'ru' }}.</p>
            <button type="submit" class="button primary full-width" [disabled]="!consent.value || busy() || uncertain() || coolingDown()">{{ busy() ? 'Сохраняем…' : uncertain() ? 'Проверяем сохранение…' : 'Сохранить мои ответы' }} <span aria-hidden="true">↗</span></button>
          </form>
          <a class="text-button account-cancel" [routerLink]="['/s', id]">Оставить в этой комнате</a>
        } @else if (!error()) {
          <h1>Пока нельзя<br>сохранить.</h1>
          <p class="lead">Личные ответы можно сохранить, когда вы оба закончите раунд.</p>
          <a class="button secondary" [routerLink]="['/s', id]">Вернуться в комнату</a>
        }
        @if (error()) {
          <div class="notice error" role="alert"><p>{{ error() }}</p><button type="button" class="text-button" (click)="uncertain() ? reconcile() : load()" [disabled]="busy() || coolingDown()">{{ uncertain() ? 'Проверить сохранение' : 'Повторить проверку' }}</button></div>
        }
      </div>
    </section>
  `
})
export class SaveAnswersComponent implements OnInit, OnDestroy {
  readonly accounts = inject(AccountService);
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  readonly id = this.route.snapshot.paramMap.get('sessionId') ?? '';
  readonly room = signal<SessionState | null>(null);
  readonly claim = signal<PersonalAnswersState | null>(null);
  readonly consent = new FormControl(false, { nonNullable: true });
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly uncertain = signal(false);
  readonly coolingDown = signal(false);
  readonly error = signal('');
  readonly phrase = phrase;
  private destroyed = false;
  private operation = 0;
  private cooldown: ReturnType<typeof setTimeout> | null = null;
  private initialized = false;

  constructor() {
    effect(() => {
      this.accounts.identityVersion();
      if (!this.initialized) return;
      untracked(() => {
        this.operation += 1;
        this.room.set(null); this.claim.set(null); this.consent.reset(false);
        this.uncertain.set(false);
        void this.load();
      });
    });
  }
  ngOnInit(): void { this.initialized = true; void this.load(); }
  ngOnDestroy(): void { this.destroyed = true; this.operation += 1; if (this.cooldown) clearTimeout(this.cooldown); }
  private current(operation: number, accountId: string | undefined): boolean { return !this.destroyed && operation === this.operation && accountId === this.accounts.account()?.id; }
  private pause(error: unknown): void {
    const delay = retryDelay(error); if (delay === null) return;
    this.coolingDown.set(true); if (this.cooldown) clearTimeout(this.cooldown);
    this.cooldown = setTimeout(() => this.coolingDown.set(false), delay);
  }
  async load(): Promise<void> {
    if (this.coolingDown() || this.destroyed) return;
    const operation = ++this.operation;
    this.loading.set(true); this.error.set('');
    try {
      await this.accounts.refresh();
      if (this.destroyed || operation !== this.operation) return;
      const accountId = this.accounts.account()?.id;
      if (!accountId) { this.room.set(null); this.claim.set(null); return; }
      const claim = await this.accounts.claimState(this.id);
      if (!this.current(operation, accountId)) return;
      this.claim.set(claim);
      if (claim.status === 'available') {
        const room = await this.api.state(this.id);
        if (!this.current(operation, accountId)) return;
        if (room.status === 'ready' && room.self.answers?.length === 5) this.room.set(room);
      } else this.room.set(null);
    } catch (error) {
      if (this.destroyed || operation !== this.operation) return;
      this.room.set(null); this.claim.set(null);
      this.error.set(accountError(error)); this.pause(error);
    } finally { if (!this.destroyed && operation === this.operation) this.loading.set(false); }
  }
  answer(questionId: string): string {
    const answer = this.room()?.self.answers?.find(value => value.questionId === questionId);
    return answer ? formatRange(answer) : '—';
  }
  async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.consent.value || this.busy() || this.uncertain() || this.coolingDown() || !this.room()) return;
    const operation = ++this.operation;
    const accountId = this.accounts.account()?.id;
    if (!accountId) return;
    this.busy.set(true); this.error.set('');
    let reconcile = false;
    try {
      const claim = await this.accounts.save(this.id);
      if (!this.current(operation, accountId)) return;
      this.claim.set(claim); this.room.set(null);
    } catch (error) {
      if (!this.current(operation, accountId)) return;
      this.pause(error);
      if (ambiguousSubmission(error)) { this.uncertain.set(true); this.error.set('Проверяем, сохранились ли ответы.'); reconcile = true; }
      else this.error.set(accountError(error));
    } finally { if (!this.destroyed) this.busy.set(false); }
    if (reconcile) await this.reconcile();
  }
  async reconcile(): Promise<void> {
    if (this.busy() || this.coolingDown()) return;
    const operation = ++this.operation;
    const accountId = this.accounts.account()?.id;
    this.busy.set(true);
    try {
      const claim = await this.accounts.claimState(this.id);
      if (!this.current(operation, accountId)) return;
      this.claim.set(claim); this.uncertain.set(false);
      if (claim.status === 'saved') { this.room.set(null); this.error.set(''); }
      else if (claim.status === 'available') this.error.set('Ответы ещё не сохранены. Можно повторить сохранение.');
      else { this.room.set(null); this.error.set(claim.status === 'deleted' ? 'Личная запись уже удалена.' : 'Сохранение недоступно. Вернись к сравнению.'); }
    } catch (error) {
      if (!this.current(operation, accountId)) return;
      this.pause(error); this.error.set('Пока не удалось проверить сохранение. Восстанови подключение и повтори проверку.');
    } finally { if (!this.destroyed) this.busy.set(false); }
  }
}
