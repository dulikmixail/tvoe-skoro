import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RateLimiter } from '../../common/http/rate-limiter';
import { requestIp } from '../../common/http/request-ip';
import type { Config } from '../../infrastructure/config/config';
import { APP_CONFIG } from '../../infrastructure/config/config.module';
import { AuthService } from './auth.service';

@Controller('api/auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: Config,
  ) {}

  @Post('request-code')
  @HttpCode(200)
  async requestCode(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    this.limiter.consume(
      `auth-request:ip:${requestIp(request, this.config.trustProxy)}`,
      this.config.limits.authRequestPerIpHour,
      3_600_000,
      response,
    );
    return this.auth.requestCode(request, response, body);
  }

  @Post('verify-code')
  @HttpCode(200)
  async verifyCode(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    this.limiter.consume(
      `auth-verify:ip:${requestIp(request, this.config.trustProxy)}`,
      this.config.limits.authVerifyPerIpMinute,
      60_000,
      response,
    );
    return this.auth.verifyCode(request, response, body);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(request, response);
  }
}
