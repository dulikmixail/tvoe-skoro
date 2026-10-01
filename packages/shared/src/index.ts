export const QUESTION_SET_VERSION = 'time-ru-v1';

export interface Question {
  id: string;
  context: string;
  text: string;
  minMinutes: number;
  maxMinutes: number;
  step: number;
}

export const QUESTIONS: readonly Question[] = [
  { id: 'call_soon', context: 'Вы переписываетесь вечером, вопрос несрочный. Человек пишет: «Скоро перезвоню».', text: 'Через сколько минут ты ожидаешь звонка?', minMinutes: 0, maxMinutes: 180, step: 1 },
  { id: 'late_a_little', context: 'Вы договорились встретиться в определённое время. Человек предупреждает: «Немного опоздаю».', text: 'На сколько минут позже он, по твоему пониманию, придёт?', minMinutes: 0, maxMinutes: 60, step: 1 },
  { id: 'short_visit', context: 'Друг предлагает после работы зайти в гости: «Зайдём ненадолго».', text: 'Сколько минут, по твоему пониманию, продлится визит?', minMinutes: 0, maxMinutes: 240, step: 5 },
  { id: 'get_ready_quickly', context: 'Вы собираетесь выйти на обычную прогулку. Человек говорит: «Я быстро соберусь».', text: 'Через сколько минут он будет готов выйти?', minMinutes: 0, maxMinutes: 60, step: 1 },
  { id: 'free_in_a_bit', context: 'Дома человек заканчивает несрочное дело и говорит: «Освобожусь через несколько минут».', text: 'Через сколько минут ты ожидаешь, что он освободится?', minMinutes: 0, maxMinutes: 60, step: 1 },
];

// Keep previous sets until all rooms pinned to them have expired.
export const QUESTION_SETS: Readonly<Record<string, readonly Question[]>> = { [QUESTION_SET_VERSION]: QUESTIONS };
export interface MinuteRange { minMinutes: number; maxMinutes: number }
export interface Answer extends MinuteRange { questionId: string }
export type Relation = 'identical' | 'overlap' | 'disjoint';
export interface Comparison {
  questionId: string;
  yourRange: MinuteRange;
  partnerRange: MinuteRange;
  relation: Relation;
  intersection: MinuteRange | null;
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
export interface Submission { questionSetVersion: string; answers: Answer[] }
export interface ApiError { code: string; message: string; fieldErrors?: Record<string, string> }

export class ValidationError extends Error {
  readonly code = 'VALIDATION_ERROR';
  constructor(public readonly fieldErrors: Record<string, string>) {
    super('Проверьте ответы на все пять вопросов.');
    this.name = 'ValidationError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validate unknown JSON, reject additional keys and canonicalize answer ordering. */
export function validateSubmission(body: unknown, version = QUESTION_SET_VERSION): Answer[] {
  const errors: Record<string, string> = {};
  const questions = QUESTION_SETS[version];
  if (!questions || !isRecord(body)) throw new ValidationError({ body: 'Некорректный набор ответов.' });
  if (Object.keys(body).some(key => !['questionSetVersion', 'answers'].includes(key))) errors.body = 'Неизвестные поля запроса.';
  if (body.questionSetVersion !== version) errors.questionSetVersion = 'Версия вопросов не совпадает с комнатой.';
  if (!Array.isArray(body.answers) || body.answers.length !== questions.length) errors.answers = 'Нужны ответы ровно на все пять вопросов.';
  const found = new Map<string, Answer>();
  if (Array.isArray(body.answers)) {
    body.answers.forEach((value: unknown, index: number) => {
      const path = `answers.${index}`;
      if (!isRecord(value)) { errors[path] = 'Ожидается ответ.'; return; }
      if (Object.keys(value).some(key => !['questionId', 'minMinutes', 'maxMinutes'].includes(key))) errors[path] = 'Неизвестные поля ответа.';
      const question = questions.find(q => q.id === value.questionId);
      if (!question) { errors[`${path}.questionId`] = 'Неизвестный вопрос.'; return; }
      if (found.has(question.id)) errors[`${path}.questionId`] = 'Вопрос повторяется.';
      const min = value.minMinutes;
      const max = value.maxMinutes;
      for (const [name, number] of [['minMinutes', min], ['maxMinutes', max]] as const) {
        if (typeof number !== 'number' || !Number.isInteger(number) || number < question.minMinutes || number > question.maxMinutes || number % question.step !== 0) {
          errors[`${question.id}.${name}`] = `Введите целое число от ${question.minMinutes} до ${question.maxMinutes} с шагом ${question.step}.`;
        }
      }
      if (typeof min === 'number' && typeof max === 'number' && min > max) errors[question.id] = 'Значение «От» не может быть больше «До».';
      found.set(question.id, { questionId: question.id, minMinutes: min as number, maxMinutes: max as number });
    });
  }
  for (const question of questions) if (!found.has(question.id)) errors[question.id] = 'Ответьте на этот вопрос.';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return questions.map(question => found.get(question.id)!);
}

export function compareRanges(a: MinuteRange, b: MinuteRange): { relation: Relation; intersection: MinuteRange | null } {
  const minMinutes = Math.max(a.minMinutes, b.minMinutes);
  const maxMinutes = Math.min(a.maxMinutes, b.maxMinutes);
  return {
    relation: a.minMinutes === b.minMinutes && a.maxMinutes === b.maxMinutes ? 'identical' : minMinutes <= maxMinutes ? 'overlap' : 'disjoint',
    intersection: minMinutes <= maxMinutes ? { minMinutes, maxMinutes } : null,
  };
}
