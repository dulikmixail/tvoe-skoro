import type { RequestHandler } from 'express';
import type { Config } from '../../infrastructure/config/config';
import { ApiError } from './errors';
import { RateLimiter } from './rate-limiter';
import { requestIp } from './request-ip';

/** Bound unauthenticated database work before cookies or payloads are processed. */
export function requestRateLimitMiddleware(config: Config, limiter: RateLimiter): RequestHandler {
  return (request, response, next) => {
    const path = request.path.toLowerCase();
    if (path !== '/api' && !path.startsWith('/api/')) return next();
    try {
      limiter.consume(
        `api:ip:${requestIp(request, config.trustProxy)}`,
        config.limits.apiPerIpMinute,
        60_000,
        response,
      );
      next();
    } catch (error) {
      if (error instanceof ApiError) response.status(error.getStatus()).json(error.getResponse());
      else next(error);
    }
  };
}
