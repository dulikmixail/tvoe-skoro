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
    walk_leave_home: '«Сейчас выйду»',
    walk_arrive_at_park: '«Буду через пару минут»',
    walk_duration: '«Давай ненадолго»',
    walk_coffee_stop: '«На минутку»',
    walk_return_home: '«Скоро вернёмся»',
  };
  return Object.hasOwn(phrases, questionId) ? phrases[questionId] : 'Ваш ответ';
}
