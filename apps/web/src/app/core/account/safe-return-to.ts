import { isUuid } from '@soon/shared';
import { isCanonicalHistoryPath } from './history-route';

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
