import { isUuid } from '@soon/shared';

export function isPersonalEntryId(value: string): boolean {
  return isUuid(value);
}

export function historyPath(entryId: string, questionId: string): string {
  return `/account/dictionary/history/${encodeURIComponent(entryId)}/${encodeURIComponent(questionId)}`;
}
