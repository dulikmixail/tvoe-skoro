import type { Answer, Question } from '@soon/shared';
export type { Answer, Question } from '@soon/shared';

export type { SessionState, Invitation, MinuteRange, Comparison, SessionResults } from '@soon/shared';
import type { MinuteRange } from '@soon/shared';
export interface DraftValue { minMinutes: number | null; maxMinutes: number | null }
export type Draft = Record<string, DraftValue>;
export interface SavedRoom {
  sessionId: string;
  expiresAt: string;
  createdAt: string;
  status: 'answering' | 'waiting' | 'ready';
}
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
    free_in_a_bit: '«Через несколько минут»'
  };
  return phrases[questionId] ?? 'Ваш ответ';
}
