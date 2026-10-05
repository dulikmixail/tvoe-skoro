import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  ValidationError,
  isHistoryQuestionId,
  validatePersonalHistoryQuery,
} from '../../packages/shared/src/index';

describe('personal history selectors only locate an owned saved question', () => {
  it('accepts saved and retired question ids without using the current registry as an allowlist', () => {
    for (const id of [
      'walk_coffee_stop',
      'retired_question-2',
      'пауза_Ёжика-２',
      'constructor',
      '__proto__',
    ])
      assert.equal(isHistoryQuestionId(id), true);
  });

  it('bounds question ids by UTF-16 length while supporting Unicode letters and numbers', () => {
    assert.equal(isHistoryQuestionId('я'.repeat(128)), true);
    assert.equal(isHistoryQuestionId('я'.repeat(129)), false);
    assert.equal(isHistoryQuestionId('𠮷'.repeat(64)), true);
    assert.equal(isHistoryQuestionId('𠮷'.repeat(65)), false);
  });

  it('rejects structured ids, path syntax, whitespace, punctuation and control characters', () => {
    for (const id of [
      undefined,
      null,
      false,
      1,
      [],
      ['walk_coffee_stop'],
      { id: 'walk_coffee_stop' },
      '',
      ' space',
      'space ',
      'a b',
      '../question',
      'a/b',
      'a\\b',
      'a?b',
      'a#b',
      'a.b',
      '%2F',
      '☕',
      'a\u0000',
    ])
      assert.equal(isHistoryQuestionId(id), false);
  });
});

describe('personal history page boundaries', () => {
  it('starts without a cursor and accepts one exact UUID cursor', () => {
    const before = randomUUID();
    assert.deepEqual(validatePersonalHistoryQuery({}), {});
    assert.deepEqual(validatePersonalHistoryQuery({ before }), { before });
    assert.deepEqual(validatePersonalHistoryQuery({ before: before.toUpperCase() }), {
      before: before.toUpperCase(),
    });
  });

  it('rejects malformed, repeated, structured and non-string cursors', () => {
    const id = randomUUID();
    for (const before of [
      undefined,
      null,
      false,
      0,
      '',
      'not-a-uuid',
      ` ${id}`,
      `${id} `,
      [],
      [id],
      [id, id],
      { id },
    ])
      assert.throws(() => validatePersonalHistoryQuery({ before }), ValidationError);
  });

  it('rejects alternate owners, question signatures, filters and page sizes', () => {
    for (const query of [
      { accountId: randomUUID() },
      { question: { id: 'walk_coffee_stop' } },
      { questionSetVersion: 'walk-ru-v1' },
      { q: 'на минутку' },
      { themeId: 'walk' },
      { limit: '10' },
      { after: randomUUID() },
      JSON.parse('{"__proto__":{"before":"ignored"}}'),
    ])
      assert.throws(() => validatePersonalHistoryQuery(query), ValidationError);
  });

  it('requires an object and never imports inherited query values', () => {
    for (const query of [null, undefined, [], 'before', 42])
      assert.throws(() => validatePersonalHistoryQuery(query), ValidationError);
    assert.deepEqual(validatePersonalHistoryQuery(Object.create({ before: randomUUID() })), {});
  });
});
