import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  afterRenderEffect,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { Comparison, MinuteRange, Question, RoomThemeId } from '@soon/shared';
import { DEFAULT_ROOM_THEME_ID, ROOM_THEMES, roomThemeForVersion } from '@soon/shared';
import type { DraftValue } from '../../../core/browser-storage/guest-storage.types';
import { BrowserStorageService } from '../../../core/browser-storage/browser-storage.service';
import { AccountService } from '../../../core/account/account.service';
import { formatRange, phrase } from '../../../shared/time/time-format';
import { themeTitle } from '../../../shared/themes/theme-presentation';
import { ThemePickerComponent } from '../../../shared/themes/theme-picker.component';
import { RoomSessionService } from './room-session.service';
import { RoomDraftService } from './room-draft.service';
import { AnswerPreviewComponent } from './answer-preview.component';
import { SkorikCompanionComponent } from './skorik-companion.component';
import { RoundOpeningComponent } from './round-opening.component';
import { InviteShareComponent } from './invite-share.component';
import { TimeRangeInputComponent } from './time-range-input.component';
import { RoomApiService } from '../data-access/room-api.service';
import { errorMessage, retryDelay } from '../../../core/http/request-errors';

@Component({
  selector: 'app-room',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    ReactiveFormsModule,
    RouterLink,
    AnswerPreviewComponent,
    SkorikCompanionComponent,
    RoundOpeningComponent,
    InviteShareComponent,
    TimeRangeInputComponent,
    ThemePickerComponent,
  ],
  providers: [RoomSessionService, RoomDraftService],
  templateUrl: './room.component.html',
  styleUrl: './room.component.css',
})
export class RoomComponent implements OnInit {
  protected readonly room = inject(RoomSessionService);
  protected readonly editor = inject(RoomDraftService);
  protected readonly storage = inject(BrowserStorageService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(RoomApiService);
  private readonly accounts = inject(AccountService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly id = this.route.snapshot.paramMap.get('sessionId') ?? '';
  protected readonly format = formatRange;
  protected readonly phrase = phrase;
  protected readonly themeTitle = themeTitle;
  protected readonly newRoundBusy = signal(false);
  protected readonly newRoundError = signal('');
  protected readonly newRoundRetryAt = signal<number | null>(null);
  protected readonly choosingTheme = signal(false);
  protected readonly nextTheme = signal<RoomThemeId>(DEFAULT_ROOM_THEME_ID);
  private readonly scene = computed(() => {
    if (this.room.loading()) return 'loading';
    if (this.room.terminal()) return 'terminal';
    if (this.room.results()) return 'results';
    if (!this.room.state()) return 'loading';
    if (this.room.state()?.self.status === 'submitted') return 'waiting';
    if (this.editor.review()) return 'review';
    return `question:${this.editor.current()?.id}`;
  });
  protected readonly featuredComparison = computed<Comparison | undefined>(() => {
    const comparisons = this.room.results()?.comparisons ?? [];
    return (
      comparisons.find((comparison) => comparison.relation === 'disjoint') ??
      comparisons.find((comparison) => comparison.relation === 'overlap') ??
      comparisons[0]
    );
  });
  protected readonly partnerLabel = computed(
    () =>
      ({
        not_joined: 'Ещё не присоединился',
        answering: 'Отвечает на вопросы',
        submitted: 'Уже завершил',
      })[this.room.state()?.partnerStatus ?? 'not_joined'],
  );
  private newRoundTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    let previousScene = '';
    afterRenderEffect({
      write: () => {
        const scene = this.scene();
        if (scene === previousScene) return;
        const initialQuestion =
          scene.startsWith('question:') && (previousScene === '' || previousScene === 'loading');
        previousScene = scene;
        if (scene === 'loading') return;
        if (initialQuestion) {
          // Keep the invitation above the first question visible and in keyboard order.
          this.host.nativeElement
            .closest<HTMLElement>('#main-content')
            ?.focus({ preventScroll: true });
          return;
        }
        const heading = this.host.nativeElement.querySelector<HTMLElement>('h1[tabindex="-1"]');
        if (!heading) return;
        heading.focus({ preventScroll: true });
        const panel = heading.closest(
          '.question-panel, .review-panel, .waiting-panel, .results-page, .service-panel',
        );
        (panel ?? heading).scrollIntoView({ block: 'start' });
      },
    });
    this.destroyRef.onDestroy(() => clearTimeout(this.newRoundTimer));
  }

  ngOnInit(): void {
    this.room.start(this.id);
  }

  protected next(): void {
    this.editor.next();
    if (!this.editor.attempted() || !this.editor.form.invalid) return;
    afterNextRender(
      {
        write: () => {
          const input =
            this.host.nativeElement.querySelector<HTMLInputElement>(
              '.number-field input:invalid',
            ) ?? this.host.nativeElement.querySelector<HTMLInputElement>('#range-min');
          input?.focus();
        },
      },
      { injector: this.injector },
    );
  }

  protected async submit(): Promise<void> {
    if (!this.room.canSubmit()) return;
    const answers = this.editor.answersForSubmission();
    if (answers) await this.room.submit(answers);
  }

  protected chooseAnotherTheme(): void {
    if (this.newRoundBusy() || !this.room.results()) return;
    const currentVersion = this.room.results()!.questionSetVersion;
    this.nextTheme.set(
      ROOM_THEMES.find((theme) => theme.questionSetVersion !== currentVersion)?.id ??
        DEFAULT_ROOM_THEME_ID,
    );
    this.newRoundError.set('');
    this.choosingTheme.set(true);
    this.focusAfterRender('.next-theme-panel input:checked');
  }

  protected cancelThemeChoice(): void {
    if (this.newRoundBusy()) return;
    this.choosingTheme.set(false);
    this.newRoundError.set('');
    this.focusAfterRender('#choose-next-theme');
  }

  protected async createRound(themeId?: RoomThemeId): Promise<void> {
    const results = this.room.results();
    const expiresAt = this.room.state()?.expiresAt;
    if (
      this.newRoundBusy() ||
      this.newRoundRetryAt() ||
      this.room.offline() ||
      !results ||
      !expiresAt
    )
      return;
    if (Date.now() >= Date.parse(expiresAt)) {
      this.newRoundError.set('Срок этой комнаты закончился. Выбери новый раунд на главной.');
      return;
    }
    const theme =
      themeId === undefined
        ? roomThemeForVersion(results.questionSetVersion)
        : ROOM_THEMES.find((candidate) => candidate.id === themeId);
    if (!theme) {
      this.newRoundError.set('Для этой версии вопросов новый раунд пока недоступен.');
      return;
    }
    const identityVersion = this.accounts.identityVersion();
    const current = (): boolean =>
      !this.destroyRef.destroyed &&
      this.accounts.identityVersion() === identityVersion &&
      this.room.results() === results &&
      Date.now() < Date.parse(expiresAt);
    this.newRoundBusy.set(true);
    this.newRoundError.set('');
    try {
      const result = await this.api.create(theme.id);
      if (!current()) return;
      this.storage.remember(
        result.sessionId,
        result.expiresAt,
        'answering',
        result.questionSetVersion,
      );
      await this.router.navigate(['/s', result.sessionId]);
    } catch (error) {
      if (!current()) return;
      this.newRoundError.set(errorMessage(error));
      const delay = retryDelay(error);
      if (delay !== null) {
        this.newRoundRetryAt.set(Date.now() + delay);
        this.newRoundTimer = setTimeout(() => this.newRoundRetryAt.set(null), delay);
      }
    } finally {
      if (!this.destroyRef.destroyed) this.newRoundBusy.set(false);
    }
  }

  protected draftRange(answer: DraftValue | undefined): string {
    return answer?.minMinutes !== null &&
      answer?.minMinutes !== undefined &&
      answer.maxMinutes !== null
      ? formatRange(answer as MinuteRange)
      : 'Пока нет ответа';
  }

  protected savedAnswer(questionId: string): string {
    const answer = this.room.state()?.self.answers?.find((item) => item.questionId === questionId);
    return answer ? formatRange(answer) : '—';
  }

  protected comparisonQuestion(id: string): Question | undefined {
    return this.room.results()?.questions.find((question) => question.id === id);
  }

  protected barLeft(range: MinuteRange, question: Question): number {
    return (
      ((range.minMinutes - question.minMinutes) / (question.maxMinutes - question.minMinutes)) * 100
    );
  }

  protected barWidth(range: MinuteRange, question: Question): number {
    return (
      ((range.maxMinutes - range.minMinutes) / (question.maxMinutes - question.minMinutes)) * 100
    );
  }

  protected relationLabel(comparison: Comparison): string {
    return {
      identical: 'Одинаковые диапазоны',
      overlap: 'Есть пересечение',
      disjoint: 'Разные диапазоны · нет пересечения',
    }[comparison.relation];
  }

  private focusAfterRender(selector: string): void {
    afterNextRender(
      {
        write: () => {
          if (!this.destroyRef.destroyed)
            this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus();
        },
      },
      { injector: this.injector },
    );
  }
}
