import type { RequestHandler } from 'express';
import type { Config } from '../../infrastructure/config/config';
import { contentSecurityPolicy } from './content-security-policy';

export function securityMiddleware(config: Config): RequestHandler {
  return (request, response, next) => {
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', contentSecurityPolicy());
    if (!config.development) response.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const requestPath = request.path.toLowerCase();
    if (requestPath === '/api' || requestPath.startsWith('/api/')) {
      response.setHeader('Cache-Control', 'no-store');
      if (
        !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
        request.headers.origin !== config.appOrigin
      ) {
        response.status(403).json({
          code: 'ORIGIN_NOT_ALLOWED',
          message: 'Запрос разрешён только со страницы приложения.',
        });
        return;
      }
    }
    next();
  };
}
