import { ApiError } from './errors';
import type { Response } from 'express';
import { Injectable } from '@nestjs/common';

@Injectable()
export class RateLimiter {
  private readonly buckets = new Map<string, { count: number; resetsAt: number }>();
  private nextSweep = 0;
  expensive(identity: string, limit: number, response: Response): void {
    this.consume(`expensive:identity:${identity}`, limit, 60_000, response);
  }
  consume(key: string, limit: number, intervalMs: number, response: Response): void {
    const now = Date.now();
    if (now >= this.nextSweep) {
      for (const [id, bucket] of this.buckets) if (bucket.resetsAt <= now) this.buckets.delete(id);
      this.nextSweep = now + 60_000;
    }
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetsAt <= now) {
      bucket = { count: 0, resetsAt: now + intervalMs };
      this.buckets.set(key, bucket);
    }
    bucket.count++;
    if (bucket.count > limit) {
      response.setHeader(
        'Retry-After',
        String(Math.max(1, Math.ceil((bucket.resetsAt - now) / 1000))),
      );
      throw new ApiError(
        429,
        'RATE_LIMITED',
        'Слишком много запросов. Подождите немного и повторите.',
      );
    }
  }
}
