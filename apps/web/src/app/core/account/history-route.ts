import { isHistoryQuestionId, isUuid } from '@soon/shared';

export function isPersonalEntryId(value: string): boolean {
  return isUuid(value);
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
