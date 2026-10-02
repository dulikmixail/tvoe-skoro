import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { MinuteRange, Question } from '@soon/shared';
import { formatRange, phrase } from '../../../shared/time/time-format';

/** A decorative view of the current valid answer; it never supplies a form value. */
@Component({
  selector: 'app-answer-preview',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './answer-preview.component.html',
  styleUrl: './answer-preview.component.css',
})
export class AnswerPreviewComponent {
  readonly question = input.required<Question>();
  readonly range = input<MinuteRange | null>(null);
  protected readonly phrase = phrase;
  protected readonly format = formatRange;
  protected readonly ribbon = computed(() => {
    const range = this.range();
    if (!range) return null;
    const question = this.question();
    const scale = 300 / (question.maxMinutes - question.minMinutes);
    return {
      start: (range.minMinutes - question.minMinutes) * scale,
      end: (range.maxMinutes - question.minMinutes) * scale,
      exact: range.minMinutes === range.maxMinutes,
    };
  });
}
