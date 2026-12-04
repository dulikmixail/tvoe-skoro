import { Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RateLimiter } from '../../common/http/rate-limiter';
import { requestIp } from '../../common/http/request-ip';
import type { Config } from '../../infrastructure/config/config';
import { APP_CONFIG } from '../../infrastructure/config/config.module';
import { GuestService } from './guest.service';

@Controller('api')
export class GuestController {
  constructor(
    @Inject(GuestService) private readonly guests: GuestService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: Config,
  ) {}

  @Post('guest')
  @HttpCode(204)
  async guest(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    this.limiter.consume(
      `guest:ip:${requestIp(request, this.config.trustProxy)}`,
      this.config.limits.guestPerIpMinute,
      60_000,
      response,
    );
    await this.guests.bootstrap(request, response);
  }
}
