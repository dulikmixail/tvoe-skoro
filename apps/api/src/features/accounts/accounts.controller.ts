import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AccountsService } from './accounts.service';
import { ArchiveReadService } from './archive-read.service';
import { AuthService } from '../auth/auth.service';
import { GuestService } from '../guest/guest.service';
import { RateLimiter } from '../../common/http/rate-limiter';
import { APP_CONFIG } from '../../infrastructure/config/config.module';
import type { Config } from '../../infrastructure/config/config';

@Controller('api')
export class AccountsController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(ArchiveReadService) private readonly archive: ArchiveReadService,
    @Inject(GuestService) private readonly guests: GuestService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: Config,
  ) {}
  private async access(request: Request, response: Response) {
    const session = await this.auth.required(request);
    this.limiter.expensive(
      session.account_id,
      this.config.limits.expensivePerIdentityMinute,
      response,
    );
    return session;
  }
  @Get('account')
  async account(@Req() request: Request) {
    return this.auth.state(request);
  }
  @Delete('account')
  @HttpCode(204)
  async deleteAccount(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    await this.accounts.deleteAccount(await this.access(request, response), body);
    this.auth.clearAccountCookies(response);
  }
  @Get('account/answers')
  async answers(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Query() query: unknown,
  ) {
    return this.archive.list(await this.access(request, response), query);
  }
  @Get('account/dictionary')
  async dictionary(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Query() query: unknown,
  ) {
    return this.archive.dictionary(await this.access(request, response), query);
  }
  @Get('account/answers/:id')
  async answer(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    return this.archive.detail(await this.access(request, response), id);
  }
  @Get('account/answers/:entryId/history/:questionId')
  async history(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('entryId') entryId: string,
    @Param('questionId') questionId: string,
    @Query() query: unknown,
  ) {
    return this.archive.history(await this.access(request, response), entryId, questionId, query);
  }
  @Delete('account/answers/:id')
  @HttpCode(204)
  async deleteAnswer(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    await this.accounts.deleteEntry(await this.access(request, response), id);
  }
  @Get('sessions/:id/personal-answers')
  async personalState(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
  ) {
    return this.accounts.state(
      await this.access(request, response),
      id,
      await this.guests.current(request),
    );
  }
  @Post('sessions/:id/personal-answers')
  @HttpCode(200)
  async saveAnswers(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.accounts.save(
      await this.access(request, response),
      id,
      await this.guests.current(request),
      body,
    );
  }
}
