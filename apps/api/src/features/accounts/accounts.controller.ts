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
import { AuthService } from '../auth/auth.service';
import { GuestService } from '../guest/guest.service';

@Controller('api')
export class AccountsController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(GuestService) private readonly guests: GuestService,
  ) {}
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
    await this.accounts.deleteAccount(await this.auth.required(request), body);
    this.auth.clearAccountCookies(response);
  }
  @Get('account/answers')
  async answers(@Req() request: Request) {
    return this.accounts.list(await this.auth.required(request));
  }
  @Get('account/dictionary')
  async dictionary(@Req() request: Request, @Query() query: unknown) {
    return this.accounts.dictionary(await this.auth.required(request), query);
  }
  @Get('account/answers/:id')
  async answer(@Req() request: Request, @Param('id') id: string) {
    return this.accounts.detail(await this.auth.required(request), id);
  }
  @Get('account/answers/:entryId/history/:questionId')
  async history(
    @Req() request: Request,
    @Param('entryId') entryId: string,
    @Param('questionId') questionId: string,
    @Query() query: unknown,
  ) {
    return this.accounts.history(await this.auth.required(request), entryId, questionId, query);
  }
  @Delete('account/answers/:id')
  @HttpCode(204)
  async deleteAnswer(@Req() request: Request, @Param('id') id: string) {
    await this.accounts.deleteEntry(await this.auth.required(request), id);
  }
  @Get('sessions/:id/personal-answers')
  async personalState(@Req() request: Request, @Param('id') id: string) {
    return this.accounts.state(
      await this.auth.required(request),
      id,
      await this.guests.current(request),
    );
  }
  @Post('sessions/:id/personal-answers')
  @HttpCode(200)
  async saveAnswers(@Req() request: Request, @Param('id') id: string, @Body() body: unknown) {
    return this.accounts.save(
      await this.auth.required(request),
      id,
      await this.guests.current(request),
      body,
    );
  }
}
