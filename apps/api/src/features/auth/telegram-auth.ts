import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

const issuer = 'https://oauth.telegram.org';
const telegramKeys = createRemoteJWKSet(new URL('/.well-known/jwks.json', issuer));
const miniAppLifetimeSeconds = 300;
const webLoginLifetimeSeconds = 600;

export function telegramFlowCookieName(development: boolean): string {
  return development ? 'soon_telegram_flow_dev' : '__Host-soon_telegram_flow';
}

function telegramUserId(value: unknown): string | null {
  const id = typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value) ? Number(value) : value;
  return typeof id === 'number' && Number.isInteger(id) && id > 0 && id < 2 ** 52
    ? String(id)
    : null;
}

export function verifyMiniAppData(
  initData: unknown,
  botToken: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): { userId: string; proofHash: string; expiresAt: Date } | null {
  if (typeof initData !== 'string' || initData.length > 12_000) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return null;
  params.sort();
  const keys = new Set<string>();
  const data: string[] = [];
  for (const [key, value] of params) {
    if (keys.has(key) || !/^[a-zA-Z0-9_]+$/.test(key) || /[\r\n]/.test(value)) return null;
    keys.add(key);
    if (key !== 'hash') data.push(`${key}=${value}`);
  }
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(data.join('\n')).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;
  const authDate = params.get('auth_date');
  if (!authDate || !/^\d{1,12}$/.test(authDate)) return null;
  const issuedAt = Number(authDate);
  const expiresAt = issuedAt + miniAppLifetimeSeconds;
  if (issuedAt > nowSeconds + 30 || expiresAt <= nowSeconds) return null;
  try {
    const user = JSON.parse(params.get('user') ?? 'null') as { id?: unknown } | null;
    const userId = telegramUserId(user?.id);
    return userId
      ? {
          userId,
          proofHash: createHash('sha256').update(hash).digest('hex'),
          expiresAt: new Date(expiresAt * 1000),
        }
      : null;
  } catch {
    return null;
  }
}

export class TelegramOidc {
  readonly redirectUri: string;

  constructor(
    appOrigin: string,
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly stateSecret: string,
    private readonly keys: JWTVerifyGetKey = telegramKeys,
  ) {
    this.redirectUri = new URL('/api/auth/telegram/callback', appOrigin).href;
  }

  private signed(domain: string, browserProof: string, payload: string): string {
    return createHmac('sha256', this.stateSecret)
      .update([domain, browserProof, payload].join('\0'))
      .digest('base64url');
  }

  private verifier(browserProof: string): string {
    return this.signed('telegram-pkce', browserProof, '');
  }

  start(browserProof: string, returnTo: string): { url: string; expiresAt: Date } {
    const deadline = Math.floor(Date.now() / 1000) + webLoginLifetimeSeconds;
    const payload = `${deadline}.${Buffer.from(returnTo).toString('base64url')}`;
    const url = new URL('/auth', issuer);
    url.search = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'openid profile',
      state: `${payload}.${this.signed('telegram-state', browserProof, payload)}`,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(this.verifier(browserProof)).digest('base64url'),
    }).toString();
    return { url: url.href, expiresAt: new Date(deadline * 1000) };
  }

  returnTo(browserProof: string, state: unknown): string | null {
    if (typeof state !== 'string' || state.length > 2200) return null;
    const match = /^(\d{1,12})\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(state);
    if (!match || Number(match[1]) <= Math.floor(Date.now() / 1000)) return null;
    const [, expires, target, signature] = match;
    const expected = this.signed('telegram-state', browserProof, `${expires}.${target}`);
    return timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
      ? Buffer.from(target, 'base64url').toString('utf8')
      : null;
  }

  async exchange(code: string, browserProof: string): Promise<string | null> {
    const response = await fetch(new URL('/token', issuer), {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.redirectUri,
        client_id: this.clientId,
        code_verifier: this.verifier(browserProof),
      }),
    });
    if (!response.ok) return null;
    const tokens = (await response.json()) as { id_token?: unknown };
    if (typeof tokens.id_token !== 'string') return null;
    const { payload } = await jwtVerify(tokens.id_token, this.keys, {
      issuer,
      audience: this.clientId,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'iat', 'exp', 'id'],
      maxTokenAge: webLoginLifetimeSeconds,
      clockTolerance: 30,
    });
    if (Array.isArray(payload.aud) && payload.aud.length !== 1) return null;
    return telegramUserId(payload.id);
  }
}
