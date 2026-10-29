import type { MinuteRange } from './answers';
import type { Question } from './questions';
import { validatePersonalPageQuery } from './validation';

export interface PersonalHistoryQuery {
  before?: string;
}

export interface PersonalHistoryEntry {
  entryId: string;
  completedAt: string;
  answer: MinuteRange | null;
}

export interface PersonalHistoryPage {
  questionSetVersion: string;
  question: Question;
  entries: PersonalHistoryEntry[];
  nextCursor: string | null;
}

/** Historical IDs need a safe path shape, without a current-question allowlist. */
export function isHistoryQuestionId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 128 &&
    /^[\p{L}\p{N}_-]+$/u.test(value)
  );
}

export function validatePersonalHistoryQuery(query: unknown): PersonalHistoryQuery {
  return validatePersonalPageQuery(query, 'историю');
}
