import { randomBytes } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { safeReturnTo } from '../../../../../packages/shared/src';
import { readToken } from '../../common/http/cookie-token';
import { ApiError } from '../../common/http/errors';
import { RateLimiter } from '../../common/http/rate-limiter';
import { requestIp } from '../../common/http/request-ip';
import type { Config } from '../../infrastructure/config/config';
import { APP_CONFIG } from '../../infrastructure/config/config.module';
import { AuthService } from './auth.service';
import { TelegramOidc, telegramFlowCookieName, verifyMiniAppData } from './telegram-auth';

@Controller('api/auth/telegram')
export class TelegramAuthController {
  private readonly oidc: TelegramOidc | null;
  private readonly flowCookie: string;
  private readonly cookieOptions: {
    httpOnly: true;
    secure: boolean;
    sameSite: 'lax';
    path: '/';
  };

  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: Config,
  ) {
    const credentials = config.telegramOidc;
    this.oidc = credentials
      ? new TelegramOidc(
          config.appOrigin,
          credentials.clientId,
          credentials.clientSecret,
          config.authCodeSecret,
        )
      : null;
    this.flowCookie = telegramFlowCookieName(config.development);
    this.cookieOptions = {
      httpOnly: true,
      secure: !config.development,
      sameSite: 'lax',
      path: '/',
    };
  }

  @Get('options')
  options(): { web: boolean } {
    return { web: this.oidc !== null };
  }

  @Get('start')
  start(@Req() request: Request, @Res() response: Response, @Query('returnTo') returnTo: unknown) {
    if (!this.oidc) return response.redirect(303, '/login');
    this.limiter.consume(
      `telegram-start:ip:${requestIp(request, this.config.trustProxy)}`,
      this.config.limits.authRequestPerIpHour,
      3_600_000,
      response,
    );
    const browserProof = randomBytes(32).toString('base64url');
    const target = safeReturnTo(
      typeof returnTo === 'string' && returnTo.length <= 1600 ? returnTo : null,
    );
    const flow = this.oidc.start(browserProof, target);
    response.cookie(this.flowCookie, browserProof, {
      ...this.cookieOptions,
      expires: flow.expiresAt,
    });
    return response.redirect(303, flow.url);
  }

  @Get('callback')
  async callback(
    @Req() request: Request,
    @Res() response: Response,
    @Query('code') code: unknown,
    @Query('state') state: unknown,
  ) {
    this.limitVerification(request, response);
    const browserProof = readToken(request, this.flowCookie);
    const target = this.oidc && browserProof ? this.oidc.returnTo(browserProof, state) : null;
    if (!target || !this.oidc || !browserProof)
      return response.redirect(303, '/login?telegram=failed');
    response.clearCookie(this.flowCookie, this.cookieOptions);
    let userId: string | null = null;
    if (typeof code === 'string' && code.length > 0 && code.length <= 2048) {
      // The upstream error body may contain credentials. Only the outcome reaches the browser.
      userId = await this.oidc.exchange(code, browserProof).catch(() => null);
    }
    if (userId) {
      await this.auth.loginWithTelegram(request, response, userId);
      return response.redirect(303, safeReturnTo(target));
    }
    const params = new URLSearchParams({ telegram: 'failed', returnTo: safeReturnTo(target) });
    return response.redirect(303, `/login?${params}`);
  }

  @Post('mini-app')
  @HttpCode(200)
  async miniApp(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: { initData?: unknown } | null,
  ) {
    this.limitVerification(request, response);
    if (!this.config.telegramBotToken)
      throw new ApiError(503, 'TELEGRAM_UNAVAILABLE', 'Вход через Telegram пока не настроен.');
    const proof = verifyMiniAppData(body?.initData, this.config.telegramBotToken);
    if (!proof)
      throw new ApiError(401, 'TELEGRAM_INVALID', 'Закрой и снова открой приложение в Telegram.');
    return this.auth.loginWithTelegram(request, response, proof.userId, proof);
  }

  private limitVerification(request: Request, response: Response): void {
    this.limiter.consume(
      `telegram-verify:ip:${requestIp(request, this.config.trustProxy)}`,
      this.config.limits.authVerifyPerIpMinute,
      60_000,
      response,
    );
  }
}
