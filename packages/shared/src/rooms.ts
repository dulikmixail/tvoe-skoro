import type { Answer, Comparison } from './answers';
import type { Question } from './questions';
import { QUESTION_SET_VERSION } from './questions';
import type { RoomTheme, RoomThemeId } from './themes';
import { EVERYDAY_THEME, QUESTION_SETS, ROOM_THEMES } from './themes';
import { isRecord, ValidationError } from './validation';

export interface CreateSessionRequest {
  themeId?: RoomThemeId;
}

export interface CreatedSession {
  sessionId: string;
  inviteUrl: string;
  expiresAt: string;
  questionSetVersion: string;
}

export interface SessionState {
  sessionId: string;
  status: 'expired' | 'ready' | 'waiting_for_partner' | 'in_progress';
  expiresAt: string;
  questionSetVersion: string;
  questions: Question[];
  self: { slot: 1 | 2; status: 'answering' | 'submitted'; answers: Answer[] | null };
  partnerStatus: 'not_joined' | 'answering' | 'submitted';
  inviteUrl?: string;
}

export interface Invitation {
  expiresAt: string;
  questionSetVersion: string;
  action: 'join' | 'resume' | 'unavailable';
  sessionId?: string;
}

export interface SessionResults {
  sessionId: string;
  questionSetVersion: string;
  questions: Question[];
  comparisons: Comparison[];
}

export interface Submission {
  questionSetVersion: string;
  answers: Answer[];
}

/** An omitted theme preserves the original room; unknown choices never fall back. */
export function validateCreateSession(body: unknown): RoomTheme {
  if (body === undefined) return EVERYDAY_THEME;
  if (!isRecord(body) || Object.keys(body).some((key) => key !== 'themeId')) {
    throw new ValidationError(
      { body: 'Ожидается объект только с необязательным полем themeId.' },
      'Проверь выбранную тему комнаты.',
    );
  }
  if (!Object.hasOwn(body, 'themeId')) return EVERYDAY_THEME;
  const theme = ROOM_THEMES.find((candidate) => candidate.id === body.themeId);
  if (!theme) {
    throw new ValidationError(
      { themeId: 'Выбери доступную тему комнаты.' },
      'Эта тема комнаты недоступна.',
    );
  }
  return theme;
}

function isQuestionMinute(value: unknown, question: Question): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= question.minMinutes &&
    value <= question.maxMinutes &&
    value % question.step === 0
  );
}

/** Validate unknown JSON, reject additional keys and canonicalize answer ordering. */
export function validateSubmission(body: unknown, version = QUESTION_SET_VERSION): Answer[] {
  const errors: Record<string, string> = {};
  const questions = Object.hasOwn(QUESTION_SETS, version) ? QUESTION_SETS[version] : undefined;
  if (!questions || !isRecord(body))
    throw new ValidationError({ body: 'Некорректный набор ответов.' });
  if (Object.keys(body).some((key) => !['questionSetVersion', 'answers'].includes(key)))
    errors.body = 'Неизвестные поля запроса.';
  if (body.questionSetVersion !== version)
    errors.questionSetVersion = 'Версия вопросов не совпадает с комнатой.';
  if (!Array.isArray(body.answers) || body.answers.length !== questions.length)
    errors.answers = 'Нужны ответы ровно на все пять вопросов.';
  const seen = new Set<string>();
  const validated = new Map<string, Answer>();
  if (Array.isArray(body.answers)) {
    body.answers.forEach((value: unknown, index: number) => {
      const path = `answers.${index}`;
      if (!isRecord(value)) {
        errors[path] = 'Ожидается ответ.';
        return;
      }
      if (
        Object.keys(value).some((key) => !['questionId', 'minMinutes', 'maxMinutes'].includes(key))
      )
        errors[path] = 'Неизвестные поля ответа.';
      const question = questions.find((q) => q.id === value.questionId);
      if (!question) {
        errors[`${path}.questionId`] = 'Неизвестный вопрос.';
        return;
      }
      if (seen.has(question.id)) errors[`${path}.questionId`] = 'Вопрос повторяется.';
      seen.add(question.id);
      const min = value.minMinutes;
      const max = value.maxMinutes;
      const minValid = isQuestionMinute(min, question);
      const maxValid = isQuestionMinute(max, question);
      for (const [name, valid] of [
        ['minMinutes', minValid],
        ['maxMinutes', maxValid],
      ] as const) {
        if (!valid) {
          errors[`${question.id}.${name}`] =
            `Введите целое число от ${question.minMinutes} до ${question.maxMinutes} с шагом ${question.step}.`;
        }
      }
      if (typeof min === 'number' && typeof max === 'number' && min > max)
        errors[question.id] = 'Значение «От» не может быть больше «До».';
      if (minValid && maxValid && min <= max)
        validated.set(question.id, {
          questionId: question.id,
          minMinutes: min,
          maxMinutes: max,
        });
    });
  }
  for (const question of questions)
    if (!seen.has(question.id)) errors[question.id] = 'Ответьте на этот вопрос.';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return questions.map((question) => validated.get(question.id)!);
}
