import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { Comparison, MinuteRange, Question } from '@soon/shared';
import type { DraftValue } from '../../../core/browser-storage/guest-storage.types';
import { BrowserStorageService } from '../../../core/browser-storage/browser-storage.service';
import { formatRange, phrase } from '../../../shared/time/time-format';
import { RoomSessionService } from './room-session.service';
import { RoomDraftService } from './room-draft.service';
import { AnswerPreviewComponent } from './answer-preview.component';
import { SkorikCompanionComponent } from './skorik-companion.component';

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
  ],
  providers: [RoomSessionService, RoomDraftService],
  templateUrl: './room.component.html',
})
export class RoomComponent implements OnInit {
  protected readonly room = inject(RoomSessionService);
  protected readonly editor = inject(RoomDraftService);
  protected readonly storage = inject(BrowserStorageService);
  private readonly route = inject(ActivatedRoute);
  protected readonly id = this.route.snapshot.paramMap.get('sessionId') ?? '';
  protected readonly format = formatRange;
  protected readonly phrase = phrase;
  protected readonly copyMessage = signal('');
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
  ngOnInit(): void {
    this.room.start(this.id);
  }
  protected async submit(): Promise<void> {
    if (!this.room.canSubmit()) return;
    const answers = this.editor.answersForSubmission();
    if (answers) await this.room.submit(answers);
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
  protected async copy(input: HTMLInputElement): Promise<void> {
    const url = this.room.state()?.inviteUrl;
    if (!url) return;
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(url);
      this.copyMessage.set('Ссылка скопирована. Отправьте её нужному человеку лично.');
    } catch {
      input.focus();
      input.select();
      input.setSelectionRange(0, url.length);
      this.copyMessage.set('Выделили ссылку. Скопируйте её вручную и отправьте нужному человеку.');
    }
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
  protected discoveryTitle(comparison: Comparison): string {
    return {
      identical: 'Здесь вы совпали',
      overlap: 'Ваше время встречается',
      disjoint: 'Ваше время разошлось',
    }[comparison.relation];
  }
  protected comparisonObservation(comparison: Comparison): string {
    if (comparison.relation === 'disjoint')
      return 'Эти диапазоны не пересекаются. Есть повод уточнить, какое время каждый имеет в виду.';
    if (comparison.relation === 'identical')
      return 'В этой ситуации вы указали одинаковые диапазоны. Посмотрите, как получилось с другими фразами.';
    if (comparison.intersection?.minMinutes === comparison.intersection?.maxMinutes)
      return 'Ваши диапазоны встречаются в одной точке. Это совпадение ответов, а не готовая договорённость.';
    return 'У ваших диапазонов есть общий участок. Можно обсудить, что каждый имел в виду.';
  }
}
