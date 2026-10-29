import { inputRecord, ValidationError } from './validation';

export interface Account {
  id: string;
  email: string;
}

export interface AccountState {
  account: Account | null;
}

export interface EmailChallenge {
  challengeId: string;
  expiresAt: string;
  resendAt: string;
}

export function validateEmailRequest(body: unknown): { email: string } {
  const value = inputRecord(body, ['email']);
  const email = typeof value.email === 'string' ? value.email.trim().toLowerCase() : '';
  // The email address is also used as a single SMTP recipient, never as a header.
  const parts = email.split('@');
  if (
    email.length > 254 ||
    parts.length !== 2 ||
    parts[0].length > 64 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(
      email,
    ) ||
    parts[0].startsWith('.') ||
    parts[0].endsWith('.') ||
    parts[0].includes('..') ||
    parts[1].split('.').some((label) => label.length > 63)
  ) {
    throw new ValidationError(
      { email: 'Введи адрес почты, например name@example.com.' },
      'Проверь адрес почты.',
    );
  }
  return { email };
}

export function validateCodeRequest(body: unknown): { challengeId: string; code: string } {
  const value = inputRecord(body, ['challengeId', 'code']);
  if (
    typeof value.challengeId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.challengeId) ||
    typeof value.code !== 'string' ||
    !/^\d{6}$/.test(value.code)
  ) {
    throw new ValidationError(
      { code: 'Введи все шесть цифр из письма.' },
      'Проверь код из письма.',
    );
  }
  return { challengeId: value.challengeId, code: value.code };
}

export function validateAccountDeletion(body: unknown): void {
  const value = inputRecord(body, ['confirmation']);
  if (value.confirmation !== 'delete-account')
    throw new ValidationError(
      { confirmation: 'Подтверди удаление аккаунта.' },
      'Нужно подтверждение удаления.',
    );
}
