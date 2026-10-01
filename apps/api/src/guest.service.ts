import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { ApiError } from './errors';
import { Database } from './database';
import type { Config } from './config';
import type { GuestRow } from './types';

export class GuestService {
  constructor(readonly database: Database, readonly config: Config) {}
  private token(request: Request): string | null {
    const cookies = request.headers.cookie?.split(';') ?? [];
    const matches = cookies.map(cookie => cookie.trim()).filter(cookie => cookie.startsWith(`${this.config.cookieName}=`));
    if (matches.length !== 1) return null;
    const token = matches[0].slice(this.config.cookieName.length + 1);
    return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  }
  async current(request: Request): Promise<GuestRow | null> {
    const token = this.token(request);
    if (!token) return null;
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const result = await this.database.pool.query<GuestRow>('SELECT * FROM guests WHERE token_hash = $1 AND expires_at > now()', [tokenHash]);
    return result.rows[0] ?? null;
  }
  async required(request: Request): Promise<GuestRow> {
    const guest = await this.current(request);
    if (!guest) throw new ApiError(401, 'GUEST_SESSION_REQUIRED', 'Нужен действующий сеанс этого браузера.');
    return guest;
  }
  async bootstrap(request: Request, response: Response): Promise<void> {
    const existing = await this.current(request);
    if (existing) {
      this.setCookie(response, this.token(request)!, existing.expires_at);
      return;
    }
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + this.config.guestLifetimeDays * 86_400_000);
    await this.database.pool.query('INSERT INTO guests (id, token_hash, expires_at) VALUES ($1, $2, $3)', [randomUUID(), tokenHash, expiresAt]);
    this.setCookie(response, token, expiresAt);
  }
  async renew(client: PoolClient, guest: GuestRow): Promise<Date> {
    const result = await client.query<{ expires_at: Date }>(
      "UPDATE guests SET expires_at = now() + ($2::double precision * interval '1 day') WHERE id = $1 AND expires_at > now() RETURNING expires_at", [guest.id, this.config.guestLifetimeDays],
    );
    if (!result.rows[0]) throw new ApiError(401, 'GUEST_SESSION_REQUIRED', 'Нужен действующий сеанс этого браузера.');
    return result.rows[0].expires_at;
  }
  renewCookie(request: Request, response: Response, expiresAt: Date): void {
    this.setCookie(response, this.token(request)!, expiresAt);
  }
  private setCookie(response: Response, token: string, expiresAt: Date): void {
    response.cookie(this.config.cookieName, token, {
      httpOnly: true, secure: !this.config.development, sameSite: 'lax', path: '/', expires: expiresAt,
    });
  }
}
