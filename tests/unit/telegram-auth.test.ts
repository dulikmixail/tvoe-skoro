import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { TelegramOidc, verifyMiniAppData } from '../../apps/api/src/features/auth/telegram-auth';
import { signedTelegramInitData } from '../support/telegram-init-data';

describe('Telegram Mini App launch data', () => {
  const token = '100:fixture';
  const now = 1_800_000_000;
  const fields = {
    user: '{"id":4503599627370495,"first_name":"Имя"}',
    auth_date: String(now),
    signature: 'fixture-signature',
    extra: 'first',
    extra2: 'second',
  };
  const signed = signedTelegramInitData(token, fields);

  it('accepts a signed 52-bit Telegram identity and derives a stable replay key', () => {
    const result = verifyMiniAppData(signed, token, now);
    assert.equal(result?.userId, '4503599627370495');
    assert.equal(result.expiresAt.getTime(), (now + 300) * 1000);
    const params = new URLSearchParams(signed);
    params.sort();
    assert.deepEqual(verifyMiniAppData(params.toString(), token, now), result);
  });

  it('rejects altered, ambiguous, expired, future and other-bot data', () => {
    assert.equal(
      verifyMiniAppData(signed.replace('4503599627370495', '4503599627370494'), token, now),
      null,
    );
    assert.equal(verifyMiniAppData(`${signed}&auth_date=${now}`, token, now), null);
    assert.equal(verifyMiniAppData(signed, token, now + 300), null);
    assert.equal(verifyMiniAppData(signed, token, now - 31), null);
    assert.equal(verifyMiniAppData(signed, '101:another-bot', now), null);
    const noUser = signedTelegramInitData(token, { auth_date: String(now) });
    assert.equal(verifyMiniAppData(noUser, token, now), null);
  });
});

describe('Telegram website login', () => {
  const issuer = 'https://oauth.telegram.org';
  const origin = 'https://site.example';
  const browserProof = randomBytes(32).toString('base64url');
  const secret = randomBytes(32).toString('base64url');
  const target = '/account/dictionary';

  it('binds state and the return path to the browser and checks expiry server-side', (context) => {
    context.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const login = new TelegramOidc(origin, '100', 'fixture-secret', secret);
    const { url } = login.start(browserProof, target);
    const request = new URL(url);
    assert.equal(request.origin, issuer);
    assert.equal(request.searchParams.get('redirect_uri'), origin + '/api/auth/telegram/callback');
    assert.equal(request.searchParams.get('code_challenge_method'), 'S256');
    const state = request.searchParams.get('state')!;
    assert.equal(login.returnTo(browserProof, state), target);
    assert.equal(login.returnTo('other-browser-proof', state), null);
    assert.equal(login.returnTo(browserProof, state.replace(/\.([^.]*)\./, '.other.')), null);
    context.mock.timers.tick(600_000);
    assert.equal(login.returnTo(browserProof, state), null);
  });

  it('sends the matching PKCE verifier and checks the signed Telegram id, issuer, audience and expiry', async (context) => {
    const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
    const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] });
    const login = new TelegramOidc(origin, '100', 'fixture-secret', secret, keys);
    const authorization = new URL(login.start(browserProof, target).url);
    const issued = Math.floor(Date.now() / 1000);
    const issue = (claims: Record<string, unknown> = {}) =>
      new SignJWT({
        iss: issuer,
        aud: '100',
        sub: 'oidc-subject-distinct-from-telegram-id',
        iat: issued,
        exp: issued + 300,
        id: 100123,
        ...claims,
      })
        .setProtectedHeader({ alg: 'RS256' })
        .sign(privateKey);
    let token = await issue();
    context.mock.method(globalThis, 'fetch', (input: URL, init: RequestInit) => {
      assert.equal(input.href, issuer + '/token');
      assert.equal(init.redirect, 'error');
      assert.equal(
        new Headers(init.headers).get('authorization'),
        'Basic MTAwOmZpeHR1cmUtc2VjcmV0',
      );
      const body = init.body as URLSearchParams;
      assert.equal(body.get('code'), 'one-time-code');
      const verifier = body.get('code_verifier')!;
      assert.equal(
        createHash('sha256').update(verifier).digest('base64url'),
        authorization.searchParams.get('code_challenge'),
      );
      return Promise.resolve(Response.json({ id_token: token }));
    });
    assert.equal(await login.exchange('one-time-code', browserProof), '100123');
    token = await issue({ id: undefined });
    await assert.rejects(login.exchange('one-time-code', browserProof));
    token = await issue({ aud: '101' });
    await assert.rejects(login.exchange('one-time-code', browserProof));
    token = await issue({ exp: issued - 60 });
    await assert.rejects(login.exchange('one-time-code', browserProof));
    token = await issue({ iss: 'https://different-issuer.example' });
    await assert.rejects(login.exchange('one-time-code', browserProof));
  });
});
