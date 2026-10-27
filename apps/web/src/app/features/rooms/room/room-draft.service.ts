import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ValidatorFn } from '@angular/forms';
import type { Answer, MinuteRange, SessionState } from '@soon/shared';
import type { Draft, DraftValue } from '../../../core/browser-storage/guest-storage.types';
import { BrowserStorageService } from '../../../core/browser-storage/browser-storage.service';
import { RoomSessionService } from './room-session.service';
import { validateDraft } from './draft-validation';

/** Room-scoped editor: drafts belong only to the guest browser, separately from the account archive. */
@Injectable()
export class RoomDraftService {
  private readonly room = inject(RoomSessionService);
  private readonly storage = inject(BrowserStorageService);
  private readonly destroyRef = inject(DestroyRef);
  private draft: Draft = {};
  private loadedContext = '';
  private readonly indexState = signal(0);
  readonly index = this.indexState.asReadonly();
  private readonly reviewState = signal(false);
  readonly review = this.reviewState.asReadonly();
  private readonly attemptedState = signal(false);
  readonly attempted = this.attemptedState.asReadonly();
  private readonly draftRevisionState = signal(0);
  readonly draftRevision = this.draftRevisionState.asReadonly();
  readonly current = computed(() => this.room.state()?.questions[this.index()] ?? null);
  readonly allAnswers = computed(() => {
    this.draftRevision();
    return (this.room.state()?.questions ?? []).map((question) => ({
      question,
      answer: this.draft[question.id],
    }));
  });
  readonly completedCount = computed(
    () => this.allAnswers().filter((item) => !validateDraft(item.question, item.answer)).length,
  );
  readonly completedQuestionIds = computed(
    () =>
      new Set(
        this.allAnswers()
          .filter((item) => !validateDraft(item.question, item.answer))
          .map((item) => item.question.id),
      ),
  );
  readonly previewRange = computed<MinuteRange | null>(() => {
    this.draftRevision();
    const question = this.current();
    const answer = question ? this.draft[question.id] : undefined;
    if (
      this.room.state()?.self.status !== 'answering' ||
      !question ||
      !answer ||
      answer.minMinutes === null ||
      answer.maxMinutes === null ||
      validateDraft(question, answer)
    )
      return null;
    return { minMinutes: answer.minMinutes, maxMinutes: answer.maxMinutes };
  });
  readonly form = new FormGroup({
    minMinutes: new FormControl<number | null>(null),
    maxMinutes: new FormControl<number | null>(null),
  });
  constructor() {
    this.room.acceptedState$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((state) => this.acceptState(state));
    const validator: ValidatorFn = (control) => {
      const question = this.current();
      if (!question) return null;
      const message = validateDraft(question, control.value as DraftValue);
      return message ? { range: message } : null;
    };
    this.form.setValidators(validator);
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      const state = this.room.state();
      const question = this.current();
      if (!state || !question || state.self.status !== 'answering') return;
      this.draft[question.id] = this.form.getRawValue();
      this.storage.saveDraft(
        state.sessionId,
        state.questionSetVersion,
        this.draft,
        state.expiresAt,
        state.self.slot,
      );
      this.draftRevisionState.update((value) => value + 1);
    });
  }
  private acceptState(state: SessionState): void {
    const context = JSON.stringify([state.sessionId, state.questionSetVersion, state.self.slot]);
    const contextChanged = context !== this.loadedContext;
    if (contextChanged) {
      this.loadedContext = context;
      this.draft = {};
      this.indexState.set(0);
      this.reviewState.set(false);
      this.attemptedState.set(false);
      this.draftRevisionState.update((value) => value + 1);
    }
    if (state.self.status === 'submitted') {
      this.draft = {};
      this.draftRevisionState.update((value) => value + 1);
      this.form.disable({ emitEvent: false });
      return;
    }
    this.form.enable({ emitEvent: false });
    if (!contextChanged) return;
    this.draft = this.storage.draft(state.sessionId, state.questionSetVersion, state.self.slot);
    this.draftRevisionState.update((value) => value + 1);
    const firstIncomplete = state.questions.findIndex((question) =>
      validateDraft(question, this.draft[question.id]),
    );
    this.indexState.set(firstIncomplete === -1 ? 0 : firstIncomplete);
    this.loadQuestion();
  }
  private loadQuestion(): void {
    const question = this.current();
    if (!question) return;
    this.form.reset(this.draft[question.id] ?? { minMinutes: null, maxMinutes: null }, {
      emitEvent: false,
    });
    this.form.updateValueAndValidity({ emitEvent: false });
    this.attemptedState.set(false);
  }
  next(): void {
    this.attemptedState.set(true);
    this.form.markAllAsTouched();
    if (this.form.invalid || this.room.busy() || this.room.uncertain()) return;
    if (this.index() < (this.room.state()?.questions.length ?? 0) - 1) {
      this.indexState.update((value) => value + 1);
      this.loadQuestion();
    } else this.openReview();
  }
  back(): void {
    if (this.index() > 0) {
      this.indexState.update((value) => value - 1);
      this.loadQuestion();
    }
  }
  edit(index: number): void {
    if (this.room.busy() || this.room.uncertain()) return;
    this.reviewState.set(false);
    this.indexState.set(index);
    this.loadQuestion();
  }
  openReview(): void {
    const state = this.room.state();
    if (!state) return;
    const invalid = state.questions.findIndex((question) =>
      validateDraft(question, this.draft[question.id]),
    );
    if (invalid !== -1) {
      this.edit(invalid);
      this.attemptedState.set(true);
      return;
    }
    this.reviewState.set(true);
    this.room.dismissError();
  }
  fieldError(): string {
    return (this.form.errors?.['range'] as string) ?? '';
  }
  answersForSubmission(): Answer[] | null {
    const state = this.room.state();
    if (!state) return null;
    const invalid = state.questions.findIndex((question) =>
      validateDraft(question, this.draft[question.id]),
    );
    if (invalid !== -1) {
      this.edit(invalid);
      this.attemptedState.set(true);
      return null;
    }
    return state.questions.map(
      (question) => ({ questionId: question.id, ...this.draft[question.id] }) as Answer,
    );
  }
}
