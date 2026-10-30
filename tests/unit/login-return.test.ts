import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { safeReturnTo } from '../../apps/web/src/app/core/account/safe-return-to';

describe('login return destinations', () => {
  it('returns to the dictionary after entering from its signed-out page', () => {
    assert.equal(safeReturnTo('/account/dictionary'), '/account/dictionary');
  });

  it('preserves the original home, account, room and consent destinations', () => {
    for (const destination of [
      '/',
      '/account',
      `/s/${randomUUID()}`,
      `/save/${randomUUID()}`,
      `/account/answers/${randomUUID()}`,
      `/SAVE/${randomUUID().toUpperCase()}`,
    ])
      assert.equal(safeReturnTo(destination), destination);
  });

  it('returns to one canonical history route for a saved Unicode question', () => {
    const id = randomUUID();
    for (const questionId of ['walk_coffee_stop', 'retired_question-2', 'пауза_Ёжика-２']) {
      const destination = `/account/dictionary/history/${id}/${encodeURIComponent(questionId)}`;
      assert.equal(safeReturnTo(destination), destination);
    }
  });

  it('does not broaden history return paths into arbitrary account destinations', () => {
    const id = randomUUID();
    for (const destination of [
      `/account/dictionary/history/not-a-uuid/walk_coffee_stop`,
      `/account/dictionary/history/${id}/`,
      `/account/dictionary/history/${id}/a%2Fb`,
      `/account/dictionary/history/${id}/../account`,
      `/account/dictionary/history/${id}/walk_coffee_stop/other`,
      `/account/dictionary/history/${id}/walk_coffee_stop?before=${id}`,
      `/account/dictionary/history/${id}/walk_coffee_stop#answer`,
      `/account/dictionary/history/${id}/${'a'.repeat(129)}`,
      `/account/dictionary/history/${id}/%ZZ`,
    ])
      assert.equal(safeReturnTo(destination), '/account');
  });

  it('does not turn the dictionary destination into an open redirect or a broad account prefix', () => {
    for (const destination of [
      null,
      '',
      'https://outside.example/account/dictionary',
      '//outside.example/account/dictionary',
      '/account/dictionary?returnTo=https://outside.example',
      '/account/dictionary#private',
      '/account/dictionary/other',
      '/account/anything',
      '/account/dictionary/../other',
      '/save/not-a-uuid',
      `/save/${randomUUID()}?before=other`,
      `/s/${randomUUID()}#answer`,
      `/account/answers/${randomUUID()}/other`,
      `/save/${randomUUID()}\n`,
    ])
      assert.equal(safeReturnTo(destination), '/account');
  });
});
