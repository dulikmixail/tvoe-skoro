import { isHistoryQuestionId } from './history';
import { isUuid } from './validation';

export function isCanonicalHistoryPath(value: string): boolean {
  const match = /^\/account\/dictionary\/history\/([^/]+)\/([^/]+)$/u.exec(value);
  if (!match || !isUuid(match[1])) return false;
  try {
    const questionId = decodeURIComponent(match[2]);
    return isHistoryQuestionId(questionId) && encodeURIComponent(questionId) === match[2];
  } catch {
    return false;
  }
}

export function safeReturnTo(value: string | null): string {
  if (!value) return '/account';
  if (
    ['/', '/account', '/account/dictionary'].includes(value.toLowerCase()) ||
    isCanonicalHistoryPath(value)
  )
    return value;
  const entryRoute = /^\/(?:s|save|account\/answers)\/([^/]+)$/i.exec(value);
  return entryRoute && isUuid(entryRoute[1]) ? value : '/account';
}
