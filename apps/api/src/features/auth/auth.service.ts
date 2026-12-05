import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { Inject, Injectable } from '@nestjs/common';
import type { Account, AccountState, EmailChallenge } from '../../../../../packages/shared/src';
import { validateCodeRequest, validateEmailRequest } from '../../../../../packages/shared/src';
import type { Config } from '../../infrastructure/config/config';
import { APP_CONFIG } from '../../infrastructure/config/config.module';
import { readToken } from '../../common/http/cookie-token';
import { Database } from '../../infrastructure/database/database';
import { EmailService } from '../../infrastructure/email/email.service';
import { ApiError } from '../../common/http/errors';
import type { AccountRow, AuthSession } from './auth.types';
import { telegramFlowCookieName } from './telegram-auth';

interface ChallengeRow {
  id: string;
  email: string;
  browser_hash: string;
  code_hash: string;
  created_at: Date;
  expires_at: Date;
  attempts: number;
  delivered_at: Date | null;
  consumed_at: Date | null;
  revoked_at: Date | null;
  verified_session_id: string | null;
  receipt_expires_at: Date | null;
}
const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
const publicAccount = (value: Pick<AccountRow, 'id' | 'email'>): Account => ({
  id: value.id,
  email: value.email,
});

@Injectable()
export class AuthService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: Config,
    @Inject(EmailService) private readonly email: EmailService,
  ) {}
  private signed(domain: string, ...values: string[]): string {
    return createHmac('sha256', this.config.authCodeSecret)
      .update([domain, ...values].join('\0'))
      .digest('hex');
  }
  private sessionToken(challengeId: string, proof: string): string {
    // The random 256-bit browser proof and server secret derive one opaque token
    // for a bounded verification retry, without persisting the token itself.
    return Buffer.from(this.signed('account-session', challengeId, proof), 'hex').toString(
      'base64url',
    );
  }
  private cookie(response: Response, name: string, value: string, expires: Date): void {
    response.cookie(name, value, {
      httpOnly: true,
      secure: !this.config.development,
      sameSite: 'lax',
      path: '/',
      expires,
    });
  }
  private clearCookies(response: Response): void {
    const options = {
      httpOnly: true,
      secure: !this.config.development,
      sameSite: 'lax' as const,
      path: '/',
    };
    response.clearCookie(this.config.accountCookieName, options);
    response.clearCookie(this.config.authCookieName, options);
    response.clearCookie(telegramFlowCookieName(this.config.development), options);
  }
  async current(
    request: Request,
  ): Promise<(AuthSession & { telegram_user_id: string | null }) | null> {
    const token = readToken(request, this.config.accountCookieName);
    if (!token) return null;
    return (
      (
        await this.database.pool.query<AuthSession & { telegram_user_id: string | null }>(
          'SELECT s.id, s.account_id, s.expires_at, a.email, a.telegram_user_id::text FROM account_sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = $1 AND s.expires_at > now()',
          [hash(token)],
        )
      ).rows[0] ?? null
    );
  }
  async required(request: Request): Promise<AuthSession> {
    const session = await this.current(request);
    if (!session)
      throw new ApiError(
        401,
        'ACCOUNT_SESSION_REQUIRED',
        'Войди в аккаунт, чтобы открыть личные ответы.',
      );
    return session;
  }
  async state(request: Request): Promise<AccountState> {
    const session = await this.current(request);
    return { account: session ? { id: session.account_id, email: session.email } : null };
  }
  private async createSession(
    client: PoolClient,
    accountId: string,
    token: string,
    priorToken: string | null,
  ): Promise<{ id: string; expires_at: Date }> {
    // Rotate only the account session; the original guest proof remains intact.
    if (priorToken)
      await client.query('DELETE FROM account_sessions WHERE token_hash = $1', [hash(priorToken)]);
    return (
      await client.query<{ id: string; expires_at: Date }>(
        "INSERT INTO account_sessions (id, account_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '30 days') RETURNING id, expires_at",
        [randomUUID(), accountId, hash(token)],
      )
    ).rows[0];
  }
  async loginWithTelegram(
    request: Request,
    response: Response,
    userId: string,
    proof?: { proofHash: string; expiresAt: Date },
  ): Promise<AccountState> {
    const token = randomBytes(32).toString('base64url');
    const priorToken = readToken(request, this.config.accountCookieName);
    const result = await this.database.transaction(async (client) => {
      if (proof) {
        const inserted = await client.query(
          'INSERT INTO telegram_login_proofs (proof_hash, expires_at) SELECT $1, $2::timestamptz WHERE $2::timestamptz > now() ON CONFLICT DO NOTHING',
          [proof.proofHash, proof.expiresAt],
        );
        if (!inserted.rowCount) return null;
      }
      const { rows } = await client.query<AccountRow>(
        'INSERT INTO accounts (id, telegram_user_id) VALUES ($1, $2) ON CONFLICT (telegram_user_id) DO UPDATE SET telegram_user_id = EXCLUDED.telegram_user_id RETURNING id, email, created_at',
        [randomUUID(), userId],
      );
      const account = rows[0];
      const session = await this.createSession(client, account.id, token, priorToken);
      return { account: publicAccount(account), expiresAt: session.expires_at };
    });
    if (!result) {
      const session = await this.current(request);
      if (session?.telegram_user_id === userId)
        return { account: { id: session.account_id, email: session.email } };
      throw new ApiError(401, 'TELEGRAM_INVALID', 'Закрой и снова открой приложение в Telegram.');
    }
    this.cookie(response, this.config.accountCookieName, token, result.expiresAt);
    return { account: result.account };
  }
  async requestCode(request: Request, response: Response, body: unknown): Promise<EmailChallenge> {
    const { email } = validateEmailRequest(body);
    if (!this.email.available())
      throw new ApiError(
        503,
        'EMAIL_UNAVAILABLE',
        'Отправка писем пока не настроена. Попробуй позже.',
      );
    const proof =
      readToken(request, this.config.authCookieName) ?? randomBytes(32).toString('base64url');
    const id = randomUUID();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const challenge = await this.database.transaction(async (client) => {
      // The durable email limit survives process restarts and concurrent tabs.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 726301911))', [
        `auth-browser:${hash(proof)}`,
      ]);
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 726301911))', [
        `auth-email:${email}`,
      ]);
      const recent = (
        await client.query<{ created_at: Date }>(
          "SELECT created_at FROM email_challenges WHERE email = $1 AND created_at > now() - interval '1 hour' ORDER BY created_at DESC",
          [email],
        )
      ).rows;
      const sinceLast = recent[0]
        ? Math.max(0, 60_000 - (Date.now() - recent[0].created_at.getTime()))
        : 0;
      const hourlyWait =
        recent.length >= 5
          ? Math.max(1, 3_600_000 - (Date.now() - recent[recent.length - 1].created_at.getTime()))
          : 0;
      if (sinceLast || hourlyWait) {
        response.setHeader(
          'Retry-After',
          String(Math.max(1, Math.ceil(Math.max(sinceLast, hourlyWait) / 1000))),
        );
        throw new ApiError(
          429,
          'RATE_LIMITED',
          'Новый код пока нельзя запросить. Подожди немного.',
        );
      }
      await client.query(
        // Another browser requesting this email must not invalidate a code
        // already delivered to its owner. The shared email quota still applies.
        'UPDATE email_challenges SET revoked_at = now() WHERE browser_hash = $1 AND revoked_at IS NULL',
        [hash(proof)],
      );
      return (
        await client.query<ChallengeRow>(
          "INSERT INTO email_challenges (id, email, browser_hash, code_hash, expires_at) VALUES ($1, $2, $3, $4, now() + interval '10 minutes') RETURNING *",
          [id, email, hash(proof), this.signed('email-code', id, code)],
        )
      ).rows[0];
    });
    try {
      await this.email.sendCode(email, code);
      const delivered = await this.database.pool.query(
        'UPDATE email_challenges SET delivered_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING id',
        [id],
      );
      if (!delivered.rowCount)
        throw new ApiError(
          503,
          'EMAIL_UNAVAILABLE',
          'Не удалось отправить действующий код. Попробуй позже.',
        );
    } catch (error) {
      await this.database.pool.query(
        'UPDATE email_challenges SET revoked_at = now() WHERE id = $1',
        [id],
      );
      throw error;
    }
    this.cookie(response, this.config.authCookieName, proof, new Date(Date.now() + 3_600_000));
    return {
      challengeId: id,
      expiresAt: challenge.expires_at.toISOString(),
      resendAt: new Date(challenge.created_at.getTime() + 60_000).toISOString(),
    };
  }
  async verifyCode(request: Request, response: Response, body: unknown): Promise<AccountState> {
    const { challengeId, code } = validateCodeRequest(body);
    const proof = readToken(request, this.config.authCookieName);
    if (!proof) return this.invalidCode();
    const priorToken = readToken(request, this.config.accountCookieName);
    const email = (
      await this.database.pool.query<{ email: string }>(
        'SELECT email FROM email_challenges WHERE id = $1',
        [challengeId],
      )
    ).rows[0]?.email;
    if (!email) return this.invalidCode();
    const result = await this.database.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 726301911))', [
        `auth-browser:${hash(proof)}`,
      ]);
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 726301911))', [
        `auth-email:${email}`,
      ]);
      const challenge = (
        await client.query<ChallengeRow>(
          'SELECT * FROM email_challenges WHERE id = $1 FOR UPDATE',
          [challengeId],
        )
      ).rows[0];
      if (
        !challenge ||
        challenge.browser_hash !== hash(proof) ||
        challenge.revoked_at ||
        !challenge.delivered_at
      )
        return null;
      const candidate = this.signed('email-code', challengeId, code);
      const matches = timingSafeEqual(
        Buffer.from(candidate, 'hex'),
        Buffer.from(challenge.code_hash, 'hex'),
      );
      if (challenge.consumed_at) {
        if (
          !matches ||
          !challenge.receipt_expires_at ||
          challenge.receipt_expires_at.getTime() <= Date.now()
        )
          return null;
        const session = (
          await client.query<AuthSession>(
            'SELECT s.id, s.account_id, s.expires_at, a.email FROM account_sessions s JOIN accounts a ON a.id = s.account_id WHERE s.id = $1 AND s.expires_at > now()',
            [challenge.verified_session_id],
          )
        ).rows[0];
        return session
          ? {
              account: { id: session.account_id, email: session.email },
              token: this.sessionToken(challengeId, proof),
              expiresAt: session.expires_at,
            }
          : null;
      }
      if (challenge.expires_at.getTime() <= Date.now() || challenge.attempts >= 5) return null;
      await client.query('UPDATE email_challenges SET attempts = attempts + 1 WHERE id = $1', [
        challengeId,
      ]);
      if (!matches) return null;
      const account = (
        await client.query<AccountRow>(
          'INSERT INTO accounts (id, email) VALUES ($1, $2) ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING *',
          [randomUUID(), challenge.email],
        )
      ).rows[0];
      const token = this.sessionToken(challengeId, proof);
      const session = await this.createSession(client, account.id, token, priorToken);
      await client.query(
        "UPDATE email_challenges SET consumed_at = now(), verified_session_id = $2, receipt_expires_at = now() + interval '2 minutes' WHERE id = $1",
        [challengeId, session.id],
      );
      return { account: publicAccount(account), token, expiresAt: session.expires_at };
    });
    if (!result) return this.invalidCode();
    this.cookie(response, this.config.accountCookieName, result.token, result.expiresAt);
    return { account: result.account };
  }
  private invalidCode(): never {
    throw new ApiError(
      400,
      'CODE_INVALID',
      'Код не подошёл или истёк. Проверь его или запроси новый.',
    );
  }
  async logout(request: Request, response: Response): Promise<void> {
    const token = readToken(request, this.config.accountCookieName);
    const proof = readToken(request, this.config.authCookieName);
    await this.database.transaction(async (client) => {
      if (proof)
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 726301911))', [
          `auth-browser:${hash(proof)}`,
        ]);
      if (token)
        await client.query('DELETE FROM account_sessions WHERE token_hash = $1', [hash(token)]);
      if (proof) {
        await client.query(
          'DELETE FROM account_sessions WHERE id IN (SELECT verified_session_id FROM email_challenges WHERE browser_hash = $1)',
          [hash(proof)],
        );
        await client.query(
          'UPDATE email_challenges SET revoked_at = now() WHERE browser_hash = $1 AND revoked_at IS NULL',
          [hash(proof)],
        );
      }
    });
    this.clearCookies(response);
  }
  clearAccountCookies(response: Response): void {
    this.clearCookies(response);
  }
}
