import { randomUUID } from 'node:crypto';
import type { PersonalAnswers, RoomTheme } from '@soon/shared';

export function personalAnswers(
  theme: RoomTheme,
  overrides: Partial<PersonalAnswers> = {},
): PersonalAnswers {
  return {
    id: randomUUID(),
    sourceSessionId: randomUUID(),
    questionSetVersion: theme.questionSetVersion,
    savedAt: '2026-10-05T11:01:00.000Z',
    completedAt: '2026-10-05T11:00:00.000Z',
    roomExpiresAt: '2026-10-08T11:00:00.000Z',
    questions: theme.questions.map((question) => ({ ...question })),
    answers: theme.questions.map((question) => ({
      questionId: question.id,
      minMinutes: question.minMinutes,
      maxMinutes: question.minMinutes,
    })),
    ...overrides,
  };
}
