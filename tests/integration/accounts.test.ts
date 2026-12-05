import 'dotenv/config';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { integrationDatabaseUrl } from '../../scripts/lib/test-environment.mjs';
import {
  QUESTIONS,
  QUESTION_SET_VERSION,
  WALK_THEME,
  type Answer,
  type RoomThemeId,
  type SessionState,
  type PersonalAnswersState,
  type AccountState,
  type Question,
} from '../../packages/shared/src';
import { CleanupService } from '../../apps/api/src/infrastructure/database/cleanup.service';
import { loadConfig } from '../../apps/api/src/infrastructure/config/config';
import { Database } from '../../apps/api/src/infrastructure/database/database';
import { TestApiProcess } from '../support/api-process';
import { SmtpCapture } from '../support/smtp-capture';
import { signedTelegramInitData } from '../support/telegram-init-data';
import { accountBody, objectBody } from '../support/http-reply';
import type { EndpointBody, Reply } from '../support/http-reply';

const apiUrl = process.env.TEST_API_URL!;
const origin = process.env.TEST_ORIGIN ?? 'http://localhost:4200';
const databaseUrl = integrationDatabaseUrl().href;
const pool = new pg.Pool({ connectionString: databaseUrl, max: 5 });
const api = new TestApiProcess();
const smtp = new SmtpCapture();
const createdRooms: string[] = [];
const guestHashes = new Set<string>();
const accountIds = new Set<string>();
const emails = new Set<string>();
const telegramBotToken = '100:isolated-integration-fixture';

const ownerAnswers: Answer[] = [
  { questionId: 'call_soon', minMinutes: 10, maxMinutes: 20 },
  { questionId: 'late_a_little', minMinutes: 5, maxMinutes: 10 },
  { questionId: 'short_visit', minMinutes: 30, maxMinutes: 60 },
  { questionId: 'get_ready_quickly', minMinutes: 5, maxMinutes: 15 },
  { questionId: 'free_in_a_bit', minMinutes: 3, maxMinutes: 10 },
];
const partnerAnswers: Answer[] = ownerAnswers.map((answer) => ({
  ...answer,
  minMinutes: answer.minMinutes + 10,
  maxMinutes: answer.maxMinutes + 10,
}));
const walkOwnerAnswers: Answer[] = [
  { questionId: 'walk_leave_home', minMinutes: 0, maxMinutes: 0 },
  { questionId: 'walk_arrive_at_park', minMinutes: 2, maxMinutes: 7 },
  { questionId: 'walk_duration', minMinutes: 30, maxMinutes: 60 },
  { questionId: 'walk_coffee_stop', minMinutes: 1, maxMinutes: 1 },
  { questionId: 'walk_return_home', minMinutes: 179, maxMinutes: 180 },
];
const walkPartnerAnswers: Answer[] = [
  { questionId: 'walk_leave_home', minMinutes: 10, maxMinutes: 15 },
  { questionId: 'walk_arrive_at_park', minMinutes: 8, maxMinutes: 10 },
  { questionId: 'walk_duration', minMinutes: 90, maxMinutes: 120 },
  { questionId: 'walk_coffee_stop', minMinutes: 5, maxMinutes: 10 },
  { questionId: 'walk_return_home', minMinutes: 20, maxMinutes: 30 },
];
type Login = {
  client: BrowserClient;
  email: string;
  accountId: string;
  challengeId: string;
  code: string;
};

class BrowserClient {
  readonly cookies = new Map<string, string>();
  lastSetCookies: string[] = [];

  async request<Path extends string>(
    method: string,
    path: Path,
    body?: unknown,
    requestOrigin: string | null = origin,
  ): Promise<Reply<EndpointBody<Path>>> {
    const headers: Record<string, string> = {};
    if (this.cookies.size)
      headers.Cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    if (method !== 'GET' && requestOrigin !== null) headers.Origin = requestOrigin;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(new URL(path, apiUrl), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    this.lastSetCookies = response.headers.getSetCookie();
    for (const cookie of this.lastSetCookies) {
      const pair = cookie.split(';')[0];
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (!value || /(?:^|;)\s*Max-Age=0(?:;|$)/i.test(cookie)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const guestToken = this.cookies.get('soon_guest_dev');
    if (guestToken) guestHashes.add(hash(guestToken));
    const raw = await response.text();
    let parsed: unknown = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        assert.fail(`The isolated API returned non-JSON, HTTP ${response.status}.`);
      }
    }
    return {
      status: response.status,
      body: parsed as EndpointBody<Path>,
      headers: response.headers,
      raw,
    };
  }

  clone(): BrowserClient {
    const clone = new BrowserClient();
    for (const [name, value] of this.cookies) clone.cookies.set(name, value);
    return clone;
  }
  submit(
    sessionId: string,
    answers: Answer[] = ownerAnswers,
    questionSetVersion = QUESTION_SET_VERSION,
  ): Promise<Reply<SessionState>> {
    return this.request('POST', `/api/sessions/${sessionId}/submit`, {
      questionSetVersion,
      answers,
    });
  }
  save(sessionId: string, body: unknown = { consent: true }): Promise<Reply<PersonalAnswersState>> {
    return this.request('POST', `/api/sessions/${sessionId}/personal-answers`, body);
  }
}

function hash(token: string): string {
  return createHash('sha256').update(decodeURIComponent(token)).digest('hex');
}
function freshEmail(): string {
  const email = `auth-${randomUUID()}@integration.invalid`;
  emails.add(email);
  return email;
}
function errorIs(reply: Reply, status: number, code: string): void {
  assert.equal(reply.status, status, reply.raw);
  const body = objectBody(reply);
  assert.equal(body.code, code);
  assert.equal(typeof body.message, 'string');
}

async function guest(client = new BrowserClient()): Promise<BrowserClient> {
  assert.equal((await client.request('POST', '/api/guest')).status, 204);
  return client;
}
async function room(
  owner = new BrowserClient(),
  themeId?: RoomThemeId,
): Promise<{ owner: BrowserClient; sessionId: string; token: string }> {
  await guest(owner);
  const reply = await owner.request('POST', '/api/sessions', themeId ? { themeId } : undefined);
  assert.equal(reply.status, 201, reply.raw);
  const sessionId = reply.body.sessionId as string;
  createdRooms.push(sessionId);
  const token = new URL(reply.body.inviteUrl).pathname.split('/').pop()!;
  return { owner, sessionId, token };
}
async function completeRoom(
  owner = new BrowserClient(),
  partner = new BrowserClient(),
  themeId?: RoomThemeId,
) {
  const created = await room(owner, themeId);
  await guest(partner);
  assert.equal(
    (await partner.request('POST', `/api/invitations/${created.token}/join`)).status,
    200,
  );
  const version = themeId === 'walk' ? WALK_THEME.questionSetVersion : QUESTION_SET_VERSION;
  const own = themeId === 'walk' ? walkOwnerAnswers : ownerAnswers;
  const other = themeId === 'walk' ? walkPartnerAnswers : partnerAnswers;
  assert.equal((await owner.submit(created.sessionId, own, version)).status, 200);
  assert.equal((await partner.submit(created.sessionId, other, version)).status, 200);
  return { ...created, partner };
}
async function requestCode(client: BrowserClient, email = freshEmail()) {
  emails.add(email.toLowerCase().trim());
  const expectedCount = smtp.count(email) + 1;
  const reply = await client.request('POST', '/api/auth/request-code', { email });
  assert.equal(reply.status, 200, reply.raw);
  assert.deepEqual(Object.keys(reply.body).sort(), ['challengeId', 'expiresAt', 'resendAt']);
  const code = await smtp.code(email, expectedCount);
  assert.ok(!reply.raw.includes(code), 'HTTP responses must not expose email codes.');
  return { challengeId: reply.body.challengeId as string, code, reply };
}
async function login(client = new BrowserClient(), email = freshEmail()): Promise<Login> {
  const challenge = await requestCode(client, email);
  const reply = await client.request('POST', '/api/auth/verify-code', {
    challengeId: challenge.challengeId,
    code: challenge.code,
  });
  assert.equal(reply.status, 200, reply.raw);
  const accountId = accountBody(reply).id as string;
  accountIds.add(accountId);
  assert.deepEqual(Object.keys(reply.body), ['account']);
  assert.deepEqual(Object.keys(accountBody(reply)).sort(), ['email', 'id']);
  assert.equal(accountBody(reply).email, email.trim().toLowerCase());
  return {
    client,
    email: email.trim().toLowerCase(),
    accountId,
    challengeId: challenge.challengeId,
    code: challenge.code,
  };
}
async function allowResend(email: string): Promise<void> {
  // Advance only this test's email clock, without waiting a minute or weakening API limits.
  await pool.query(
    "UPDATE email_challenges SET created_at = now() - interval '61 seconds' WHERE email = $1",
    [email],
  );
}

async function historySnapshot(
  accountId: string,
  question: Question,
  options: {
    id?: string;
    version?: string;
    completedAt: string;
    savedAt?: string;
    answers?: unknown[];
    deleted?: boolean;
  },
): Promise<string> {
  const id = options.id ?? randomUUID();
  const unrelated: Question[] = Array.from({ length: 4 }, (_, index) => ({
    id: `unrelated_private_question_${index}`,
    context: 'PRIVATE_OTHER_CONTEXT',
    text: 'PRIVATE_OTHER_QUESTION',
    minMinutes: 0,
    maxMinutes: 180,
    step: 1,
  }));
  const otherAnswers = unrelated.map((value) => ({
    questionId: value.id,
    minMinutes: 137,
    maxMinutes: 179,
  }));
  await pool.query(
    "INSERT INTO personal_answers (id, account_id, source_session_id, source_participant_id, question_set_version, questions, answers, saved_at, completed_at, room_expires_at, deleted_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::timestamptz, $9::timestamptz, now() - interval '1 day', CASE WHEN $10 THEN now() ELSE NULL END)",
    [
      id,
      accountId,
      randomUUID(),
      randomUUID(),
      options.version ?? 'archived-ru-v9',
      options.deleted ? null : JSON.stringify([question, ...unrelated]),
      options.deleted
        ? null
        : JSON.stringify([
            ...(options.answers ?? [{ questionId: question.id, minMinutes: 0, maxMinutes: 0 }]),
            ...otherAnswers,
            ...(options.answers?.length === 0
              ? [{ questionId: 'missing_selected_answer', minMinutes: 137, maxMinutes: 179 }]
              : []),
          ]),
      options.savedAt ?? '2026-10-05T12:00:00Z',
      options.completedAt,
      options.deleted ?? false,
    ],
  );
  return id;
}

before(async () => {
  await smtp.start();
  Object.assign(process.env, {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtp.port),
    SMTP_SECURE: 'false',
    SMTP_REQUIRE_TLS: 'false',
    SMTP_USER: '',
    SMTP_PASS: '',
    SMTP_FROM: 'Клуб скоро <test@integration.invalid>',
    AUTH_CODE_SECRET: 'isolated-integration-test-secret-with-at-least-32-characters',
    RATE_AUTH_REQUEST_IP_HOUR: '10000',
    RATE_AUTH_VERIFY_IP_MINUTE: '10000',
    TELEGRAM_BOT_TOKEN: telegramBotToken,
  });
  await api.start();
});

