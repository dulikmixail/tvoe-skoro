import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { NextFunction, Request, Response } from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Config } from '../../infrastructure/config/config';
import { securityMiddleware } from './security.middleware';

export function configureHttp(app: NestExpressApplication, config: Config): void {
  app.set('trust proxy', config.trustProxy);
  app.set('case sensitive routing', true);
  app.disable('x-powered-by');
  // Origin checks must precede body parsing, including malformed/oversized requests.
  app.use(securityMiddleware(config));
  app.use(express.json({ limit: '16kb', strict: true }));
  app.use((error: { type?: string }, _request: Request, response: Response, next: NextFunction) => {
    if (error?.type === 'entity.too.large') {
      response.status(413).json({
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Запрос слишком большой. Максимальный размер — 16 КБ.',
      });
      return;
    }
    if (error?.type === 'entity.parse.failed') {
      response.status(400).json({
        code: 'VALIDATION_ERROR',
        message: 'Некорректный JSON.',
        fieldErrors: { body: 'Не удалось прочитать данные запроса.' },
      });
      return;
    }
    next(error);
  });
  const staticDirectory = resolve(config.staticDirectory);
  if (existsSync(resolve(staticDirectory, 'index.html'))) {
    app.use(express.static(staticDirectory, { index: false }));
    // Register before Nest's not-found handler and let all API paths pass through.
    app.use((request: Request, response: Response, next: NextFunction) => {
      if (
        request.method === 'GET' &&
        !request.path.toLowerCase().startsWith('/api') &&
        !request.path.includes('.')
      ) {
        response.setHeader('Cache-Control', 'no-cache');
        response.sendFile(resolve(staticDirectory, 'index.html'));
      } else next();
    });
  }
}
