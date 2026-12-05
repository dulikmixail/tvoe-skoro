import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { NextFunction, Request, Response } from 'express';
import { existsSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import type { Config } from '../../infrastructure/config/config';
import { securityMiddleware } from './security.middleware';
import {
  applicationHtml,
  contentSecurityPolicy,
  staticAssetCache,
} from './content-security-policy';
import { RateLimiter } from './rate-limiter';
import { requestRateLimitMiddleware } from './request-rate-limit.middleware';

export function configureHttp(app: NestExpressApplication, config: Config): void {
  app.set('trust proxy', config.trustProxy === 'northflank' ? false : config.trustProxy);
  app.set('case sensitive routing', true);
  app.disable('x-powered-by');
  // Origin checks must precede body parsing, including malformed/oversized requests.
  app.use(securityMiddleware(config));
  app.use(requestRateLimitMiddleware(config, app.get(RateLimiter)));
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
    const indexTemplate = readFileSync(resolve(staticDirectory, 'index.html'), 'utf8');
    const miniAppTemplate = config.telegramBotToken
      ? indexTemplate.replace(
          '<head>',
          '<head><script src="https://telegram.org/js/telegram-web-app.js?65"></script>',
        )
      : indexTemplate;
    // Register before Nest's not-found handler and let all API paths pass through.
    app.use((request: Request, response: Response, next: NextFunction) => {
      if (
        ['GET', 'HEAD'].includes(request.method) &&
        !request.path.toLowerCase().startsWith('/api') &&
        (request.path === '/index.html' || !request.path.includes('.'))
      ) {
        const nonce = randomBytes(24).toString('base64');
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Content-Security-Policy', contentSecurityPolicy(nonce));
        const template = request.path === '/mini-app' ? miniAppTemplate : indexTemplate;
        response.type('html').send(applicationHtml(template, nonce));
      } else next();
    });
    app.use(
      express.static(staticDirectory, {
        index: false,
        setHeaders: (response, filename) => {
          response.setHeader('Cache-Control', staticAssetCache(filename));
        },
      }),
    );
  }
}
