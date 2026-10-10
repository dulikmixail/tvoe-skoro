import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  ValidationError,
  validateAccountDeletion,
  validateCodeRequest,
  validateEmailRequest,
  validateSaveConsent,
  validatePersonalAnswersQuery,
} from '../../packages/shared/src/index';

describe('account input boundaries', () => {
  it('accepts one archive UUID cursor and rejects filters, repeated values and owner selectors', () => {
    const before = randomUUID();
    assert.deepEqual(validatePersonalAnswersQuery({}), {});
    assert.deepEqual(validatePersonalAnswersQuery({ before }), { before });
    for (const query of [
      { before: '' },
      { before: 'bad' },
      { before: [before] },
      { before: null },
      { before: undefined },
      { before: { id: before } },
      { accountId: before },
      { limit: '1000' },
      { q: 'soon' },
      undefined,
      null,
      [],
    ])
      assert.throws(() => validatePersonalAnswersQuery(query), ValidationError);
    assert.deepEqual(validatePersonalAnswersQuery(Object.create({ before })), {});
  });
  it('normalizes a single email without dropping plus addressing', () => {
    assert.deepEqual(validateEmailRequest({ email: '  Test.User+soon@Example.COM  ' }), {
      email: 'test.user+soon@example.com',
    });
  });

  it('rejects invalid recipients, header injection and oversized addresses', () => {
    for (const email of [
      '',
      'a',
      'a@localhost',
      'a@@example.com',
      '.a@example.com',
      'a.@example.com',
      'a..b@example.com',
      'a@example..com',
      'a@-example.com',
      'a@example-.com',
      'a@example.com,other@example.com',
      'a@example.com\r\nBcc: other@example.com',
      'a'.repeat(65) + '@example.com',
      'я@example.com',
      'a@' + 'b'.repeat(250) + '.com',
      'a@' + 'b'.repeat(64) + '.com',
    ]) {
      assert.throws(() => validateEmailRequest({ email }), ValidationError);
    }
  });

  it('requires exactly six code digits and an opaque challenge id', () => {
    const challengeId = randomUUID();
    assert.deepEqual(validateCodeRequest({ challengeId, code: '000123' }), {
      challengeId,
      code: '000123',
    });
    for (const code of [
      '12345',
      '1234567',
      '123 456',
      ' 123456',
      '123456 ',
      'abcdef',
      123456,
      null,
    ]) {
      assert.throws(() => validateCodeRequest({ challengeId, code }), ValidationError);
    }
    for (const invalidId of ['', 'known@example.com', 'not-an-id', 42, null]) {
      assert.throws(
        () => validateCodeRequest({ challengeId: invalidId, code: '123456' }),
        ValidationError,
      );
    }
  });

  it('requires explicit boolean consent and exact deletion confirmation', () => {
    assert.doesNotThrow(() => validateSaveConsent({ consent: true }));
    assert.doesNotThrow(() => validateAccountDeletion({ confirmation: 'delete-account' }));
    for (const consent of [undefined, null, false, 'true', 1]) {
      assert.throws(() => validateSaveConsent({ consent }), ValidationError);
    }
    for (const confirmation of [undefined, null, true, 'delete', 'DELETE-ACCOUNT']) {
      assert.throws(() => validateAccountDeletion({ confirmation }), ValidationError);
    }
  });

  it('rejects additional fields and non-object bodies on every account mutation', () => {
    const examples = [
      { validate: validateEmailRequest, valid: { email: 'a@example.com' } },
      { validate: validateCodeRequest, valid: { challengeId: randomUUID(), code: '123456' } },
      { validate: validateSaveConsent, valid: { consent: true } },
      { validate: validateAccountDeletion, valid: { confirmation: 'delete-account' } },
    ];
    for (const { validate, valid } of examples) {
      assert.throws(() => validate({ ...valid, accountId: randomUUID() }), ValidationError);
      for (const body of [null, [], 'text', 3, undefined])
        assert.throws(() => validate(body), ValidationError);
    }
  });
});
