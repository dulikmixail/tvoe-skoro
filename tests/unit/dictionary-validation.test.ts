import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { ValidationError, validatePersonalDictionaryQuery } from '../../packages/shared/src/index';

describe('personal dictionary page boundaries', () => {
  it('starts at the first page only when the cursor is absent', () => {
    assert.deepEqual(validatePersonalDictionaryQuery({}), {});
    assert.throws(() => validatePersonalDictionaryQuery({ before: undefined }), ValidationError);
    assert.throws(() => validatePersonalDictionaryQuery({ before: '' }), ValidationError);
  });

  it('accepts a UUID cursor without treating it as an account selector', () => {
    const before = randomUUID();
    assert.deepEqual(validatePersonalDictionaryQuery({ before }), { before });
    assert.deepEqual(validatePersonalDictionaryQuery({ before: before.toUpperCase() }), {
      before: before.toUpperCase(),
    });
  });

  it('rejects malformed, repeated and structured cursor values', () => {
    const id = randomUUID();
    for (const before of [
      null,
      true,
      123,
      [],
      [id],
      [id, id],
      { id },
      'not-an-id',
      ` ${id}`,
      `${id} `,
    ])
      assert.throws(() => validatePersonalDictionaryQuery({ before }), ValidationError);
  });

  it('does not accept alternate identity, theme or page-size query fields', () => {
    for (const query of [
      { accountId: randomUUID() },
      { before: randomUUID(), email: 'someone@example.com' },
      { themeId: 'walk' },
      { offset: '0' },
      { limit: '10000' },
      JSON.parse('{"__proto__":{"before":"ignored"}}'),
    ])
      assert.throws(() => validatePersonalDictionaryQuery(query), ValidationError);
  });

  it('requires a query object and never reads an inherited cursor', () => {
    for (const query of [null, undefined, [], 'before', 42])
      assert.throws(() => validatePersonalDictionaryQuery(query), ValidationError);
    assert.deepEqual(validatePersonalDictionaryQuery(Object.create({ before: randomUUID() })), {});
  });
});
