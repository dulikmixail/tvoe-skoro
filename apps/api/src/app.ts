import 'reflect-metadata';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import express, { NextFunction, Request, Response } from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ValidationError } from '../../../packages/shared/src/index';
import { ApiController } from './api.controller';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { AuthService } from './auth.service';
import { EmailService } from './email.service';
import { CleanupService } from './cleanup.service';
import { Config, loadConfig } from './config';
import { Database } from './database';
import { GuestService } from './guest.service';
import { RateLimiter } from './rate-limiter';
import { RoomsService } from './rooms.service';

@Catch()
class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof ValidationError) {
      response.status(400).json({ code: exception.code, message: exception.message, fieldErrors: exception.fieldErrors });
      return;
    }
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      if (typeof body === 'object' && body && 'code' in body) {
        response.status(exception.getStatus()).json(body);
        return;
      }
      const status = exception.getStatus();
      response.status(status).json({ code: status === 404 ? 'NOT_FOUND' : 'REQUEST_ERROR', message: status === 404 ? 'Страница не найдена.' : 'Не удалось обработать запрос.' });
      return;
    }
    // Never expose database messages, request URLs, cookies or submitted answers.
    response.status(500).json({ code: 'INTERNAL_ERROR', message: 'Не удалось выполнить запрос. Попробуйте ещё раз.' });
  }
}
export interface AppOptions { config?: Partial<Config> }
export async function createApp(options: AppOptions = {}): Promise<NestExpressApplication> {
  const config = loadConfig(options.config);
  @Module({
    controllers: [ApiController, AccountsController],
    providers: [
      { provide: Database, useFactory: () => new Database(config) },
      { provide: GuestService, useFactory: (database: Database) => new GuestService(database, config), inject: [Database] },
      { provide: EmailService, useFactory: () => new EmailService(config) },
      { provide: AuthService, useFactory: (database: Database, email: EmailService) => new AuthService(database, config, email), inject: [Database, EmailService] },
      { provide: AccountsService, useFactory: (database: Database) => new AccountsService(database), inject: [Database] },
      { provide: RoomsService, useFactory: (database: Database, guests: GuestService) => new RoomsService(database, guests, config), inject: [Database, GuestService] },
      { provide: CleanupService, useFactory: (database: Database) => new CleanupService(database, config), inject: [Database] },
      { provide: RateLimiter, useFactory: () => new RateLimiter() },
    ],
  })
  class AppModule {}
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, logger: false });
  app.set('trust proxy', config.trustProxy);
  app.set('case sensitive routing', true);
  app.disable('x-powered-by');
  app.use((request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    if (!config.development) response.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const requestPath = request.path.toLowerCase();
    if (requestPath === '/api' || requestPath.startsWith('/api/')) {
      response.setHeader('Cache-Control', 'no-store');
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && request.headers.origin !== config.appOrigin) {
        response.status(403).json({ code: 'ORIGIN_NOT_ALLOWED', message: 'Запрос разрешён только со страницы приложения.' });
        return;
      }
    }
    next();
  });
  app.use(express.json({ limit: '16kb', strict: true }));
  app.use((error: { type?: string }, _request: Request, response: Response, next: NextFunction) => {
    if (error?.type === 'entity.too.large') {
      response.status(413).json({ code: 'PAYLOAD_TOO_LARGE', message: 'Запрос слишком большой. Максимальный размер — 16 КБ.' });
      return;
    }
    if (error?.type === 'entity.parse.failed') {
      response.status(400).json({ code: 'VALIDATION_ERROR', message: 'Некорректный JSON.', fieldErrors: { body: 'Не удалось прочитать данные запроса.' } });
      return;
    }
    next(error);
  });
  app.useGlobalFilters(new ApiExceptionFilter());
  const staticDirectory = resolve(config.staticDirectory);
  if (existsSync(resolve(staticDirectory, 'index.html'))) {
    app.use(express.static(staticDirectory, { index: false }));
    // Register before Nest's not-found handler and let all API paths pass through.
    app.use((request: Request, response: Response, next: NextFunction) => {
      if (request.method === 'GET' && !request.path.toLowerCase().startsWith('/api') && !request.path.includes('.')) {
        response.setHeader('Cache-Control', 'no-cache');
        response.sendFile(resolve(staticDirectory, 'index.html'));
      } else next();
    });
  }
  await app.init();
  return app;
}
