import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnDestroy, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, ValidatorFn } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService, ambiguousSubmission, errorCode, errorMessage, retryDelay, unavailable } from './api.service';
import { Answer, Comparison, Draft, DraftValue, MinuteRange, Question, SessionResults, SessionState, formatRange, phrase } from './models';
import { StorageService } from './storage.service';
import { AccountService } from './account.service';

export function validateDraft(question: Question, answer: DraftValue | undefined): string {
  if (!answer || answer.minMinutes === null || answer.maxMinutes === null) return 'Укажите оба значения: «От» и «До».';
  if (![answer.minMinutes, answer.maxMinutes].every(value => Number.isInteger(value))) return 'Укажите целое число минут.';
  if ([answer.minMinutes, answer.maxMinutes].some(value => value < question.minMinutes || value > question.maxMinutes)) return `Укажите от ${question.minMinutes} до ${question.maxMinutes} минут.`;
  if ([answer.minMinutes, answer.maxMinutes].some(value => value % question.step !== 0)) return `Для этого вопроса шаг — ${question.step} мин. Например: ${question.step}, ${question.step * 2}, ${question.step * 3}.`;
  if (answer.minMinutes > answer.maxMinutes) return 'Значение «От» должно быть не больше значения «До».';
  return '';
}

@Component({
  selector: 'app-room', standalone: true, imports: [DatePipe, ReactiveFormsModule, RouterLink],
  templateUrl: './room.component.html'
})
export class RoomComponent implements OnInit, OnDestroy {
  private readonly api = inject(ApiService);
  private readonly accounts = inject(AccountService);
  private readonly route = inject(ActivatedRoute);
  readonly storage = inject(StorageService);
  private readonly destroyRef = inject(DestroyRef);
  readonly id = this.route.snapshot.paramMap.get('sessionId') ?? '';
  private draft: Draft = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private expiresTimer: ReturnType<typeof setTimeout> | null = null;
  private cooldownTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshing = false;
  private externalCheckPending = false;
  private destroyed = false;
  private failures = 0;
  private nextAllowedRequestAt = 0;
  private loadedEditor = false;
  private accessGeneration = 0;
  private seenIdentityVersion: number | null = null;
  readonly state = signal<SessionState | null>(null);
  readonly results = signal<SessionResults | null>(null);
  readonly featuredComparison = computed<Comparison | undefined>(() => {
    const comparisons = this.results()?.comparisons ?? [];
    return comparisons.find(comparison => comparison.relation === 'disjoint')
      ?? comparisons.find(comparison => comparison.relation === 'overlap')
      ?? comparisons[0];
  });
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly checking = signal(false);
  readonly rateLimited = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly terminal = signal(false);
  readonly expired = signal(false);
  readonly offline = signal(!navigator.onLine);
  readonly uncertain = signal(false);
  readonly index = signal(0);
  readonly review = signal(false);
  readonly attempted = signal(false);
  readonly copyMessage = signal('');
  readonly draftRevision = signal(0);
  readonly current = computed(() => this.state()?.questions[this.index()] ?? null);
  readonly allAnswers = computed(() => {
    this.draftRevision();
    return (this.state()?.questions ?? []).map(question => ({ question, answer: this.draft[question.id] }));
  });
  readonly completedCount = computed(() => this.allAnswers().filter(item => !validateDraft(item.question, item.answer)).length);
  readonly partnerLabel = computed(() => ({ not_joined: 'Ещё не присоединился', answering: 'Отвечает на вопросы', submitted: 'Уже завершил' })[this.state()?.partnerStatus ?? 'not_joined']);
  readonly form = new FormGroup({ minMinutes: new FormControl<number | null>(null), maxMinutes: new FormControl<number | null>(null) });
  readonly format = formatRange;
  readonly phrase = phrase;
  private readonly onVisibility = (): void => {
    this.clearPoll();
    if (document.visibilityState === 'visible' && !this.terminal() && !this.results() && !this.busy()) void this.refresh(false);
  };
  private readonly onOnline = (): void => {
    this.offline.set(false);
    if (this.uncertain()) void this.reconcile();
    else void this.refresh(false);
  };
  private readonly onOffline = (): void => { this.offline.set(true); };
  private readonly onStorage = (event: StorageEvent): void => {
    if (event.key !== this.storage.roomsKey || !event.newValue || document.visibilityState !== 'visible' || this.state()?.self.status !== 'answering') return;
    try {
      const rooms: unknown = JSON.parse(event.newValue);
      if (Array.isArray(rooms) && rooms.some(room => room?.sessionId === this.id && ['waiting', 'ready'].includes(room.status))) {
        // Storage only signals that a check is needed; final answers always come from the server.
        this.externalCheckPending = this.refreshing;
        void this.refresh(false);
      }
    } catch { /* Ignore unrelated or malformed local data. */ }
  };

