import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ApiExceptionFilter } from './api-exception.filter';
import { RateLimiter } from './rate-limiter';

@Module({
  providers: [RateLimiter, { provide: APP_FILTER, useClass: ApiExceptionFilter }],
  exports: [RateLimiter],
})
export class HttpModule {}
