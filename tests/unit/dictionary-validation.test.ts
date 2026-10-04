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

  it('does not accept alternate identity or page-size query fields', () => {
    for (const query of [
      { accountId: randomUUID() },
      { before: randomUUID(), email: 'someone@example.com' },
      { offset: '0' },
      { limit: '10000' },
      JSON.parse('{"__proto__":{"before":"ignored"}}'),
    ])
      assert.throws(() => validatePersonalDictionaryQuery(query), ValidationError);
  });

  it('normalizes phrase search and combines it with a registered theme and cursor', () => {
    const before = randomUUID();
    assert.deepEqual(
      validatePersonalDictionaryQuery({ before, q: ' «СКОРО  ВЕРНЁМСЯ» ', themeId: 'walk' }),
      {
        before,
        q: 'скоро вернемся',
        themeId: 'walk',
      },
    );
    assert.deepEqual(validatePersonalDictionaryQuery({ themeId: 'everyday' }), {
      themeId: 'everyday',
    });
  });

  it('omits empty, whitespace-only and quotes-only phrase searches without losing the theme', () => {
    for (const q of ['', ' \t\r\n ', ' «"» " ']) {
      assert.deepEqual(validatePersonalDictionaryQuery({ q }), {});
      assert.deepEqual(validatePersonalDictionaryQuery({ q, themeId: 'walk' }), {
        themeId: 'walk',
      });
    }
  });

  it('enforces the raw search limit before trimming or omitting the search', () => {
    assert.deepEqual(validatePersonalDictionaryQuery({ q: 'Я'.repeat(80) }), { q: 'я'.repeat(80) });
    for (const q of ['я'.repeat(81), ' '.repeat(81), `"${'я'.repeat(79)}"`])
      assert.throws(() => validatePersonalDictionaryQuery({ q }), ValidationError);
  });

  it('rejects repeated, structured and non-string phrase searches', () => {
    for (const q of [
      undefined,
      null,
      false,
      0,
      [],
      ['скоро'],
      ['скоро', 'потом'],
      { phrase: 'скоро' },
      '\u0000',
    ])
      assert.throws(() => validatePersonalDictionaryQuery({ q }), ValidationError);
  });

  it('only accepts one exact registered theme identifier', () => {
    for (const themeId of [
      undefined,
      null,
      false,
      1,
      '',
      'all',
      'unknown',
      'WALK',
      ' walk ',
      '__proto__',
      'constructor',
      'toString',
      [],
      ['walk'],
      ['walk', 'everyday'],
      { id: 'walk' },
    ])
      assert.throws(() => validatePersonalDictionaryQuery({ themeId }), ValidationError);
  });

  it('requires a query object and never reads an inherited cursor', () => {
    for (const query of [null, undefined, [], 'before', 42])
      assert.throws(() => validatePersonalDictionaryQuery(query), ValidationError);
    assert.deepEqual(
      validatePersonalDictionaryQuery(
        Object.create({ before: randomUUID(), q: 'ignored', themeId: 'walk' }),
      ),
      {},
    );
  });
});
