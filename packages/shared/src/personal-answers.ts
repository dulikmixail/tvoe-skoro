import type { Answer } from './answers';
import type { Question } from './questions';
import { inputRecord, validatePersonalPageQuery, ValidationError } from './validation';

export interface PersonalAnswersSummary {
  id: string;
  questionSetVersion: string;
  savedAt: string;
  completedAt: string;
  sourceSessionId: string;
  roomExpiresAt: string;
}

export interface PersonalAnswers extends PersonalAnswersSummary {
  questions: Question[];
  answers: Answer[];
}

export interface PersonalAnswersList {
  entries: PersonalAnswersSummary[];
  nextCursor: string | null;
}

export interface PersonalAnswersQuery {
  before?: string;
}

export interface PersonalAnswersState {
  status: 'available' | 'saved' | 'deleted' | 'unavailable';
  entryId?: string;
}

export function validatePersonalAnswersQuery(query: unknown): PersonalAnswersQuery {
  return validatePersonalPageQuery(query, 'личные ответы');
}

export function validateSaveConsent(body: unknown): void {
  const value = inputRecord(body, ['consent']);
  if (value.consent !== true)
    throw new ValidationError(
      { consent: 'Подтверди сохранение только своих пяти ответов.' },
      'Нужно согласие на сохранение.',
    );
}
