import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { GuestService } from '../guest/guest.service';
import { RoomsService } from './rooms.service';
import { RateLimiter } from '../../common/http/rate-limiter';
import { ApiError } from '../../common/http/errors';
import { requestIp } from '../../common/http/request-ip';
import type { Config } from '../../infrastructure/config/config';
import { APP_CONFIG } from '../../infrastructure/config/config.module';
import { AuthService } from '../auth/auth.service';
import type { RoomIdentity } from './rooms.types';

@Controller('api')
export class RoomsController {
  constructor(
    @Inject(GuestService) private readonly guests: GuestService,
    @Inject(RoomsService) private readonly rooms: RoomsService,
    @Inject(APP_CONFIG) private readonly config: Config,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}
  private async identity(request: Request): Promise<RoomIdentity> {
    const [guest, account] = await Promise.all([
      this.guests.current(request),
      this.auth.current(request),
    ]);
    if (!guest && !account)
      throw new ApiError(
        401,
        'GUEST_SESSION_REQUIRED',
        'Нужен действующий сеанс этого браузера или вход в аккаунт.',
      );
    return { guest, accountId: account?.account_id ?? null };
  }
  @Post('sessions')
  async create(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const guest = await this.guests.required(request);
    this.limiter.consume(
      `create:ip:${requestIp(request, this.config.trustProxy)}`,
      this.config.limits.createPerIpHour,
      3_600_000,
      response,
    );
    this.limiter.consume(
      `create:guest:${guest.id}`,
      this.config.limits.createPerGuestHour,
      3_600_000,
      response,
    );
    const result = await this.rooms.create(guest, body);
    this.guests.renewCookie(request, response, result.guestExpiresAt);
    return result.body;
  }
  @Get('invitations/:token')
  async invitation(@Param('token') token: string, @Req() request: Request) {
    const [guest, account] = await Promise.all([
      this.guests.current(request),
      this.auth.current(request),
    ]);
    return this.rooms.invitation(token, guest, account?.account_id ?? null);
  }
  @Post('invitations/:token/join')
  @HttpCode(200)
  async join(
    @Param('token') token: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.limiter.consume(
      `join:ip:${requestIp(request, this.config.trustProxy)}`,
      this.config.limits.joinPerIpMinute,
      60_000,
      response,
    );
    const guest = await this.guests.required(request);
    const result = await this.rooms.join(
      token,
      guest,
      (await this.auth.current(request))?.account_id ?? null,
    );
    this.guests.renewCookie(request, response, result.guestExpiresAt);
    return result.body;
  }
  @Get('sessions/:id')
  async status(
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const identity = await this.identity(request);
    this.limiter.consume(
      `status:identity:${identity.accountId ?? identity.guest!.id}`,
      this.config.limits.statusPerGuestMinute,
      60_000,
      response,
    );
    return this.rooms.status(id, identity);
  }
  @Post('sessions/:id/submit')
  @HttpCode(200)
  async submit(
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const identity = await this.identity(request);
    this.limiter.expensive(
      identity.accountId ?? identity.guest!.id,
      this.config.limits.expensivePerIdentityMinute,
      response,
    );
    return this.rooms.submit(id, identity, body);
  }
  @Get('sessions/:id/results')
  async results(
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const identity = await this.identity(request);
    this.limiter.expensive(
      identity.accountId ?? identity.guest!.id,
      this.config.limits.expensivePerIdentityMinute,
      response,
    );
    return this.rooms.results(id, identity);
  }
}