after(async () => {
  try {
    await api.stop();
    if (createdRooms.length)
      await pool.query('DELETE FROM sessions WHERE id = ANY($1::uuid[])', [createdRooms]);
    if (accountIds.size)
      await pool.query('DELETE FROM accounts WHERE id = ANY($1::uuid[])', [[...accountIds]]);
    if (emails.size) {
      await pool.query('DELETE FROM email_challenges WHERE email = ANY($1::text[])', [[...emails]]);
      await pool.query('DELETE FROM accounts WHERE email = ANY($1::text[])', [[...emails]]);
    }
    if (guestHashes.size)
      await pool.query('DELETE FROM guests WHERE token_hash = ANY($1::text[])', [[...guestHashes]]);
  } finally {
    await pool.end();
    await smtp.stop();
  }
});

describe('Telegram authentication against isolated PostgreSQL', () => {
  it('creates one session per signed launch and shares the account across browsers', async () => {
    const id = randomInt(2 ** 46, 2 ** 47);
    const issue = () =>
      signedTelegramInitData(telegramBotToken, {
        auth_date: String(Math.floor(Date.now() / 1000)),
        query_id: randomUUID(),
        user: JSON.stringify({ id, first_name: 'Тест' }),
      });
    const firstLaunch = issue();
    const secondLaunch = issue();
    const first = await guest();
    const second = new BrowserClient();
    const endpoint = '/api/auth/telegram/mini-app';
    const guestCookie = first.cookies.get('soon_guest_dev');
    try {
      errorIs(
        await first.request('POST', endpoint, { initData: firstLaunch }, 'https://other.example'),
        403,
        'ORIGIN_NOT_ALLOWED',
      );
      const signedIn = await first.request('POST', endpoint, { initData: firstLaunch });
      assert.equal(signedIn.status, 200);
      const account = accountBody(signedIn);
      accountIds.add(account.id);
      assert.equal(account.email, null);
      assert.equal(first.cookies.get('soon_guest_dev'), guestCookie);
      const cookie = first.lastSetCookies.find((value) => value.startsWith('soon_account_dev='));
      assert.match(cookie ?? '', /HttpOnly/i);
      assert.deepEqual(accountBody(await first.request('GET', '/api/account')), account);
      assert.deepEqual(
        accountBody(await first.request('POST', endpoint, { initData: firstLaunch })),
        account,
      );
      errorIs(
        await second.request('POST', endpoint, { initData: firstLaunch }),
        401,
        'TELEGRAM_INVALID',
      );
      assert.deepEqual(
        accountBody(await second.request('POST', endpoint, { initData: secondLaunch })),
        account,
      );
      assert.equal((await first.request('POST', '/api/auth/logout', {})).status, 204);
      errorIs(
        await first.request('POST', endpoint, { initData: firstLaunch }),
        401,
        'TELEGRAM_INVALID',
      );
      assert.equal(
        (await second.request('DELETE', '/api/account', { confirmation: 'delete-account' })).status,
        204,
      );
      assert.equal((await second.request('GET', '/api/account')).body.account, null);
    } finally {
      await pool.query('DELETE FROM telegram_login_proofs WHERE proof_hash = ANY($1::text[])', [
        [firstLaunch, secondLaunch].map((data) => hash(new URLSearchParams(data).get('hash')!)),
      ]);
    }
  });
});

