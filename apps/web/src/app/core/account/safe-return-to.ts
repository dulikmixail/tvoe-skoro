import { isCanonicalHistoryPath } from './history-route';

export function safeReturnTo(value: string | null): string {
  return value &&
    (/^(?:\/|\/account|\/account\/dictionary|\/(?:s|save|account\/answers)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(
      value,
    ) ||
      isCanonicalHistoryPath(value))
    ? value
    : '/account';
}
