import '@angular/compiler';
import assert from 'node:assert/strict';
import { HttpErrorResponse } from '@angular/common/http';
import { it } from 'node:test';
import { accountError } from '../../apps/web/src/app/core/account/account-errors';

const dictionaryFallback = 'Не удалось загрузить словарик. Проверь подключение и попробуй ещё раз.';

it('uses the account fallback by default', () => {
  assert.equal(
    accountError(new Error('network unavailable')),
    'Не удалось связаться с сервером. Проверь подключение и попробуй ещё раз.',
  );
});

it('uses the requested fallback for unknown and network failures', () => {
  for (const error of [
    new Error('network unavailable'),
    new HttpErrorResponse({ status: 0 }),
    new HttpErrorResponse({ status: 503, error: { code: 'SERVICE_UNAVAILABLE' } }),
  ])
    assert.equal(accountError(error, dictionaryFallback), dictionaryFallback);
});

it('keeps specific account errors when a contextual fallback is provided', () => {
  for (const error of [
    new HttpErrorResponse({ status: 401 }),
    new HttpErrorResponse({ status: 404 }),
    new HttpErrorResponse({ status: 429 }),
    new HttpErrorResponse({ status: 403, error: { code: 'GUEST_PROOF_REQUIRED' } }),
  ]) {
    const message = accountError(error);
    assert.notEqual(message, dictionaryFallback);
    assert.equal(accountError(error, dictionaryFallback), message);
  }
});

it('preserves a validation message even if its text matches the default fallback', () => {
  const message = accountError(new Error('network unavailable'));
  const error = new HttpErrorResponse({
    status: 400,
    error: { code: 'VALIDATION_ERROR', message },
  });
  assert.equal(accountError(error, dictionaryFallback), message);
});
