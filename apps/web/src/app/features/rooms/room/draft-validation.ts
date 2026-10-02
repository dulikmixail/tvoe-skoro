import type { Question } from '@soon/shared';
import type { DraftValue } from '../../../core/browser-storage/guest-storage.types';

export function validateDraft(question: Question, answer: DraftValue | undefined): string {
  if (!answer || answer.minMinutes === null || answer.maxMinutes === null)
    return 'Укажите оба значения: «От» и «До».';
  if (![answer.minMinutes, answer.maxMinutes].every((value) => Number.isInteger(value)))
    return 'Укажите целое число минут.';
  if (
    [answer.minMinutes, answer.maxMinutes].some(
      (value) => value < question.minMinutes || value > question.maxMinutes,
    )
  )
    return `Укажите от ${question.minMinutes} до ${question.maxMinutes} минут.`;
  if ([answer.minMinutes, answer.maxMinutes].some((value) => value % question.step !== 0))
    return `Для этого вопроса шаг — ${question.step} мин. Например: ${question.step}, ${question.step * 2}, ${question.step * 3}.`;
  if (answer.minMinutes > answer.maxMinutes)
    return 'Значение «От» должно быть не больше значения «До».';
  return '';
}
