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

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

export function validatePersonalPageQuery(query: unknown, subject: string): { before?: string } {
  if (!isRecord(query) || Object.keys(query).some((key) => key !== 'before'))
    throw new ValidationError(
      { query: 'Допустим только необязательный параметр before.' },
      `Не удалось открыть ${subject}. Проверь параметры запроса.`,
    );
  if (!Object.hasOwn(query, 'before')) return {};
  if (!isUuid(query.before))
    throw new ValidationError(
      { before: 'Укажи идентификатор сохранённой записи для продолжения.' },
      `Не удалось открыть следующую страницу: ${subject}.`,
    );
  return { before: query.before };
}

export function inputRecord(body: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!isRecord(body) || Object.keys(body).some((key) => !keys.includes(key))) {
    throw new ValidationError({ body: 'Некорректные поля запроса.' }, 'Проверь данные формы.');
  }
  return body;
}
