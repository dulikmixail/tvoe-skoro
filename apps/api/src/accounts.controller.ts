import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AccountsService } from './accounts.service';
import { AuthService } from './auth.service';
import { GuestService } from './guest.service';
import { RateLimiter } from './rate-limiter';

@Controller('api')
export class AccountsController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(GuestService) private readonly guests: GuestService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}
  private ip(request: Request): string { return request.ip ?? request.socket.remoteAddress ?? 'unknown'; }
  @Get('account')
  async account(@Req() request: Request) { return this.auth.state(request); }
  @Post('auth/request-code') @HttpCode(200)
  async requestCode(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    this.limiter.consume(`auth-request:ip:${this.ip(request)}`, this.auth.config.limits.authRequestPerIpHour, 3_600_000, response);
    return this.auth.requestCode(request, response, body);
  }
  @Post('auth/verify-code') @HttpCode(200)
  async verifyCode(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    this.limiter.consume(`auth-verify:ip:${this.ip(request)}`, this.auth.config.limits.authVerifyPerIpMinute, 60_000, response);
    return this.auth.verifyCode(request, response, body);
  }
  @Post('auth/logout') @HttpCode(204)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) { await this.auth.logout(request, response); }
  @Delete('account') @HttpCode(204)
  async deleteAccount(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    await this.accounts.deleteAccount(await this.auth.required(request), body);
    this.auth.clearAccountCookies(response);
  }
  @Get('account/answers')
  async answers(@Req() request: Request) { return this.accounts.list(await this.auth.required(request)); }
  @Get('account/answers/:id')
  async answer(@Req() request: Request, @Param('id') id: string) { return this.accounts.detail(await this.auth.required(request), id); }
  @Delete('account/answers/:id') @HttpCode(204)
  async deleteAnswer(@Req() request: Request, @Param('id') id: string) { await this.accounts.deleteEntry(await this.auth.required(request), id); }
  @Get('sessions/:id/personal-answers')
  async personalState(@Req() request: Request, @Param('id') id: string) {
    return this.accounts.state(await this.auth.required(request), id, await this.guests.current(request));
  }
  @Post('sessions/:id/personal-answers') @HttpCode(200)
  async saveAnswers(@Req() request: Request, @Param('id') id: string, @Body() body: unknown) {
    return this.accounts.save(await this.auth.required(request), id, await this.guests.current(request), body);
  }
}