  constructor() {
    effect(() => {
      const version = this.accounts.identityVersion();
      untracked(() => {
        if (this.seenIdentityVersion === null) { this.seenIdentityVersion = version; return; }
        if (version === this.seenIdentityVersion) return;
        this.seenIdentityVersion = version;
        this.accessChanged();
      });
    });
    const validator: ValidatorFn = control => {
      const question = this.current();
      if (!question) return null;
      const message = validateDraft(question, control.value as DraftValue);
      return message ? { range: message } : null;
    };
    this.form.setValidators(validator);
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      const state = this.state(); const question = this.current();
      if (!state || !question || state.self.status !== 'answering') return;
      this.draft[question.id] = this.form.getRawValue();
      this.storage.saveDraft(state.sessionId, state.questionSetVersion, this.draft);
      this.draftRevision.update(value => value + 1);
    });
  }
  ngOnInit(): void {
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('online', this.onOnline);
    window.addEventListener('offline', this.onOffline);
    window.addEventListener('storage', this.onStorage);
    void this.refresh(true);
  }
  ngOnDestroy(): void {
    this.destroyed = true; this.clearPoll();
    if (this.expiresTimer) clearTimeout(this.expiresTimer);
    if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('offline', this.onOffline);
    window.removeEventListener('storage', this.onStorage);
  }
  private clearPoll(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; }
  private accessChanged(): void {
    if (this.destroyed || this.expired()) return;
    this.accessGeneration += 1;
    this.clearPoll();
    // Previously authorized answers must disappear before checking new cookies.
    // Guest drafts remain untouched; the server decides which participation is accessible.
    this.results.set(null); this.state.set(null); this.error.set(''); this.notice.set('');
    this.terminal.set(false); this.loading.set(true);
    if (this.refreshing || this.busy()) this.externalCheckPending = true;
    else void this.refresh(true);
  }
  private schedule(delay = 5000): void {
    this.clearPoll();
    if (this.destroyed || this.terminal() || this.results() || document.visibilityState !== 'visible') return;
    if (this.state()?.self.status !== 'submitted' && !this.uncertain() && !this.error() && !this.loading()) return;
    this.timer = setTimeout(() => { void this.refresh(false); }, Math.max(delay, this.nextAllowedRequestAt - Date.now()));
  }
  async refresh(initial = false): Promise<void> {
    if (this.refreshing || this.busy() || this.destroyed || this.terminal() || this.results()) return;
    if (Date.now() < this.nextAllowedRequestAt) {
      this.schedule(this.nextAllowedRequestAt - Date.now());
      return;
    }
    this.clearPoll(); this.refreshing = true; this.checking.set(true);
    const generation = this.accessGeneration;
    if (initial) this.loading.set(true);
    let delay = 5000;
    try {
      const state = await this.api.state(this.id);
      if (this.destroyed || this.terminal() || generation !== this.accessGeneration) return;
      this.acceptState(state);
      if (this.terminal()) return;
      if (this.uncertain()) { this.uncertain.set(false); this.notice.set(state.self.status === 'submitted' ? 'Отправка подтверждена. Ваши ответы сохранены.' : 'Сервер не получил ответы. Можно отправить их ещё раз.'); }
      if (state.status === 'ready') {
        const results = await this.api.results(this.id);
        if (this.destroyed || this.terminal() || generation !== this.accessGeneration) return;
        if (Date.parse(state.expiresAt) <= Date.now()) { this.expire(); return; }
        this.results.set(results);
      }
      // A ready room is refreshed successfully only after its results have loaded.
      this.error.set(''); this.offline.set(false); this.failures = 0;
    } catch (error) {
      if (this.destroyed || this.terminal() || generation !== this.accessGeneration) return;
      this.handleError(error);
      this.failures += 1;
      delay = retryDelay(error) ?? (this.failures === 1 ? 10000 : 30000);
    } finally {
      this.refreshing = false; this.checking.set(false);
      if (generation === this.accessGeneration) this.loading.set(false);
      if (this.externalCheckPending) {
        this.externalCheckPending = false;
        if (document.visibilityState === 'visible') void this.refresh(false);
      } else this.schedule(delay);
    }
  }
  private acceptState(state: SessionState): void {
    if (this.destroyed || this.terminal()) return;
    const previous = this.state();
    this.state.set(state); this.storage.update(state);
    if (state.status === 'expired' || Date.parse(state.expiresAt) <= Date.now()) { this.expire(); return; }
    if (this.expiresTimer) clearTimeout(this.expiresTimer);
    this.expiresTimer = setTimeout(() => this.expire(), Math.max(0, Date.parse(state.expiresAt) - Date.now()));
    if (state.self.status === 'submitted') {
      this.form.disable({ emitEvent: false });
      this.storage.clearDraft(state.sessionId, state.questionSetVersion);
      if (previous?.self.status === 'answering' && !this.busy() && !this.uncertain()) this.notice.set('Ответы отправлены из другой вкладки. Показываем сохранённую версию.');
    } else {
      this.form.enable({ emitEvent: false });
      if (!this.loadedEditor) {
        this.loadedEditor = true;
        this.draft = this.storage.draft(state.sessionId, state.questionSetVersion);
        this.draftRevision.update(value => value + 1);
        const firstIncomplete = state.questions.findIndex(question => validateDraft(question, this.draft[question.id]));
        this.index.set(firstIncomplete === -1 ? 0 : firstIncomplete);
        this.loadQuestion();
      }
    }
  }
  private expire(): void {
    this.expired.set(true); this.terminal.set(true); this.loading.set(false); this.clearPoll(); this.results.set(null); this.storage.forget(this.id);
    const state = this.state();
    if (state) this.storage.clearDraft(this.id, state.questionSetVersion);
  }
  private handleError(error: unknown): void {
    this.error.set(errorMessage(error));
    const delay = retryDelay(error);
    if (delay !== null) {
      this.nextAllowedRequestAt = Date.now() + delay;
      this.rateLimited.set(true);
      if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
      this.cooldownTimer = setTimeout(() => this.rateLimited.set(false), delay);
    }
    if (unavailable(error)) {
      if (errorCode(error) === 'SESSION_EXPIRED') this.expire();
      else { this.terminal.set(true); this.clearPoll(); this.results.set(null); this.storage.forget(this.id); }
    }
    if (ambiguousSubmission(error)) this.offline.set(!navigator.onLine);
  }
  private loadQuestion(): void {
    const question = this.current(); if (!question) return;
    this.form.reset(this.draft[question.id] ?? { minMinutes: null, maxMinutes: null }, { emitEvent: false });
    this.form.updateValueAndValidity({ emitEvent: false });
    this.attempted.set(false);
  }
  next(): void {
    this.attempted.set(true); this.form.markAllAsTouched();
    if (this.form.invalid || this.busy() || this.uncertain()) return;
    if (this.index() < (this.state()?.questions.length ?? 0) - 1) { this.index.update(value => value + 1); this.loadQuestion(); }
    else this.openReview();
  }
  back(): void { if (this.index() > 0) { this.index.update(value => value - 1); this.loadQuestion(); } }
  edit(index: number): void { if (this.busy() || this.uncertain()) return; this.review.set(false); this.index.set(index); this.loadQuestion(); }
  openReview(): void {
    const state = this.state(); if (!state) return;
    const invalid = state.questions.findIndex(question => validateDraft(question, this.draft[question.id]));
    if (invalid !== -1) { this.edit(invalid); this.attempted.set(true); return; }
    this.review.set(true); this.error.set('');
  }
  fieldError(): string { return this.form.errors?.['range'] as string ?? ''; }
  draftRange(answer: DraftValue | undefined): string { return answer?.minMinutes !== null && answer?.minMinutes !== undefined && answer.maxMinutes !== null ? formatRange(answer as MinuteRange) : 'Пока нет ответа'; }
  savedAnswer(questionId: string): string { const answer = this.state()?.self.answers?.find(item => item.questionId === questionId); return answer ? formatRange(answer) : '—'; }
  async submit(): Promise<void> {
    const state = this.state();
    if (!state || this.busy() || this.refreshing || this.uncertain() || this.terminal() || this.rateLimited() || state.self.status !== 'answering') return;
    if (Date.parse(state.expiresAt) <= Date.now()) { this.expire(); return; }
    const invalid = state.questions.findIndex(question => validateDraft(question, this.draft[question.id]));
    if (invalid !== -1) { this.edit(invalid); this.attempted.set(true); return; }
    const answers: Answer[] = state.questions.map(question => ({ questionId: question.id, ...this.draft[question.id] } as Answer));
    this.busy.set(true); this.error.set(''); this.clearPoll();
    const generation = this.accessGeneration;
    try {
      const result = await this.api.submit(this.id, state.questionSetVersion, answers);
      if (this.destroyed || this.terminal() || generation !== this.accessGeneration) return;
      this.acceptState(result);
      if (!this.terminal()) this.notice.set('Ответы отправлены и сохранены.');
    } catch (error) {
      if (this.destroyed || this.terminal() || generation !== this.accessGeneration) return;
      this.handleError(error);
      if (ambiguousSubmission(error) || errorCode(error) === 'ANSWERS_LOCKED') {
        this.uncertain.set(true);
        this.error.set('Проверяем, успел ли сервер сохранить ответы. Черновик остаётся в этом браузере.');
      }
    } finally {
      this.busy.set(false);
      if (this.externalCheckPending && !this.refreshing) {
        this.externalCheckPending = false;
        if (!this.destroyed && document.visibilityState === 'visible') void this.refresh(true);
      }
    }
    if (generation !== this.accessGeneration) return;
    if (this.uncertain()) await this.reconcile();
    else if (!this.terminal() && this.state()?.self.status === 'submitted') await this.refresh(false);
  }
  async reconcile(): Promise<void> { if (!this.checking()) await this.refresh(false); }
  async copy(input: HTMLInputElement): Promise<void> {
    const url = this.state()?.inviteUrl; if (!url) return;
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(url); this.copyMessage.set('Ссылка скопирована. Отправьте её нужному человеку лично.');
    } catch {
      input.focus(); input.select(); input.setSelectionRange(0, url.length);
      this.copyMessage.set('Выделили ссылку. Скопируйте её вручную и отправьте нужному человеку.');
    }
  }
  comparisonQuestion(id: string): Question | undefined { return this.results()?.questions.find(question => question.id === id); }
  barLeft(range: MinuteRange, question: Question): number { return ((range.minMinutes - question.minMinutes) / (question.maxMinutes - question.minMinutes)) * 100; }
  barWidth(range: MinuteRange, question: Question): number { return ((range.maxMinutes - range.minMinutes) / (question.maxMinutes - question.minMinutes)) * 100; }
  relationLabel(comparison: Comparison): string { return { identical: 'Одинаковые диапазоны', overlap: 'Есть пересечение', disjoint: 'Разные диапазоны · нет пересечения' }[comparison.relation]; }
  discoveryTitle(comparison: Comparison): string {
    return { identical: 'Здесь вы совпали', overlap: 'Ваше время встречается', disjoint: 'Ваше время разошлось' }[comparison.relation];
  }
  comparisonObservation(comparison: Comparison): string {
    if (comparison.relation === 'disjoint') return 'Эти диапазоны не пересекаются. Есть повод уточнить, какое время каждый имеет в виду.';
    if (comparison.relation === 'identical') return 'В этой ситуации вы указали одинаковые диапазоны. Посмотрите, как получилось с другими фразами.';
    if (comparison.intersection?.minMinutes === comparison.intersection?.maxMinutes) return 'Ваши диапазоны встречаются в одной точке. Это совпадение ответов, а не готовая договорённость.';
    return 'У ваших диапазонов есть общий участок. Можно обсудить, что каждый имел в виду.';
  }
}
