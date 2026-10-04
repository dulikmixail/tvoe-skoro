export function safeReturnTo(value: string | null): string {
  return value &&
    /^(?:\/|\/account|\/account\/dictionary|\/(?:s|save)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(
      value,
    )
    ? value
    : '/account';
}
