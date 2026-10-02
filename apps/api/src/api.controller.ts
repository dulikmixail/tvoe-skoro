import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { GuestService } from './guest.service';
import { RoomsService } from './rooms.service';
import { Database } from './database';
import { RateLimiter } from './rate-limiter';
import { ApiError } from './errors';
import { AuthService } from './auth.service';
import type { RoomIdentity } from './types';

@Controller('api')
export class ApiController {
  constructor(
    @Inject(GuestService) private readonly guests: GuestService,
    @Inject(RoomsService) private readonly rooms: RoomsService,
    @Inject(Database) private readonly database: Database,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}
  private ip(request: Request): string { return request.ip ?? request.socket.remoteAddress ?? 'unknown'; }
  private async identity(request: Request): Promise<RoomIdentity> {
    const [guest, account] = await Promise.all([this.guests.current(request), this.auth.current(request)]);
    if (!guest && !account) throw new ApiError(401, 'GUEST_SESSION_REQUIRED', 'Нужен действующий сеанс этого браузера или вход в аккаунт.');
    return { guest, accountId: account?.account_id ?? null };
  }
  @Post('guest') @HttpCode(204)
  async guest(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.limiter.consume(`guest:ip:${this.ip(request)}`, this.guests.config.limits.guestPerIpMinute, 60_000, response);
    await this.guests.bootstrap(request, response);
  }
  @Post('sessions')
  async create(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const guest = await this.guests.required(request);
    this.limiter.consume(`create:ip:${this.ip(request)}`, this.guests.config.limits.createPerIpHour, 3_600_000, response);
    this.limiter.consume(`create:guest:${guest.id}`, this.guests.config.limits.createPerGuestHour, 3_600_000, response);
    const result = await this.rooms.create(guest);
    this.guests.renewCookie(request, response, result.guestExpiresAt);
    return result.body;
  }
  @Get('invitations/:token')
  async invitation(@Param('token') token: string, @Req() request: Request) {
    const [guest, account] = await Promise.all([this.guests.current(request), this.auth.current(request)]);
    return this.rooms.invitation(token, guest, account?.account_id ?? null);
  }
  @Post('invitations/:token/join') @HttpCode(200)
  async join(@Param('token') token: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.limiter.consume(`join:ip:${this.ip(request)}`, this.guests.config.limits.joinPerIpMinute, 60_000, response);
    const guest = await this.guests.required(request);
    const result = await this.rooms.join(token, guest, (await this.auth.current(request))?.account_id ?? null);
    this.guests.renewCookie(request, response, result.guestExpiresAt);
    return result.body;
  }
  @Get('sessions/:id')
  async status(@Param('id') id: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const identity = await this.identity(request);
    this.limiter.consume(`status:identity:${identity.guest?.id ?? identity.accountId}`, this.guests.config.limits.statusPerGuestMinute, 60_000, response);
    return this.rooms.status(id, identity);
  }
  @Post('sessions/:id/submit') @HttpCode(200)
  async submit(@Param('id') id: string, @Req() request: Request, @Body() body: unknown) {
    return this.rooms.submit(id, await this.identity(request), body);
  }
  @Get('sessions/:id/results')
  async results(@Param('id') id: string, @Req() request: Request) {
    return this.rooms.results(id, await this.identity(request));
  }
  @Get('health')
  async health() {
    try { await this.database.pool.query('SELECT 1'); return { status: 'ok' }; }
    catch { throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Сервис временно недоступен.'); }
  }
}