describe(
  'email authentication against isolated SMTP and PostgreSQL',
  { concurrency: false, timeout: 120_000 },
  () => {
    it('delivers a real code, creates an HttpOnly account session and stores only hashes', async () => {
      const client = await guest();
      const guestCookie = client.cookies.get('soon_guest_dev');
      const email = freshEmail();
      const challenge = await requestCode(client, `  ${email.toUpperCase()}  `);
      const authCookie = client.lastSetCookies.find((cookie) =>
        cookie.startsWith('soon_auth_dev='),
      );
      assert.ok(authCookie);
      assert.match(authCookie, /HttpOnly/i);
      assert.match(authCookie, /SameSite=Lax/i);
      assert.match(authCookie, /Path=\//i);
      assert.ok(Date.parse(challenge.reply.body.expiresAt) - Date.now() > 590_000);
      assert.ok(Date.parse(challenge.reply.body.expiresAt) - Date.now() <= 600_000);
      assert.ok(Date.parse(challenge.reply.body.resendAt) - Date.now() > 50_000);
      const stored = await pool.query('SELECT * FROM email_challenges WHERE id = $1', [
        challenge.challengeId,
      ]);
      assert.equal(stored.rowCount, 1);
      assert.equal(stored.rows[0].email, email);
      assert.equal(stored.rows[0].code_hash.length, 64);
      assert.ok(
        !Object.values(stored.rows[0]).includes(challenge.code),
        'A database row must not contain the plaintext code.',
      );
      const verified = await client.request('POST', '/api/auth/verify-code', {
        challengeId: challenge.challengeId,
        code: challenge.code,
      });
      assert.equal(verified.status, 200, verified.raw);
      accountIds.add(accountBody(verified).id);
      assert.equal(
        client.cookies.get('soon_guest_dev'),
        guestCookie,
        'Login must preserve the separate guest proof.',
      );
      const accountCookie = client.lastSetCookies.find((cookie) =>
        cookie.startsWith('soon_account_dev='),
      );
      assert.ok(accountCookie);
      assert.match(accountCookie, /HttpOnly/i);
      assert.match(accountCookie, /SameSite=Lax/i);
      assert.doesNotMatch(accountCookie, /(?:^|;)\s*Domain=/i);
      const token = client.cookies.get('soon_account_dev')!;
      const session = await pool.query('SELECT * FROM account_sessions WHERE token_hash = $1', [
        hash(token),
      ]);
      assert.equal(session.rowCount, 1);
      assert.ok(!Object.values(session.rows[0]).includes(token));
      assert.ok(session.rows[0].expires_at.getTime() - Date.now() > 29 * 24 * 60 * 60 * 1000);
      assert.deepEqual((await client.request('GET', '/api/account')).body, verified.body);
      assert.deepEqual((await client.request('GET', '/api/account/answers')).body, {
        entries: [],
        nextCursor: null,
      });
    });

    it('returns a delivery error without issuing usable success when SMTP rejects mail', async () => {
      const email = freshEmail();
      const client = new BrowserClient();
      smtp.rejectMail = true;
      let reply: Reply;
      try {
        reply = await client.request('POST', '/api/auth/request-code', { email });
      } finally {
        smtp.rejectMail = false;
      }
      errorIs(reply!, 503, 'EMAIL_UNAVAILABLE');
      assert.equal(objectBody(reply!).challengeId, undefined);
      assert.equal(smtp.count(email), 0);
      assert.deepEqual((await client.request('GET', '/api/account')).body, { account: null });
      const delivered = await pool.query(
        'SELECT id FROM email_challenges WHERE email = $1 AND delivered_at IS NOT NULL',
        [email],
      );
      assert.equal(delivered.rowCount, 0);
    });

    it('keeps Origin, validation, browser proof and bounded code attempts on the server', async () => {
      const client = new BrowserClient();
      const email = freshEmail();
      errorIs(
        await client.request('POST', '/api/auth/request-code', { email }, null),
        403,
        'ORIGIN_NOT_ALLOWED',
      );
      errorIs(
        await client.request(
          'POST',
          '/api/auth/request-code',
          { email },
          'https://foreign.invalid',
        ),
        403,
        'ORIGIN_NOT_ALLOWED',
      );
      errorIs(
        await client.request('POST', '/api/auth/request-code', { email: 'invalid' }),
        400,
        'VALIDATION_ERROR',
      );
      const { challengeId, code } = await requestCode(client, email);
      errorIs(
        await new BrowserClient().request('POST', '/api/auth/verify-code', { challengeId, code }),
        400,
        'CODE_INVALID',
      );
      const wrongCode = code === '000000' ? '000001' : '000000';
      for (let attempt = 0; attempt < 5; attempt++) {
        errorIs(
          await client.request('POST', '/api/auth/verify-code', { challengeId, code: wrongCode }),
          400,
          'CODE_INVALID',
        );
      }
      errorIs(
        await client.request('POST', '/api/auth/verify-code', { challengeId, code }),
        400,
        'CODE_INVALID',
      );
      assert.deepEqual((await client.request('GET', '/api/account')).body, { account: null });
      assert.equal(
        (await pool.query('SELECT id FROM accounts WHERE email = $1', [email])).rowCount,
        0,
      );
    });

    it('enforces resend pause/hour quota, expires codes and invalidates the previous code', async () => {
      const client = new BrowserClient();
      const email = freshEmail();
      const first = await requestCode(client, email);
      const limited = await client.request('POST', '/api/auth/request-code', { email });
      errorIs(limited, 429, 'RATE_LIMITED');
      assert.ok(Number(limited.headers.get('retry-after')) > 0);
      assert.equal(smtp.count(email), 1);
      await allowResend(email);
      const second = await requestCode(client, email);
      errorIs(
        await client.request('POST', '/api/auth/verify-code', {
          challengeId: first.challengeId,
          code: first.code,
        }),
        400,
        'CODE_INVALID',
      );
      await pool.query(
        "UPDATE email_challenges SET expires_at = now() - interval '1 second' WHERE id = $1",
        [second.challengeId],
      );
      errorIs(
        await client.request('POST', '/api/auth/verify-code', {
          challengeId: second.challengeId,
          code: second.code,
        }),
        400,
        'CODE_INVALID',
      );
      for (let sent = 2; sent < 5; sent++) {
        await allowResend(email);
        await requestCode(client, email);
      }
      await allowResend(email);
      const hourly = await client.request('POST', '/api/auth/request-code', { email });
      errorIs(hourly, 429, 'RATE_LIMITED');
      assert.ok(Number(hourly.headers.get('retry-after')) > 0);
      assert.equal(smtp.count(email), 5);
    });

    it('keeps another browser code valid without bypassing browser proof or the shared email quota', async () => {
      const email = freshEmail();
      const owner = new BrowserClient();
      const first = await requestCode(owner, email);
      await allowResend(email);
      const other = new BrowserClient();
      const second = await requestCode(other, email);
      errorIs(
        await other.request('POST', '/api/auth/verify-code', {
          challengeId: first.challengeId,
          code: first.code,
        }),
        400,
        'CODE_INVALID',
      );
      const verified = await owner.request('POST', '/api/auth/verify-code', {
        challengeId: first.challengeId,
        code: first.code,
      });
      assert.equal(verified.status, 200, verified.raw);
      accountIds.add(accountBody(verified).id);
      const remoteVerified = await other.request('POST', '/api/auth/verify-code', {
        challengeId: second.challengeId,
        code: second.code,
      });
      assert.equal(remoteVerified.status, 200, remoteVerified.raw);
      assert.deepEqual(remoteVerified.body, verified.body);
      for (let sent = 2; sent < 5; sent++) {
        await allowResend(email);
        await requestCode(new BrowserClient(), email);
      }
      await allowResend(email);
      errorIs(
        await owner.request('POST', '/api/auth/request-code', { email }),
        429,
        'RATE_LIMITED',
      );
      assert.equal(smtp.count(email), 5);
    });

    it('reconciles a lost successful verification without creating duplicate sessions, then revokes replay on logout', async () => {
      const signed = await login();
      const accountToken = signed.client.cookies.get('soon_account_dev');
      const oldCredentials = signed.client.clone();
      const replay = await signed.client.request('POST', '/api/auth/verify-code', {
        challengeId: signed.challengeId,
        code: signed.code,
      });
      assert.equal(replay.status, 200, replay.raw);
      assert.equal(accountBody(replay).id, signed.accountId);
      assert.equal(signed.client.cookies.get('soon_account_dev'), accountToken);
      assert.equal(
        (
          await pool.query('SELECT id FROM account_sessions WHERE account_id = $1', [
            signed.accountId,
          ])
        ).rowCount,
        1,
      );
      assert.equal((await signed.client.request('POST', '/api/auth/logout')).status, 204);
      assert.deepEqual((await oldCredentials.request('GET', '/api/account')).body, {
        account: null,
      });
      errorIs(
        await oldCredentials.request('POST', '/api/auth/verify-code', {
          challengeId: signed.challengeId,
          code: signed.code,
        }),
        400,
        'CODE_INVALID',
      );
      errorIs(
        await oldCredentials.request('GET', '/api/account/answers'),
        401,
        'ACCOUNT_SESSION_REQUIRED',
      );
    });

    it('logs an existing email in on another device, rotates the current session and enforces fixed expiry', async () => {
      const first = await login();
      const initialCredentials = first.client.clone();
      await allowResend(first.email);
      const second = await login(new BrowserClient(), first.email);
      assert.equal(second.accountId, first.accountId);
      assert.equal(
        (await pool.query('SELECT id FROM accounts WHERE email = $1', [first.email])).rowCount,
        1,
      );
      await allowResend(first.email);
      const rotated = await requestCode(first.client, first.email);
      assert.equal(
        (
          await first.client.request('POST', '/api/auth/verify-code', {
            challengeId: rotated.challengeId,
            code: rotated.code,
          })
        ).status,
        200,
      );
      assert.notEqual(
        first.client.cookies.get('soon_account_dev'),
        initialCredentials.cookies.get('soon_account_dev'),
      );
      assert.deepEqual((await initialCredentials.request('GET', '/api/account')).body, {
        account: null,
      });
      assert.equal(
        accountBody(await second.client.request('GET', '/api/account')).id,
        first.accountId,
      );
      await pool.query(
        "UPDATE account_sessions SET expires_at = now() - interval '1 second' WHERE token_hash = $1",
        [hash(second.client.cookies.get('soon_account_dev')!)],
      );
      assert.deepEqual((await second.client.request('GET', '/api/account')).body, {
        account: null,
      });
      errorIs(
        await second.client.request('GET', '/api/account/answers'),
        401,
        'ACCOUNT_SESSION_REQUIRED',
      );
    });

    it('revokes successful receipts when the browser changes email', async () => {
      const signed = await login();
      const anotherEmail = freshEmail();
      await requestCode(signed.client, anotherEmail);
      errorIs(
        await signed.client.request('POST', '/api/auth/verify-code', {
          challengeId: signed.challengeId,
          code: signed.code,
        }),
        400,
        'CODE_INVALID',
      );
      assert.equal(
        accountBody(await signed.client.request('GET', '/api/account')).id,
        signed.accountId,
        'Changing an unverified email must not log out the current account.',
      );
    });

    it('serializes logout with a pending verification so a late response cannot resurrect a session', async () => {
      const client = new BrowserClient();
      const email = freshEmail();
      const challenge = await requestCode(client, email);
      const verifying = client.clone();
      const [logoutReply, verifyReply] = await Promise.all([
        client.request('POST', '/api/auth/logout'),
        verifying.request('POST', '/api/auth/verify-code', {
          challengeId: challenge.challengeId,
          code: challenge.code,
        }),
      ]);
      assert.equal(logoutReply.status, 204);
      assert.ok(
        [200, 400].includes(verifyReply.status),
        'Whichever request wins the lock, both operations must finish without an internal error.',
      );
      if (verifyReply.status === 200)
        accountIds.add(accountBody(verifyReply as Reply<AccountState>).id);
      assert.deepEqual((await verifying.request('GET', '/api/account')).body, { account: null });
      errorIs(
        await verifying.request('POST', '/api/auth/verify-code', {
          challengeId: challenge.challengeId,
          code: challenge.code,
        }),
        400,
        'CODE_INVALID',
      );
      const remaining = await pool.query(
        'SELECT s.id FROM account_sessions s JOIN accounts a ON a.id = s.account_id WHERE a.email = $1',
        [email],
      );
      assert.equal(remaining.rowCount, 0);
    });

    it('serializes logout with verification replay and revokes credentials from every late response', async () => {
      const signed = await login();
      const verifying = signed.client.clone();
      const [logoutReply, verifyReply] = await Promise.all([
        signed.client.request('POST', '/api/auth/logout'),
        verifying.request('POST', '/api/auth/verify-code', {
          challengeId: signed.challengeId,
          code: signed.code,
        }),
      ]);
      assert.equal(logoutReply.status, 204);
      assert.ok([200, 400].includes(verifyReply.status));
      assert.deepEqual((await verifying.request('GET', '/api/account')).body, { account: null });
      errorIs(
        await verifying.request('POST', '/api/auth/verify-code', {
          challengeId: signed.challengeId,
          code: signed.code,
        }),
        400,
        'CODE_INVALID',
      );
      assert.equal(
        (
          await pool.query('SELECT id FROM account_sessions WHERE account_id = $1', [
            signed.accountId,
          ])
        ).rowCount,
        0,
      );
    });

    it('keeps guest participation usable when SMTP is not configured', async () => {
      const smtpHost = process.env.SMTP_HOST;
      const smtpFrom = process.env.SMTP_FROM;
      await api.stop();
      Object.assign(process.env, { SMTP_HOST: '', SMTP_FROM: '' });
      try {
        await api.start();
        const client = new BrowserClient();
        const email = freshEmail();
        errorIs(
          await client.request('POST', '/api/auth/request-code', { email }),
          503,
          'EMAIL_UNAVAILABLE',
        );
        assert.equal(smtp.count(email), 0);
        const created = await room(client);
        assert.equal((await client.submit(created.sessionId)).status, 200);
        assert.deepEqual(
          (await client.request('GET', `/api/sessions/${created.sessionId}`)).body.self.answers,
          ownerAnswers,
        );
      } finally {
        await api.stop();
        Object.assign(process.env, { SMTP_HOST: smtpHost, SMTP_FROM: smtpFrom });
        await api.start();
      }
    });

    it('applies independent HTTP limits to code delivery and verification by IP', async () => {
      await api.stop();
      Object.assign(process.env, {
        RATE_AUTH_REQUEST_IP_HOUR: '2',
        RATE_AUTH_VERIFY_IP_MINUTE: '2',
      });
      try {
        await api.start();
        const client = new BrowserClient();
        await requestCode(client);
        const current = await requestCode(client);
        const email = freshEmail();
        const blockedMail = await client.request('POST', '/api/auth/request-code', { email });
        errorIs(blockedMail, 429, 'RATE_LIMITED');
        assert.ok(Number(blockedMail.headers.get('retry-after')) > 0);
        assert.equal(smtp.count(email), 0);
        const wrong = current.code === '000000' ? '000001' : '000000';
        for (let attempt = 0; attempt < 2; attempt++) {
          errorIs(
            await client.request('POST', '/api/auth/verify-code', {
              challengeId: current.challengeId,
              code: wrong,
            }),
            400,
            'CODE_INVALID',
          );
        }
        const blockedVerify = await client.request('POST', '/api/auth/verify-code', {
          challengeId: current.challengeId,
          code: current.code,
        });
        errorIs(blockedVerify, 429, 'RATE_LIMITED');
        assert.ok(Number(blockedVerify.headers.get('retry-after')) > 0);
        assert.deepEqual((await client.request('GET', '/api/account')).body, { account: null });
        assert.equal(
          (await client.request('POST', '/api/guest')).status,
          204,
          'Authentication limits do not block guest bootstrap.',
        );
      } finally {
        await api.stop();
        Object.assign(process.env, {
          RATE_AUTH_REQUEST_IP_HOUR: '10000',
          RATE_AUTH_VERIFY_IP_MINUTE: '10000',
        });
        await api.start();
      }
    });

    it('admits only a bounded number of unauthenticated API lookups before database work', async () => {
      const previous = process.env.RATE_API_IP_MINUTE;
      await api.stop();
      process.env.RATE_API_IP_MINUTE = '2';
      try {
        await api.start(); // The successful readiness probe consumes the first request.
        const client = new BrowserClient();
        errorIs(
          await client.request('GET', `/api/invitations/${'x'.repeat(43)}`),
          404,
          'INVITATION_UNAVAILABLE',
        );
        const blocked = await client.request('GET', '/api/account/answers');
        errorIs(blocked, 429, 'RATE_LIMITED');
        assert.ok(Number(blocked.headers.get('retry-after')) > 0);
      } finally {
        await api.stop();
        if (previous === undefined) delete process.env.RATE_API_IP_MINUTE;
        else process.env.RATE_API_IP_MINUTE = previous;
        await api.start();
      }
    });

    it('shares the protected expensive-operation limit across archive routes', async () => {
      const signed = await login();
      const previous = process.env.RATE_EXPENSIVE_IDENTITY_MINUTE;
      await api.stop();
      process.env.RATE_EXPENSIVE_IDENTITY_MINUTE = '1';
      try {
        await api.start();
        assert.equal((await signed.client.request('GET', '/api/account/answers')).status, 200);
        const blocked = await signed.client.request('GET', '/api/account/dictionary');
        errorIs(blocked, 429, 'RATE_LIMITED');
        assert.ok(Number(blocked.headers.get('retry-after')) > 0);
        for (const [method, path, body] of [
          ['GET', `/api/sessions/${randomUUID()}/personal-answers`, undefined],
          ['DELETE', `/api/account/answers/${randomUUID()}`, undefined],
          ['DELETE', '/api/account', { confirmation: 'delete-account' }],
        ] as const)
          errorIs(await signed.client.request(method, path, body), 429, 'RATE_LIMITED');
        assert.equal((await signed.client.request('GET', '/api/account')).status, 200);
      } finally {
        await api.stop();
        if (previous === undefined) delete process.env.RATE_EXPENSIVE_IDENTITY_MINUTE;
        else process.env.RATE_EXPENSIVE_IDENTITY_MINUTE = previous;
        await api.start();
      }
    });
  },
);

describe(
  'explicit personal answers and ownership boundaries',
  { concurrency: false, timeout: 120_000 },
  () => {
    it('does not import other rooms on login and requires explicit consent, guest proof and a completed round', async () => {
      const selected = await room();
      const other = await room(selected.owner);
      errorIs(await selected.owner.save(selected.sessionId), 401, 'ACCOUNT_SESSION_REQUIRED');
      const signed = await login(selected.owner);
      assert.deepEqual((await selected.owner.request('GET', '/api/account/answers')).body, {
        entries: [],
        nextCursor: null,
      });
      assert.deepEqual((await selected.owner.request('GET', '/api/account/dictionary')).body, {
        entries: [],
        nextCursor: null,
      });
      for (const body of [
        {},
        { consent: false },
        { consent: 'true' },
        { consent: true, participantId: randomUUID() },
      ]) {
        errorIs(await selected.owner.save(selected.sessionId, body), 400, 'VALIDATION_ERROR');
      }
      assert.equal(
        (await selected.owner.save(selected.sessionId)).status,
        409,
        'Unfinished rooms cannot be archived.',
      );
      assert.equal((await selected.owner.submit(selected.sessionId)).status, 200);
      assert.equal(
        (await selected.owner.save(selected.sessionId)).status,
        409,
        'One submitted participant is not a completed round.',
      );
      const partner = await guest();
      assert.equal(
        (await partner.request('POST', `/api/invitations/${selected.token}/join`)).status,
        200,
      );
      assert.equal((await partner.submit(selected.sessionId, partnerAnswers)).status, 200);
      const withoutGuestProof = selected.owner.clone();
      withoutGuestProof.cookies.delete('soon_guest_dev');
      errorIs(await withoutGuestProof.save(selected.sessionId), 403, 'GUEST_PROOF_REQUIRED');
      const stranger = await guest();
      for (const [name, value] of signed.client.cookies)
        if (name !== 'soon_guest_dev') stranger.cookies.set(name, value);
      errorIs(await stranger.save(selected.sessionId), 403, 'GUEST_PROOF_REQUIRED');
      assert.deepEqual((await selected.owner.request('GET', '/api/account/answers')).body, {
        entries: [],
        nextCursor: null,
      });
      assert.deepEqual((await selected.owner.request('GET', '/api/account/dictionary')).body, {
        entries: [],
        nextCursor: null,
      });
      assert.equal(
        (await selected.owner.request('GET', `/api/sessions/${other.sessionId}`)).body.self.status,
        'answering',
      );
    });

    it('saves exactly the owner snapshot atomically, handles concurrent repeats and preserves the room expiry', async () => {
      const signed = await login();
      const completed = await completeRoom(signed.client);
      const before = await completed.owner.request('GET', `/api/sessions/${completed.sessionId}`);
      const state = await completed.owner.request(
        'GET',
        `/api/sessions/${completed.sessionId}/personal-answers`,
      );
      assert.deepEqual(state.body, { status: 'available' });
      const replies = await Promise.all([
        completed.owner.save(completed.sessionId),
        completed.owner.save(completed.sessionId),
      ]);
      assert.ok(replies.every((reply) => reply.status === 200));
      assert.equal(replies[0].body.status, 'saved');
      assert.equal(replies[0].body.entryId, replies[1].body.entryId);
      const entryId = replies[0].body.entryId;
      const saved = await completed.owner.request('GET', `/api/account/answers/${entryId}`);
      assert.equal(saved.status, 200, saved.raw);
      assert.deepEqual(saved.body.answers, ownerAnswers);
      assert.deepEqual(saved.body.questions, QUESTIONS);
      assert.equal(saved.body.questionSetVersion, QUESTION_SET_VERSION);
      assert.equal(saved.body.sourceSessionId, completed.sessionId);
      assert.equal(saved.body.roomExpiresAt, before.body.expiresAt);
      assert.deepEqual(Object.keys(saved.body).sort(), [
        'answers',
        'completedAt',
        'id',
        'questionSetVersion',
        'questions',
        'roomExpiresAt',
        'savedAt',
        'sourceSessionId',
      ]);
      const after = await completed.owner.request('GET', `/api/sessions/${completed.sessionId}`);
      assert.equal(after.body.expiresAt, before.body.expiresAt);
      assert.deepEqual(after.body.self.answers, ownerAnswers);
      const rows = await pool.query(
        'SELECT id, account_id, questions, answers FROM personal_answers WHERE source_session_id = $1',
        [completed.sessionId],
      );
      assert.equal(rows.rowCount, 1);
      assert.equal(rows.rows[0].account_id, signed.accountId);
      assert.deepEqual(rows.rows[0].answers, ownerAnswers);
      assert.deepEqual(
        (await completed.owner.request('GET', '/api/account/answers')).body.entries.map(
          (entry) => entry.id,
        ),
        [entryId],
      );
    });

    it('preserves microseconds from either participant on save and orders real snapshots by completion time', async () => {
      const signed = await login();
      const rounds: { sessionId: string; ownerMicros: number; partnerMicros: number }[] = [];
      // Latest partner, latest owner, then an exact tie, all within the same millisecond.
      for (const [ownerMicros, partnerMicros] of [
        [137, 937],
        [613, 211],
        [281, 281],
      ]) {
        const selected = await room(signed.client);
        const partner = await guest();
        assert.equal(
          (await partner.request('POST', `/api/invitations/${selected.token}/join`)).status,
          200,
        );
        rounds.push({ sessionId: selected.sessionId, ownerMicros, partnerMicros });
      }
      const base = (
        await pool.query<{ instant: string }>(
          "SELECT (date_trunc('milliseconds', now()) + interval '1 millisecond')::text AS instant",
        )
      ).rows[0].instant;
      const entries: string[] = [];
      for (const selected of rounds) {
        // Set exact source times on the initial submission, keeping the immutability
        // trigger enabled. The personal snapshot is created only through HTTP save.
        const submitted = await pool.query(
          `UPDATE participants SET
            submitted_at = $2::timestamptz +
              (CASE slot WHEN 1 THEN $3::integer ELSE $4::integer END) * interval '1 microsecond',
            answers = CASE slot WHEN 1 THEN $5::jsonb ELSE $6::jsonb END
          WHERE session_id = $1`,
          [
            selected.sessionId,
            base,
            selected.ownerMicros,
            selected.partnerMicros,
            JSON.stringify(ownerAnswers),
            JSON.stringify(partnerAnswers),
          ],
        );
        assert.equal(submitted.rowCount, 2);
        const reply = await signed.client.save(selected.sessionId);
        assert.equal(reply.status, 200, reply.raw);
        assert.equal(reply.body.status, 'saved');
        const entryId = reply.body.entryId;
        assert.ok(entryId);
        entries.push(entryId);
        const stored = await pool.query<{ actual: string; expected: string }>(
          `SELECT a.completed_at::text AS actual, max(p.submitted_at)::text AS expected
          FROM personal_answers a JOIN participants p ON p.session_id = a.source_session_id
          WHERE a.id = $1 AND a.account_id = $2
          GROUP BY a.completed_at`,
          [entryId, signed.accountId],
        );
        assert.equal(stored.rowCount, 1);
        assert.equal(stored.rows[0].actual, stored.rows[0].expected);
      }
      const history = await signed.client.request(
        'GET',
        `/api/account/answers/${entries[1]}/history/call_soon`,
      );
      assert.equal(history.status, 200, history.raw);
      assert.deepEqual(
        history.body.entries.map((entry) => entry.entryId),
        entries,
      );
      assert.equal(history.body.nextCursor, null);
      // Public timestamps retain the existing millisecond format; SQL orders by the full value.
      assert.equal(new Set(history.body.entries.map((entry) => entry.completedAt)).size, 1);
    });

    it('rejects two accounts for one guest participation and one account claiming both room slots', async () => {
      const first = await login();
      const completed = await completeRoom(first.client);
      const entry = await completed.owner.save(completed.sessionId);
      assert.equal(entry.status, 200);
      const secondOwner = new BrowserClient();
      secondOwner.cookies.set('soon_guest_dev', completed.owner.cookies.get('soon_guest_dev')!);
      await login(secondOwner);
      const claimed = await secondOwner.save(completed.sessionId);
      errorIs(claimed, 409, 'PARTICIPATION_CLAIMED');
      assert.ok(
        !claimed.raw.includes(first.email),
        'Ownership conflicts must not disclose another email.',
      );
      await allowResend(first.email);
      await login(completed.partner, first.email);
      errorIs(await completed.partner.save(completed.sessionId), 409, 'ACCOUNT_ALREADY_IN_ROOM');
      assert.deepEqual(
        (await completed.partner.request('GET', '/api/account/answers')).body.entries.map(
          (saved) => saved.id,
        ),
        [entry.body.entryId],
      );
      assert.deepEqual(
        (await completed.partner.request('GET', `/api/sessions/${completed.sessionId}`)).body.self
          .answers,
        partnerAnswers,
        'Original guest access retains its own slot.',
      );
    });

    it('restores only explicitly claimed participation on another device and protects every archive endpoint', async () => {
      const first = await login();
      const selected = await completeRoom(first.client);
      const unclaimed = await room(first.client);
      const saved = await first.client.save(selected.sessionId);
      assert.equal(saved.status, 200);
      await allowResend(first.email);
      const anotherDevice = await login(new BrowserClient(), first.email);
      assert.equal(anotherDevice.client.cookies.has('soon_guest_dev'), false);
      const live = await anotherDevice.client.request('GET', `/api/sessions/${selected.sessionId}`);
      assert.equal(live.status, 200, live.raw);
      assert.deepEqual(live.body.self.answers, ownerAnswers);
      assert.equal(
        (await anotherDevice.client.request('GET', `/api/sessions/${selected.sessionId}/results`))
          .status,
        200,
      );
      assert.ok(
        [401, 404].includes(
          (await anotherDevice.client.request('GET', `/api/sessions/${unclaimed.sessionId}`))
            .status,
        ),
      );
      assert.equal(
        (await anotherDevice.client.request('GET', `/api/account/answers/${saved.body.entryId}`))
          .status,
        200,
      );
      const outsider = await login();
      assert.equal(
        (await outsider.client.request('GET', `/api/account/answers/${saved.body.entryId}`)).status,
        404,
      );
      assert.equal(
        (await outsider.client.request('DELETE', `/api/account/answers/${saved.body.entryId}`))
          .status,
        204,
      );
      assert.equal(
        (await first.client.request('GET', `/api/account/answers/${saved.body.entryId}`)).status,
        200,
      );
      errorIs(
        await first.client.request(
          'DELETE',
          `/api/account/answers/${saved.body.entryId}`,
          undefined,
          'https://foreign.invalid',
        ),
        403,
        'ORIGIN_NOT_ALLOWED',
      );
      errorIs(
        await new BrowserClient().request('GET', '/api/account/answers'),
        401,
        'ACCOUNT_SESSION_REQUIRED',
      );
      errorIs(
        await new BrowserClient().request('GET', '/api/account/dictionary'),
        401,
        'ACCOUNT_SESSION_REQUIRED',
      );
    });

    it('retains separate everyday and walking owner snapshots on another device after guest expiry and source cleanup', async () => {
      const signed = await login();
      const savedRoom = await completeRoom(signed.client);
      const saved = await signed.client.save(savedRoom.sessionId);
      assert.equal(saved.status, 200);
      const snapshot = await signed.client.request(
        'GET',
        `/api/account/answers/${saved.body.entryId}`,
      );
      assert.deepEqual(snapshot.body.questions, QUESTIONS);
      assert.deepEqual(snapshot.body.answers, ownerAnswers);
      assert.equal(snapshot.body.questionSetVersion, QUESTION_SET_VERSION);

      const walkingRoom = await completeRoom(signed.client, new BrowserClient(), 'walk');
      for (const consent of [{}, { consent: false }])
        errorIs(await signed.client.save(walkingRoom.sessionId, consent), 400, 'VALIDATION_ERROR');
      assert.deepEqual(
        (await signed.client.request('GET', '/api/account/answers')).body.entries.map(
          (entry) => entry.id,
        ),
        [saved.body.entryId],
        'Consent for one room must not save a later room.',
      );
      assert.deepEqual(
        (await signed.client.request('GET', '/api/account/dictionary')).body.entries.map(
          (entry) => entry.id,
        ),
        [saved.body.entryId],
      );
      const walkingSaved = await signed.client.save(walkingRoom.sessionId);
      assert.equal(walkingSaved.status, 200);
      const walkingSnapshot = await signed.client.request(
        'GET',
        `/api/account/answers/${walkingSaved.body.entryId}`,
      );
      assert.deepEqual(walkingSnapshot.body.questions, WALK_THEME.questions);
      assert.deepEqual(walkingSnapshot.body.answers, walkOwnerAnswers);
      assert.equal(walkingSnapshot.body.questionSetVersion, WALK_THEME.questionSetVersion);
      assert.deepEqual(
        (await signed.client.request('GET', `/api/account/answers/${saved.body.entryId}`)).body,
        snapshot.body,
        'Saving a new theme must preserve the earlier archive entry.',
      );
      const selections = [
        { room: savedRoom, entryId: saved.body.entryId, snapshot: snapshot.body },
        { room: walkingRoom, entryId: walkingSaved.body.entryId, snapshot: walkingSnapshot.body },
      ];
      const stored = await pool.query(
        'SELECT a.source_session_id, a.question_set_version, a.questions, a.answers, p.slot FROM personal_answers a JOIN participants p ON p.id = a.source_participant_id WHERE a.account_id = $1 ORDER BY a.question_set_version',
        [signed.accountId],
      );
      assert.deepEqual(stored.rows, [
        {
          source_session_id: savedRoom.sessionId,
          question_set_version: QUESTION_SET_VERSION,
          questions: QUESTIONS,
          answers: ownerAnswers,
          slot: 1,
        },
        {
          source_session_id: walkingRoom.sessionId,
          question_set_version: WALK_THEME.questionSetVersion,
          questions: WALK_THEME.questions,
          answers: walkOwnerAnswers,
          slot: 1,
        },
      ]);
      const unsavedRoom = await completeRoom(signed.client, new BrowserClient(), 'walk');
      await allowResend(signed.email);
      const anotherDevice = await login(new BrowserClient(), signed.email);
      assert.equal(anotherDevice.client.cookies.has('soon_guest_dev'), false);
      for (const selected of selections) {
        const restored = await anotherDevice.client.request(
          'GET',
          `/api/sessions/${selected.room.sessionId}`,
        );
        assert.equal(restored.status, 200);
        assert.deepEqual(restored.body.questions, selected.snapshot.questions);
        assert.equal(restored.body.questionSetVersion, selected.snapshot.questionSetVersion);
        assert.deepEqual(restored.body.self.answers, selected.snapshot.answers);
        assert.deepEqual(
          (await anotherDevice.client.request('GET', `/api/account/answers/${selected.entryId}`))
            .body,
          selected.snapshot,
        );
      }
      assert.ok(
        [401, 404].includes(
          (await anotherDevice.client.request('GET', `/api/sessions/${unsavedRoom.sessionId}`))
            .status,
        ),
      );
      const sourceIds = [savedRoom.sessionId, walkingRoom.sessionId, unsavedRoom.sessionId];
      await pool.query(
        "UPDATE sessions SET expires_at = now() - interval '1 second' WHERE id = ANY($1::uuid[])",
        [sourceIds],
      );
      for (const client of [signed.client, anotherDevice.client])
        for (const selected of selections) {
          errorIs(
            await client.request('GET', `/api/sessions/${selected.room.sessionId}/results`),
            410,
            'SESSION_EXPIRED',
          );
          assert.deepEqual(
            (
              await client.request(
                'GET',
                `/api/sessions/${selected.room.sessionId}/personal-answers`,
              )
            ).body,
            { status: 'saved', entryId: selected.entryId },
          );
        }
      errorIs(await signed.client.save(unsavedRoom.sessionId), 410, 'SESSION_EXPIRED');
      const expiredGuestHash = hash(signed.client.cookies.get('soon_guest_dev')!);
      await pool.query(
        "UPDATE guests SET expires_at = now() - interval '1 second' WHERE token_hash = $1",
        [expiredGuestHash],
      );
      const config = loadConfig({
        databaseUrl,
        development: true,
        appOrigin: origin,
        cleanupEnabled: false,
      });
      const database = new Database(config);
      try {
        await new CleanupService(database, config).run();
      } finally {
        await database.onApplicationShutdown();
      }
      assert.equal(
        (await pool.query('SELECT id FROM sessions WHERE id = ANY($1::uuid[])', [sourceIds]))
          .rowCount,
        0,
      );
      assert.equal(
        (
          await pool.query('SELECT id FROM participants WHERE session_id = ANY($1::uuid[])', [
            sourceIds,
          ])
        ).rowCount,
        0,
      );
      assert.equal(
        (await pool.query('SELECT id FROM guests WHERE token_hash = $1', [expiredGuestHash]))
          .rowCount,
        0,
      );
      for (const client of [signed.client, anotherDevice.client]) {
        for (const selected of selections) {
          assert.deepEqual(
            (await client.request('GET', `/api/account/answers/${selected.entryId}`)).body,
            selected.snapshot,
          );
          const question = selected.snapshot.questions[0];
          const answer = selected.snapshot.answers.find(
            (value) => value.questionId === question.id,
          );
          assert.ok(answer);
          const history = await client.request(
            'GET',
            `/api/account/answers/${selected.entryId}/history/${question.id}`,
          );
          assert.equal(history.status, 200);
          assert.deepEqual(history.body, {
            questionSetVersion: selected.snapshot.questionSetVersion,
            question,
            entries: [
              {
                entryId: selected.entryId,
                completedAt: selected.snapshot.completedAt,
                answer: { minMinutes: answer.minMinutes, maxMinutes: answer.maxMinutes },
              },
            ],
            nextCursor: null,
          });
          assert.deepEqual(
            (
              await client.request(
                'GET',
                `/api/sessions/${selected.room.sessionId}/personal-answers`,
              )
            ).body,
            { status: 'saved', entryId: selected.entryId },
          );
        }
        assert.deepEqual(
          (await client.request('GET', '/api/account/answers')).body.entries
            .map((entry) => entry.questionSetVersion)
            .sort(),
          [QUESTION_SET_VERSION, WALK_THEME.questionSetVersion].sort(),
        );
        const dictionary = await client.request('GET', '/api/account/dictionary');
        assert.equal(dictionary.status, 200);
        assert.equal(dictionary.body.nextCursor, null);
        assert.deepEqual(
          dictionary.body.entries.map((entry) => entry.id).sort(),
          selections.map((selected) => selected.entryId).sort(),
        );
        for (const selected of selections)
          assert.deepEqual(
            dictionary.body.entries.find((entry) => entry.id === selected.entryId),
            selected.snapshot,
          );
      }
      assert.equal(
        (
          await pool.query('SELECT id FROM personal_answers WHERE source_session_id = $1', [
            unsavedRoom.sessionId,
          ])
        ).rowCount,
        0,
      );
    });

    it('deletes a personal entry without removing guest answers and prevents accidental recreation', async () => {
      const signed = await login();
      const completed = await completeRoom(signed.client);
      const saved = await signed.client.save(completed.sessionId);
      assert.equal(saved.status, 200);
      for (let repeat = 0; repeat < 2; repeat++)
        assert.equal(
          (await signed.client.request('DELETE', `/api/account/answers/${saved.body.entryId}`))
            .status,
          204,
        );
      assert.equal(
        (await signed.client.request('GET', `/api/account/answers/${saved.body.entryId}`)).status,
        404,
      );
      assert.deepEqual((await signed.client.request('GET', '/api/account/answers')).body, {
        entries: [],
        nextCursor: null,
      });
      assert.deepEqual((await signed.client.request('GET', '/api/account/dictionary')).body, {
        entries: [],
        nextCursor: null,
      });
      errorIs(
        await signed.client.request(
          'GET',
          `/api/account/answers/${saved.body.entryId}/history/call_soon`,
        ),
        404,
        'PERSONAL_ANSWERS_NOT_FOUND',
      );
      assert.deepEqual(
        (
          await signed.client.request(
            'GET',
            `/api/sessions/${completed.sessionId}/personal-answers`,
          )
        ).body,
        { status: 'deleted' },
      );
      errorIs(await signed.client.save(completed.sessionId), 409, 'ARCHIVE_DELETED');
      assert.deepEqual(
        (await completed.owner.request('GET', `/api/sessions/${completed.sessionId}`)).body.self
          .answers,
        ownerAnswers,
      );
      assert.equal(
        (await completed.partner.request('GET', `/api/sessions/${completed.sessionId}/results`))
          .status,
        200,
      );
      const tombstone = await pool.query(
        'SELECT questions, answers, deleted_at FROM personal_answers WHERE id = $1',
        [saved.body.entryId],
      );
      assert.ok(tombstone.rows[0]?.deleted_at instanceof Date);
      assert.ok(
        tombstone.rows[0].answers === null || tombstone.rows[0].answers.length === 0,
        'Deleting an entry removes its answer payload.',
      );
      assert.ok(
        tombstone.rows[0].questions === null || tombstone.rows[0].questions.length === 0,
        'Deleting an entry removes its question payload.',
      );
    });

    it('rejects a room expiring while a claim waits for the transaction lock without a partial link', async () => {
      const signed = await login();
      const completed = await completeRoom(signed.client);
      const blocker = await pool.connect();
      let pending: Promise<Reply> | undefined;
      try {
        await blocker.query('BEGIN');
        await blocker.query(
          "UPDATE sessions SET expires_at = clock_timestamp() + interval '250 milliseconds' WHERE id = $1",
          [completed.sessionId],
        );
        pending = signed.client.save(completed.sessionId);
        await delay(400);
        await blocker.query('COMMIT');
      } catch (error) {
        await blocker.query('ROLLBACK');
        throw error;
      } finally {
        blocker.release();
      }
      errorIs(await pending!, 410, 'SESSION_EXPIRED');
      assert.equal(
        (
          await pool.query('SELECT id FROM personal_answers WHERE source_session_id = $1', [
            completed.sessionId,
          ])
        ).rowCount,
        0,
      );
      const participants = await pool.query(
        'SELECT account_id FROM participants WHERE session_id = $1',
        [completed.sessionId],
      );
      assert.ok(
        participants.rows.every((row) => row.account_id === null),
        'Expired claims must not leave a partial ownership link.',
      );
    });

    it('reads only the exact owned saved situation and exposes one range without consulting current questions', async () => {
      const signed = await login();
      const outsider = await login();
      const question: Question = {
        id: 'retired_pause_ёжика',
        context: 'Человек сказал «На минутку». Это сохранённый прежний контекст.',
        text: 'Сколько минут ты ожидал в этой прежней ситуации?',
        minMinutes: 0,
        maxMinutes: 60,
        step: 5,
      };
      const ranges = [
        { minMinutes: 0, maxMinutes: 0 },
        { minMinutes: 5, maxMinutes: 15 },
        null,
        { minMinutes: 0, maxMinutes: 65 },
        { minMinutes: 1, maxMinutes: 5 },
        { minMinutes: 20, maxMinutes: 10 },
        { minMinutes: '0', maxMinutes: 5 },
      ];
      const matching: string[] = [];
      for (const [index, answer] of ranges.entries())
        matching.push(
          await historySnapshot(signed.accountId, question, {
            completedAt: `2026-10-04T12:00:0${index}Z`,
            answers: answer === null ? [] : [{ questionId: question.id, ...answer }],
          }),
        );
      const anchor = matching[0];
      const variants = [
        { question: { ...question }, version: 'archived-ru-v10' },
        { question: { ...question, id: 'different_saved_id' } },
        { question: { ...question, context: question.context.toUpperCase() } },
        { question: { ...question, context: `${question.context} ` } },
        { question: { ...question, text: `${question.text} Другой текст.` } },
        { question: { ...question, minMinutes: 5 } },
        { question: { ...question, maxMinutes: 120 } },
        { question: { ...question, step: 1 } },
      ];
      const mismatching: string[] = [];
      for (const variant of variants)
        mismatching.push(
          await historySnapshot(signed.accountId, variant.question, {
            version: variant.version,
            completedAt: '2026-10-05T12:00:00Z',
          }),
        );
      const foreign = await historySnapshot(outsider.accountId, question, {
        completedAt: '2026-10-06T12:00:00Z',
      });
      const deleted = await historySnapshot(signed.accountId, question, {
        completedAt: '2026-10-07T12:00:00Z',
        deleted: true,
      });
      const path =
        `/api/account/answers/${anchor}/history/${encodeURIComponent(question.id)}` as const;
      const page = await signed.client.request('GET', path);
      assert.equal(page.status, 200);
      assert.deepEqual(Object.keys(page.body).sort(), [
        'entries',
        'nextCursor',
        'question',
        'questionSetVersion',
      ]);
      assert.equal(page.body.questionSetVersion, 'archived-ru-v9');
      assert.deepEqual(page.body.question, question);
      assert.equal(page.body.nextCursor, null);
      assert.deepEqual(
        page.body.entries.map((entry) => entry.entryId),
        [...matching].reverse(),
      );
      for (const entry of page.body.entries) {
        assert.deepEqual(Object.keys(entry).sort(), ['answer', 'completedAt', 'entryId']);
        const index = matching.indexOf(entry.entryId);
        assert.equal(entry.completedAt, new Date(`2026-10-04T12:00:0${index}Z`).toISOString());
        assert.deepEqual(entry.answer, index < 2 ? ranges[index] : null);
      }
      for (const privateField of [
        'PRIVATE_OTHER_CONTEXT',
        'PRIVATE_OTHER_QUESTION',
        'unrelated_private_question',
        'sourceSessionId',
        'answers',
        'savedAt',
        foreign,
        deleted,
      ])
        assert.equal(
          page.raw.includes(privateField),
          false,
          'History must expose only the selected owner range.',
        );
      assert.equal(
        page.body.entries.some((entry) => entry.entryId === anchor),
        true,
        'The selected round is part of its history.',
      );
      const unknown = await signed.client.request(
        'GET',
        `/api/account/answers/${randomUUID()}/history/${encodeURIComponent(question.id)}`,
      );
      errorIs(unknown, 404, 'PERSONAL_ANSWERS_NOT_FOUND');
      for (const id of [foreign, deleted, 'not-a-uuid']) {
        const inaccessible = await signed.client.request(
          'GET',
          `/api/account/answers/${id}/history/${encodeURIComponent(question.id)}`,
        );
        errorIs(inaccessible, 404, 'PERSONAL_ANSWERS_NOT_FOUND');
        assert.deepEqual(inaccessible.body, unknown.body);
      }
      for (const id of [
        'missing_saved_id',
        '__proto__',
        'constructor',
        'bad/question',
        'bad question',
        'a'.repeat(129),
      ])
        errorIs(
          await signed.client.request(
            'GET',
            `/api/account/answers/${anchor}/history/${encodeURIComponent(id)}`,
          ),
          404,
          'PERSONAL_ANSWERS_NOT_FOUND',
        );
      for (const before of [...mismatching, foreign, deleted, randomUUID()])
        errorIs(
          await signed.client.request('GET', `${path}?before=${before}`),
          404,
          'PERSONAL_ANSWERS_NOT_FOUND',
        );
      for (const query of [
        '?before=',
        '?before=invalid',
        `?before=${anchor}&before=${matching[1]}`,
        `?before[]=${anchor}`,
        `?before[id]=${anchor}`,
        '?q=на%20минутку',
        '?themeId=walk',
        '?limit=10',
        '?accountId=someone',
      ])
        errorIs(await signed.client.request('GET', `${path}${query}`), 400, 'VALIDATION_ERROR');
      errorIs(
        await new BrowserClient().request('GET', `${path}?before=invalid`),
        401,
        'ACCOUNT_SESSION_REQUIRED',
      );
      const foreignAccess = await outsider.client.request('GET', path);
      errorIs(foreignAccess, 404, 'PERSONAL_ANSWERS_NOT_FOUND');
      assert.deepEqual(foreignAccess.body, unknown.body);
      const original = await signed.client.request('GET', `/api/account/answers/${anchor}`);
      assert.deepEqual(original.body.questions[0], question);
      assert.deepEqual(original.body.answers[0], {
        questionId: question.id,
        minMinutes: 0,
        maxMinutes: 0,
      });
      assert.equal(original.body.answers.length, 5);
    });

    it('pages history by completed round time with precise ties and rejects deleted history cursors and anchors', async () => {
      const signed = await login();
      const question = { ...WALK_THEME.questions[3] };
      const prefix = randomUUID().slice(0, -12);
      const ids = Array.from(
        { length: 14 },
        (_, index) => `${prefix}${index.toString(16).padStart(12, '0')}`,
      );
      for (let index = 0; index < 13; index++)
        await historySnapshot(signed.accountId, question, {
          id: ids[index],
          version: WALK_THEME.questionSetVersion,
          completedAt: index < 12 ? '2026-10-04T12:00:00.123456Z' : '2026-10-04T12:00:00.123455Z',
          savedAt: `2026-10-${String(index + 5).padStart(2, '0')}T12:00:00Z`,
        });
      const anchor = ids[12];
      const path = `/api/account/answers/${anchor}/history/${question.id}` as const;
      const first = await signed.client.request('GET', path);
      assert.equal(first.status, 200);
      assert.deepEqual(
        first.body.entries.map((entry) => entry.entryId),
        ids.slice(0, 10),
      );
      assert.equal(first.body.nextCursor, ids[9]);
      assert.ok(
        first.body.entries.every((entry) => entry.completedAt === '2026-10-04T12:00:00.123Z'),
      );
      // A later insertion and a deleted displayed row cannot move a viewed keyset boundary.
      await historySnapshot(signed.accountId, question, {
        id: ids[13],
        version: WALK_THEME.questionSetVersion,
        completedAt: '2026-10-04T12:00:00.123457Z',
        savedAt: '2026-10-01T12:00:00Z',
      });
      assert.equal(
        (await signed.client.request('DELETE', `/api/account/answers/${ids[0]}`)).status,
        204,
      );
      const second = await signed.client.request('GET', `${path}?before=${first.body.nextCursor}`);
      assert.equal(second.status, 200);
      assert.deepEqual(
        second.body.entries.map((entry) => entry.entryId),
        ids.slice(10, 13),
      );
      assert.equal(second.body.nextCursor, null);
      assert.equal(
        second.body.entries.some((entry) =>
          first.body.entries.some((previous) => previous.entryId === entry.entryId),
        ),
        false,
      );
      assert.deepEqual(
        (await signed.client.request('GET', `${path}?before=${anchor}`)).body.entries,
        [],
      );
      assert.equal(
        (await signed.client.request('DELETE', `/api/account/answers/${ids[9]}`)).status,
        204,
      );
      errorIs(
        await signed.client.request('GET', `${path}?before=${ids[9]}`),
        404,
        'PERSONAL_ANSWERS_NOT_FOUND',
      );
      const fresh = await signed.client.request('GET', path);
      assert.deepEqual(
        fresh.body.entries.map((entry) => entry.entryId),
        [ids[13], ...ids.slice(1, 9), ids[10]],
      );
      assert.equal(fresh.body.nextCursor, ids[10]);
      const freshLast = await signed.client.request(
        'GET',
        `${path}?before=${fresh.body.nextCursor}`,
      );
      assert.deepEqual(
        freshLast.body.entries.map((entry) => entry.entryId),
        [ids[11], anchor],
      );
      assert.equal(freshLast.body.nextCursor, null);
      assert.equal(
        (await signed.client.request('DELETE', `/api/account/answers/${anchor}`)).status,
        204,
      );
      for (const suffix of ['', `?before=${ids[10]}`])
        errorIs(
          await signed.client.request('GET', `${path}${suffix}`),
          404,
          'PERSONAL_ANSWERS_NOT_FOUND',
        );
      const tombstone = await pool.query(
        'SELECT questions, answers FROM personal_answers WHERE id = $1',
        [anchor],
      );
      assert.equal(tombstone.rows[0].questions, null);
      assert.equal(tombstone.rows[0].answers, null);
    });

    it('filters owned saved phrases before paging with precise cursors, registered themes and deleted cursor support', async () => {
      const signed = await login();
      const outsider = await login();
      const idPrefix = randomUUID().slice(0, -12);
      const ids = Array.from(
        { length: 21 },
        (_, index) => `${idPrefix}${index.toString(16).padStart(12, '0')}`,
      );
      const insert = async (
        id: string,
        accountId: string,
        savedAt: string,
        walking: boolean,
        deleted = false,
        foreign = false,
        matching = false,
      ) => {
        const questions = (walking ? WALK_THEME.questions : QUESTIONS).map((question, index) => ({
          ...question,
          context: foreign
            ? 'Чужая сохранённая ситуация, которую нельзя показывать.'
            : `${question.context} Архивная формулировка.`,
          ...(matching && index === 0
            ? {
                context:
                  "В сохранённой записи сказали «РЕДКАЯ  ПАУЗА ЁЖИКА 50%_Soon's». Контекст-секрет. Архивная формулировка.",
                text: 'Вопрос-секрет: сколько ждать в сохранённой ситуации?',
              }
            : {}),
        }));
        const answers = walking ? walkOwnerAnswers : ownerAnswers;
        await pool.query(
          "INSERT INTO personal_answers (id, account_id, source_session_id, source_participant_id, question_set_version, questions, answers, saved_at, completed_at, room_expires_at, deleted_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::timestamptz, $8::timestamptz, now() + interval '72 hours', CASE WHEN $9 THEN now() ELSE NULL END)",
          [
            id,
            accountId,
            randomUUID(),
            randomUUID(),
            walking ? WALK_THEME.questionSetVersion : QUESTION_SET_VERSION,
            deleted ? null : JSON.stringify(questions),
            deleted ? null : JSON.stringify(answers),
            savedAt,
            deleted,
          ],
        );
      };
      for (let index = 0; index < 18; index++)
        await insert(
          ids[index],
          signed.accountId,
          index < 12
            ? '2026-10-04T12:00:00.123456Z'
            : index === 12
              ? '2026-10-04T12:00:00.123455Z'
              : '2026-10-04T12:00:00.123454Z',
          index % 2 === 1,
          false,
          false,
          index >= 7,
        );
      // A newer tombstone is never displayed but remains a valid owned pagination cursor.
      await insert(ids[18], signed.accountId, '2026-10-04T12:00:00.123458Z', false, true);
      const foreignId = randomUUID();
      await insert(
        foreignId,
        outsider.accountId,
        '2026-10-04T12:00:00.123459Z',
        true,
        false,
        true,
        true,
      );

      const summaries = await signed.client.request('GET', '/api/account/answers');
      assert.equal(summaries.status, 200);
      assert.deepEqual(
        summaries.body.entries.map((entry) => entry.id),
        ids.slice(0, 10),
      );
      assert.equal(summaries.body.nextCursor, ids[9]);
      for (const entry of summaries.body.entries)
        assert.deepEqual(Object.keys(entry).sort(), [
          'completedAt',
          'id',
          'questionSetVersion',
          'roomExpiresAt',
          'savedAt',
          'sourceSessionId',
        ]);
      assert.equal(summaries.raw.includes('Контекст-секрет'), false);
      const summaryNext = await signed.client.request(
        'GET',
        `/api/account/answers?before=${ids[9]}`,
      );
      assert.equal(summaryNext.status, 200);
      assert.deepEqual(
        summaryNext.body.entries.map((entry) => entry.id),
        ids.slice(10, 18),
      );
      assert.equal(summaryNext.body.nextCursor, null);
      const afterTombstone = await signed.client.request(
        'GET',
        `/api/account/answers?before=${ids[18]}`,
      );
      assert.deepEqual(afterTombstone.body, summaries.body);
      for (const before of [foreignId, randomUUID()])
        errorIs(
          await signed.client.request('GET', `/api/account/answers?before=${before}`),
          404,
          'PERSONAL_ANSWERS_NOT_FOUND',
        );
      for (const query of ['before=invalid', `before=${ids[0]}&before=${ids[1]}`, 'limit=1000'])
        errorIs(
          await signed.client.request('GET', `/api/account/answers?${query}`),
          400,
          'VALIDATION_ERROR',
        );

      const first = await signed.client.request('GET', '/api/account/dictionary');
      assert.equal(first.status, 200);
      assert.deepEqual(Object.keys(first.body).sort(), ['entries', 'nextCursor']);
      assert.equal(first.body.entries.length, 10);
      assert.deepEqual(
        first.body.entries.map((entry) => entry.id),
        ids.slice(0, 10),
      );
      assert.equal(first.body.nextCursor, ids[9]);
      assert.equal(first.raw.includes('Чужая сохранённая ситуация'), false);
      for (const entry of first.body.entries) {
        assert.deepEqual(Object.keys(entry).sort(), [
          'answers',
          'completedAt',
          'id',
          'questionSetVersion',
          'questions',
          'roomExpiresAt',
          'savedAt',
          'sourceSessionId',
        ]);
        assert.deepEqual(
          entry,
          (await signed.client.request('GET', `/api/account/answers/${entry.id}`)).body,
        );
        assert.ok(
          entry.questions.every((question) => question.context.endsWith('Архивная формулировка.')),
        );
        assert.deepEqual(
          entry.answers,
          entry.questionSetVersion === WALK_THEME.questionSetVersion
            ? walkOwnerAnswers
            : ownerAnswers,
        );
      }
      const search = (params: { before?: string; q?: string; themeId?: string }) => {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(params))
          if (value !== undefined) query.set(key, value);
        return signed.client.request('GET', `/api/account/dictionary?${query}`);
      };
      for (const q of ['редкая пауза', ' \t«РЕДКАЯ\u00a0 ПАУЗА ЁЖИКА» " ', '%_', "Soon's"]) {
        const filtered = await search({ q });
        assert.equal(filtered.status, 200);
        assert.deepEqual(
          filtered.body.entries.map((entry) => entry.id),
          ids.slice(7, 17),
        );
        assert.equal(filtered.body.nextCursor, ids[16]);
        assert.ok(filtered.body.nextCursor);
        assert.equal(filtered.raw.includes('Чужая сохранённая ситуация'), false);
        for (const entry of filtered.body.entries) {
          assert.equal(
            entry.questions.length,
            5,
            'Filtering a round must return its full saved snapshot.',
          );
          assert.equal(entry.answers.length, 5);
          assert.deepEqual(
            entry,
            (await signed.client.request('GET', `/api/account/answers/${entry.id}`)).body,
          );
        }
        const lastFiltered = await search({ q, before: filtered.body.nextCursor });
        assert.deepEqual(
          lastFiltered.body.entries.map((entry) => entry.id),
          [ids[17]],
        );
        assert.equal(lastFiltered.body.nextCursor, null);
        assert.equal(
          lastFiltered.body.entries.some((entry) =>
            filtered.body.entries.some((previous) => previous.id === entry.id),
          ),
          false,
        );
      }
      for (const { themeId, expectedIds } of [
        {
          themeId: 'everyday',
          expectedIds: ids.slice(7, 18).filter((_, index) => index % 2 === 1),
        },
        { themeId: 'walk', expectedIds: ids.slice(7, 18).filter((_, index) => index % 2 === 0) },
      ]) {
        const filtered = await search({ q: 'редкая пауза', themeId });
        assert.deepEqual(
          filtered.body.entries.map((entry) => entry.id),
          expectedIds,
        );
        assert.equal(filtered.body.nextCursor, null);
      }
      assert.deepEqual(
        (await search({ themeId: 'walk' })).body.entries.map((entry) => entry.id),
        ids.slice(0, 18).filter((_, index) => index % 2 === 1),
      );
      assert.deepEqual(
        (await search({ q: 'скоро перезвоню' })).body.entries.map((entry) => entry.id),
        [ids[0], ids[2], ids[4], ids[6]],
        "Search must not substitute today's phrase for a saved question with the same id.",
      );
      assert.deepEqual((await search({ q: ' "«» ' })).body, first.body);
      for (const q of ['контекст-секрет', 'вопрос-секрет', '50anything', 'нет такой фразы'])
        assert.deepEqual((await search({ q })).body, { entries: [], nextCursor: null });
      const nonmatchingCursor = await search({
        before: ids[6],
        q: 'редкая пауза',
        themeId: 'walk',
      });
      assert.deepEqual(
        nonmatchingCursor.body.entries.map((entry) => entry.id),
        [ids[7], ids[9], ids[11], ids[13], ids[15], ids[17]],
      );
      const foreignFiltered = await search({
        before: foreignId,
        q: 'редкая пауза',
        themeId: 'walk',
      });
      errorIs(foreignFiltered, 404, 'PERSONAL_ANSWERS_NOT_FOUND');
      const foreign = await signed.client.request(
        'GET',
        `/api/account/dictionary?before=${foreignId}`,
      );
      const unknown = await signed.client.request(
        'GET',
        `/api/account/dictionary?before=${randomUUID()}`,
      );
      errorIs(foreign, 404, 'PERSONAL_ANSWERS_NOT_FOUND');
      errorIs(unknown, 404, 'PERSONAL_ANSWERS_NOT_FOUND');
      assert.deepEqual(
        foreign.body,
        unknown.body,
        'Foreign cursors must not disclose another account snapshot.',
      );
      for (const query of [
        '?before=',
        '?before=not-a-uuid',
        '?before=constructor',
        `?before=${ids[0]}&before=${ids[1]}`,
        `?before[]=${ids[0]}`,
        `?before[0]=${ids[0]}`,
        '?limit=10',
        `?before=${ids[0]}&limit=20`,
        `?after=${ids[0]}`,
        '?q=one&q=two',
        '?q[]=one',
        '?q[phrase]=one',
        `?q=${'x'.repeat(81)}`,
        '?themeId=walk&themeId=everyday',
        '?themeId[]=walk',
        '?themeId[id]=walk',
        '?themeId=',
        '?themeId=unknown',
        '?themeId=constructor',
      ])
        errorIs(
          await signed.client.request('GET', `/api/account/dictionary${query}`),
          400,
          'VALIDATION_ERROR',
        );
      errorIs(
        await new BrowserClient().request('GET', '/api/account/dictionary?before=invalid'),
        401,
        'ACCOUNT_SESSION_REQUIRED',
      );

      // Insertion ahead of a viewed page must not move the boundary or duplicate older rows.
      await insert(ids[19], signed.accountId, '2026-10-04T12:00:00.123457Z', true);
      assert.equal(
        (await signed.client.request('DELETE', `/api/account/answers/${ids[9]}`)).status,
        204,
      );
      const second = await signed.client.request(
        'GET',
        `/api/account/dictionary?before=${first.body.nextCursor}`,
      );
      assert.equal(second.status, 200);
      assert.deepEqual(
        second.body.entries.map((entry) => entry.id),
        ids.slice(10, 18),
      );
      assert.equal(second.body.nextCursor, null);
      assert.equal(
        second.body.entries.some((entry) =>
          first.body.entries.some((earlier) => earlier.id === entry.id),
        ),
        false,
      );
      assert.equal(second.raw.includes('Чужая сохранённая ситуация'), false);
      assert.deepEqual(
        (await signed.client.request('GET', `/api/account/dictionary?before=${ids[17]}`)).body,
        { entries: [], nextCursor: null },
      );
      const fromTombstone = await signed.client.request(
        'GET',
        `/api/account/dictionary?before=${ids[18]}`,
      );
      assert.equal(fromTombstone.status, 200);
      assert.deepEqual(
        fromTombstone.body.entries.map((entry) => entry.id),
        [ids[19], ...ids.slice(0, 9)],
      );
      const foreignPage = await outsider.client.request('GET', '/api/account/dictionary');
      assert.deepEqual(
        foreignPage.body.entries.map((entry) => entry.id),
        [foreignId],
      );
      assert.equal(foreignPage.body.nextCursor, null);
      const filteredAfterDelete = await search({ q: 'редкая пауза', before: ids[9] });
      assert.deepEqual(
        filteredAfterDelete.body.entries.map((entry) => entry.id),
        ids.slice(10, 18),
      );
      const filteredFromTombstone = await search({ q: 'редкая пауза', before: ids[18] });
      assert.deepEqual(
        filteredFromTombstone.body.entries.map((entry) => entry.id),
        ids.slice(7, 18).filter((id) => id !== ids[9]),
      );
      assert.equal(filteredFromTombstone.body.nextCursor, null);

      // Unknown historical versions are searchable under All, using saved text as fallback.
      await insert(ids[20], signed.accountId, '2026-10-04T12:00:00.123450Z', false);
      const fallbackQuestions = QUESTIONS.map((question, index) =>
        index === 0
          ? {
              ...question,
              context: 'В сохранённом контексте нет цитаты.',
              text: "Старинная реплика «Пауза 77%_O'Brien»",
            }
          : { ...question },
      );
      await pool.query(
        'UPDATE personal_answers SET question_set_version = $2, questions = $3::jsonb WHERE id = $1',
        [ids[20], 'retired-ru-v7', JSON.stringify(fallbackQuestions)],
      );
      const fallback = await search({ q: "77%_O'Brien" });
      assert.deepEqual(
        fallback.body.entries.map((entry) => entry.id),
        [ids[20]],
      );
      assert.deepEqual(fallback.body.entries[0].questions, fallbackQuestions);
      assert.deepEqual(fallback.body.entries[0].answers, ownerAnswers);
      assert.equal(fallback.body.entries[0].questionSetVersion, 'retired-ru-v7');
      for (const themeId of ['everyday', 'walk'])
        assert.deepEqual((await search({ q: "77%_O'Brien", themeId })).body, {
          entries: [],
          nextCursor: null,
        });
      for (const q of ['Пауза 77X_O', 'в сохраненном контексте'])
        assert.deepEqual((await search({ q })).body, { entries: [], nextCursor: null });
    });

    it('deletes the account and all device sessions while keeping the original guest room usable', async () => {
      const signed = await login();
      const completed = await completeRoom(signed.client);
      const saved = await signed.client.save(completed.sessionId);
      assert.equal(saved.status, 200);
      await allowResend(signed.email);
      const otherDevice = await login(new BrowserClient(), signed.email);
      const revokedCredentials = signed.client.clone();
      const guestToken = signed.client.cookies.get('soon_guest_dev');
      errorIs(
        await signed.client.request(
          'DELETE',
          '/api/account',
          { confirmation: 'delete-account' },
          'https://foreign.invalid',
        ),
        403,
        'ORIGIN_NOT_ALLOWED',
      );
      errorIs(
        await signed.client.request('DELETE', '/api/account', { confirmation: 'delete' }),
        400,
        'VALIDATION_ERROR',
      );
      assert.equal(
        (await signed.client.request('DELETE', '/api/account', { confirmation: 'delete-account' }))
          .status,
        204,
      );
      assert.equal(signed.client.cookies.get('soon_guest_dev'), guestToken);
      for (const client of [signed.client, otherDevice.client, revokedCredentials]) {
        assert.deepEqual((await client.request('GET', '/api/account')).body, { account: null });
        errorIs(
          await client.request('GET', '/api/account/answers'),
          401,
          'ACCOUNT_SESSION_REQUIRED',
        );
        errorIs(
          await client.request('GET', '/api/account/dictionary'),
          401,
          'ACCOUNT_SESSION_REQUIRED',
        );
        errorIs(
          await client.request(
            'GET',
            `/api/account/answers/${saved.body.entryId}/history/call_soon?before=invalid`,
          ),
          401,
          'ACCOUNT_SESSION_REQUIRED',
        );
      }
      assert.equal(
        (await pool.query('SELECT id FROM accounts WHERE id = $1', [signed.accountId])).rowCount,
        0,
      );
      assert.equal(
        (
          await pool.query('SELECT id FROM account_sessions WHERE account_id = $1', [
            signed.accountId,
          ])
        ).rowCount,
        0,
      );
      assert.equal(
        (
          await pool.query('SELECT id FROM personal_answers WHERE account_id = $1', [
            signed.accountId,
          ])
        ).rowCount,
        0,
      );
      assert.deepEqual(
        (await signed.client.request('GET', `/api/sessions/${completed.sessionId}`)).body.self
          .answers,
        ownerAnswers,
      );
      assert.equal(
        (await completed.partner.request('GET', `/api/sessions/${completed.sessionId}/results`))
          .status,
        200,
      );
      errorIs(
        await revokedCredentials.request('POST', '/api/auth/verify-code', {
          challengeId: signed.challengeId,
          code: signed.code,
        }),
        400,
        'CODE_INVALID',
      );
    });
  },
);
