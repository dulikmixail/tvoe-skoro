import { WALK_THEME } from './themes/walk';

export { WALK_THEME } from './themes/walk';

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
  {
    id: 'call_soon',
    context: 'Вы переписываетесь вечером, вопрос несрочный. Человек пишет: «Скоро перезвоню».',
    text: 'Через сколько минут ты ожидаешь звонка?',
    minMinutes: 0,
    maxMinutes: 180,
    step: 1,
  },
  {
    id: 'late_a_little',
    context:
      'Вы договорились встретиться в определённое время. Человек предупреждает: «Немного опоздаю».',
    text: 'На сколько минут позже он, по твоему пониманию, придёт?',
    minMinutes: 0,
    maxMinutes: 60,
    step: 1,
  },
  {
    id: 'short_visit',
    context: 'Друг предлагает после работы зайти в гости: «Зайдём ненадолго».',
    text: 'Сколько минут, по твоему пониманию, продлится визит?',
    minMinutes: 0,
    maxMinutes: 240,
    step: 5,
  },
  {
    id: 'get_ready_quickly',
    context: 'Вы собираетесь выйти на обычную прогулку. Человек говорит: «Я быстро соберусь».',
    text: 'Через сколько минут он будет готов выйти?',
    minMinutes: 0,
    maxMinutes: 60,
    step: 1,
  },
  {
    id: 'free_in_a_bit',
    context:
      'Дома человек заканчивает несрочное дело и говорит: «Освобожусь через несколько минут».',
    text: 'Через сколько минут ты ожидаешь, что он освободится?',
    minMinutes: 0,
    maxMinutes: 60,
    step: 1,
  },
];

export type RoomThemeId = 'everyday' | 'walk';
export interface RoomTheme {
  readonly id: RoomThemeId;
  readonly title: string;
  readonly description: string;
  readonly shortDescription: string;
  readonly questionSetVersion: string;
  readonly questions: readonly Question[];
}
export const DEFAULT_ROOM_THEME_ID: RoomThemeId = 'everyday';
export const EVERYDAY_THEME: RoomTheme = {
  id: DEFAULT_ROOM_THEME_ID,
  title: 'Повседневное «скоро»',
  description:
    'Звонок, встреча, визит, сборы и дела дома — пять обычных ситуаций, в которых у каждого своё время.',
  shortDescription: 'Пять знакомых фраз о времени на каждый день.',
  questionSetVersion: QUESTION_SET_VERSION,
  questions: QUESTIONS,
};
export const ROOM_THEMES: readonly RoomTheme[] = [EVERYDAY_THEME, WALK_THEME];

/** Find a selectable theme without replacing an unknown or historical version. */
export function roomThemeForVersion(version: string): RoomTheme | undefined {
  return ROOM_THEMES.find((theme) => theme.questionSetVersion === version);
}

// Retain published sets for rooms and personal answers pinned to their versions.
export const QUESTION_SETS: Readonly<Record<string, readonly Question[]>> = {
  [QUESTION_SET_VERSION]: QUESTIONS,
  [WALK_THEME.questionSetVersion]: WALK_THEME.questions,
};
export interface CreateSessionRequest {
  themeId?: RoomThemeId;
}
export interface CreatedSession {
  sessionId: string;
  inviteUrl: string;
  expiresAt: string;
  questionSetVersion: string;
}
export interface MinuteRange {
  minMinutes: number;
  maxMinutes: number;
}
export interface Answer extends MinuteRange {
  questionId: string;
}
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
export interface Submission {
  questionSetVersion: string;
  answers: Answer[];
}
export interface ApiError {
  code: string;
  message: string;
  fieldErrors?: Record<string, string>;
}

export class ValidationError extends Error {
  readonly code = 'VALIDATION_ERROR';
  constructor(
    public readonly fieldErrors: Record<string, string>,
    message = 'Проверьте ответы на все пять вопросов.',
  ) {
    super(message);
    this.name = 'ValidationError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
  const found = new Map<string, Answer>();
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
      if (found.has(question.id)) errors[`${path}.questionId`] = 'Вопрос повторяется.';
      const min = value.minMinutes;
      const max = value.maxMinutes;
      for (const [name, number] of [
        ['minMinutes', min],
        ['maxMinutes', max],
      ] as const) {
        if (
          typeof number !== 'number' ||
          !Number.isInteger(number) ||
          number < question.minMinutes ||
          number > question.maxMinutes ||
          number % question.step !== 0
        ) {
          errors[`${question.id}.${name}`] =
            `Введите целое число от ${question.minMinutes} до ${question.maxMinutes} с шагом ${question.step}.`;
        }
      }
      if (typeof min === 'number' && typeof max === 'number' && min > max)
        errors[question.id] = 'Значение «От» не может быть больше «До».';
      found.set(question.id, {
        questionId: question.id,
        minMinutes: min as number,
        maxMinutes: max as number,
      });
    });
  }
  for (const question of questions)
    if (!found.has(question.id)) errors[question.id] = 'Ответьте на этот вопрос.';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return questions.map((question) => found.get(question.id)!);
}

export function compareRanges(
  a: MinuteRange,
  b: MinuteRange,
): { relation: Relation; intersection: MinuteRange | null } {
  const minMinutes = Math.max(a.minMinutes, b.minMinutes);
  const maxMinutes = Math.min(a.maxMinutes, b.maxMinutes);
  return {
    relation:
      a.minMinutes === b.minMinutes && a.maxMinutes === b.maxMinutes
        ? 'identical'
        : minMinutes <= maxMinutes
          ? 'overlap'
          : 'disjoint',
    intersection: minMinutes <= maxMinutes ? { minMinutes, maxMinutes } : null,
  };
}

