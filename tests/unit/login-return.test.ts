import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { safeReturnTo } from '../../apps/web/src/app/core/account/safe-return-to';

describe('login return destinations', () => {
  it('returns to the dictionary after entering from its signed-out page', () => {
    assert.equal(safeReturnTo('/account/dictionary'), '/account/dictionary');
  });

  it('preserves the original home, account, room and consent destinations', () => {
    for (const destination of ['/', '/account', `/s/${randomUUID()}`, `/save/${randomUUID()}`])
      assert.equal(safeReturnTo(destination), destination);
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
    ])
      assert.equal(safeReturnTo(destination), '/account');
  });
});
