import type { PersonalAnswers } from './personal-answers';
import type { Question } from './questions';
import type { RoomThemeId } from './themes';
import { ROOM_THEMES } from './themes';
import { isRecord, ValidationError } from './validation';

export interface PersonalDictionaryPage {
  entries: PersonalAnswers[];
  nextCursor: string | null;
}

export interface PersonalDictionaryQuery {
  before?: string;
  q?: string;
  themeId?: RoomThemeId;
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