export interface Account {
  id: string;
  email: string;
}
export interface AccountState {
  account: Account | null;
}
export interface EmailChallenge {
  challengeId: string;
  expiresAt: string;
  resendAt: string;
}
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
export interface PersonalDictionaryPage {
  entries: PersonalAnswers[];
  nextCursor: string | null;
}
export interface PersonalDictionaryQuery {
  before?: string;
  q?: string;
  themeId?: RoomThemeId;
}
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
export interface PersonalAnswersState {
  status: 'available' | 'saved' | 'deleted' | 'unavailable';
  entryId?: string;
}

/** Extract a phrase only from the saved question, including historical wording. */
export function dictionaryPhrase(question: Question): string {
  return question.context.match(/«[^»]+»/u)?.[0] ?? question.text;
}

export function normalizeDictionarySearch(value: string): string {
  return value
    .toLowerCase()
    .replace(/ё/gu, 'е')
    .replace(/[«»"]/gu, '')
    .trim()
    .replace(/\s+/gu, ' ');
}

export function dictionaryMatchesQuestion(question: Question, q: string): boolean {
  return normalizeDictionarySearch(dictionaryPhrase(question)).includes(
    normalizeDictionarySearch(q),
  );
}

export function validatePersonalDictionaryQuery(query: unknown): PersonalDictionaryQuery {
  if (
    !isRecord(query) ||
    Object.keys(query).some((key) => !['before', 'q', 'themeId'].includes(key))
  ) {
    throw new ValidationError(
      { query: 'Допустимы только необязательные параметры before, q и themeId.' },
      'Не удалось открыть страницу словарика. Проверь параметры запроса.',
    );
  }
  const result: PersonalDictionaryQuery = {};
  const errors: Record<string, string> = {};
  if (Object.hasOwn(query, 'before')) {
    if (
      typeof query.before !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query.before)
    )
      errors.before = 'Укажи идентификатор сохранённой записи для продолжения.';
    else result.before = query.before;
  }
  if (Object.hasOwn(query, 'q')) {
    if (
      typeof query.q !== 'string' ||
      query.q.length > 80 ||
      /\p{Cc}/u.test(query.q.replace(/\s/gu, ''))
    )
      errors.q = 'Введи фразу длиной до 80 символов без управляющих знаков.';
    else {
      const q = normalizeDictionarySearch(query.q);
      if (q) result.q = q;
    }
  }
  if (Object.hasOwn(query, 'themeId')) {
    const theme = ROOM_THEMES.find((value) => value.id === query.themeId);
    if (!theme) errors.themeId = 'Выбери известную тему или все темы.';
    else result.themeId = theme.id;
  }
  if (Object.keys(errors).length)
    throw new ValidationError(
      errors,
      'Не удалось открыть страницу словарика. Проверь параметры запроса.',
    );
  return result;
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

export function validatePersonalAnswersQuery(query: unknown): PersonalAnswersQuery {
  return validatePersonalPageQuery(query, 'личные ответы');
}

function validatePersonalPageQuery(query: unknown, subject: string): { before?: string } {
  if (!isRecord(query) || Object.keys(query).some((key) => key !== 'before'))
    throw new ValidationError(
      { query: 'Допустим только необязательный параметр before.' },
      `Не удалось открыть ${subject}. Проверь параметры запроса.`,
    );
  if (!Object.hasOwn(query, 'before')) return {};
  if (
    typeof query.before !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query.before)
  )
    throw new ValidationError(
      { before: 'Укажи идентификатор сохранённой записи для продолжения.' },
      `Не удалось открыть следующую страницу: ${subject}.`,
    );
  return { before: query.before };
}

function inputRecord(body: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!isRecord(body) || Object.keys(body).some((key) => !keys.includes(key))) {
    throw new ValidationError({ body: 'Некорректные поля запроса.' }, 'Проверь данные формы.');
  }
  return body;
}
export function validateEmailRequest(body: unknown): { email: string } {
  const value = inputRecord(body, ['email']);
  const email = typeof value.email === 'string' ? value.email.trim().toLowerCase() : '';
  // The email address is also used as a single SMTP recipient, never as a header.
  const parts = email.split('@');
  if (
    email.length > 254 ||
    parts.length !== 2 ||
    parts[0].length > 64 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(
      email,
    ) ||
    parts[0].startsWith('.') ||
    parts[0].endsWith('.') ||
    parts[0].includes('..') ||
    parts[1].split('.').some((label) => label.length > 63)
  ) {
    throw new ValidationError(
      { email: 'Введи адрес почты, например name@example.com.' },
      'Проверь адрес почты.',
    );
  }
  return { email };
}
export function validateCodeRequest(body: unknown): { challengeId: string; code: string } {
  const value = inputRecord(body, ['challengeId', 'code']);
  if (
    typeof value.challengeId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.challengeId) ||
    typeof value.code !== 'string' ||
    !/^\d{6}$/.test(value.code)
  ) {
    throw new ValidationError(
      { code: 'Введи все шесть цифр из письма.' },
      'Проверь код из письма.',
    );
  }
  return { challengeId: value.challengeId, code: value.code };
}
export function validateSaveConsent(body: unknown): void {
  const value = inputRecord(body, ['consent']);
  if (value.consent !== true)
    throw new ValidationError(
      { consent: 'Подтверди сохранение только своих пяти ответов.' },
      'Нужно согласие на сохранение.',
    );
}
export function validateAccountDeletion(body: unknown): void {
  const value = inputRecord(body, ['confirmation']);
  if (value.confirmation !== 'delete-account')
    throw new ValidationError(
      { confirmation: 'Подтверди удаление аккаунта.' },
      'Нужно подтверждение удаления.',
    );
}
