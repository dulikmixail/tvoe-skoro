import { HttpErrorResponse } from '@angular/common/http';

export function errorCode(error: unknown): string {
  return error instanceof HttpErrorResponse && typeof error.error?.code === 'string'
    ? error.error.code
    : '';
}
export function retryDelay(error: unknown): number | null {
  if (!(error instanceof HttpErrorResponse) || error.status !== 429) return null;
  const value = error.headers.get('Retry-After');
  if (!value) return 30000;
  const seconds = Number(value);
  return Number.isFinite(seconds)
    ? Math.max(1000, seconds * 1000)
    : Math.max(1000, Date.parse(value) - Date.now()) || 30000;
}
export function unavailable(error: unknown): boolean {
  return error instanceof HttpErrorResponse && [401, 404, 410].includes(error.status);
}
export function ambiguousSubmission(error: unknown): boolean {
  return !(error instanceof HttpErrorResponse) || error.status === 0 || error.status >= 500;
}
export function errorMessage(error: unknown): string {
  const code = errorCode(error);
  if (code === 'SESSION_FULL')
    return 'Второе место уже занято. Попросите отправителя создать новое приглашение.';
  if (code === 'ANSWERS_LOCKED')
    return 'Ответы уже отправлены из другой вкладки. Загружаем сохранённую версию.';
  if (code === 'VALIDATION_ERROR')
    return 'Проверьте ответы: нужны все пять диапазонов в пределах шкалы и с указанным шагом.';
  if (code === 'RESULTS_NOT_READY')
    return 'Второй участник ещё не закончил. Сравнение появится автоматически.';
  if (error instanceof HttpErrorResponse && error.status === 429)
    return 'Слишком много запросов. Подождите немного перед повторной попыткой.';
  if (unavailable(error))
    return 'Комната недоступна или срок ссылки истёк. Открой её в исходном браузере либо войди в аккаунт с ранее сохранёнными ответами.';
  if (ambiguousSubmission(error))
    return 'Не удалось связаться с сервером. Проверьте подключение и попробуйте ещё раз.';
  return 'Не удалось выполнить запрос. Попробуйте ещё раз.';
}
