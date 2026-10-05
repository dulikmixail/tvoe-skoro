import { isHistoryQuestionId } from '@soon/shared';

export function isPersonalEntryId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function historyPath(entryId: string, questionId: string): string {
  return `/account/dictionary/history/${encodeURIComponent(entryId)}/${encodeURIComponent(questionId)}`;
}

export function isCanonicalHistoryPath(value: string): boolean {
  const match = /^\/account\/dictionary\/history\/([^/]+)\/([^/]+)$/u.exec(value);
  if (!match || !isPersonalEntryId(match[1])) return false;
  try {
    const questionId = decodeURIComponent(match[2]);
    return isHistoryQuestionId(questionId) && encodeURIComponent(questionId) === match[2];
  } catch {
    return false;
  }
}
