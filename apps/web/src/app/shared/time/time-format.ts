import type { MinuteRange } from '@soon/shared';

export function formatRange(range: MinuteRange): string {
  return range.minMinutes === range.maxMinutes
    ? `${range.minMinutes} мин`
    : `${range.minMinutes}–${range.maxMinutes} мин`;
}
export function phrase(questionId: string): string {
  const phrases: Record<string, string> = {
    call_soon: '«Скоро перезвоню»',
    late_a_little: '«Немного опоздаю»',
    short_visit: '«Зайдём ненадолго»',
    get_ready_quickly: '«Быстро соберусь»',
    free_in_a_bit: '«Через несколько минут»',
  };
  return phrases[questionId] ?? 'Ваш ответ';
}
