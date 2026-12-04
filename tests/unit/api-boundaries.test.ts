import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ArgumentsHost } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { ApiExceptionFilter } from '../../apps/api/src/common/http/api-exception.filter';
import { ApiError } from '../../apps/api/src/common/http/errors';
import { RateLimiter } from '../../apps/api/src/common/http/rate-limiter';
import { requestIp } from '../../apps/api/src/common/http/request-ip';
import { requestRateLimitMiddleware } from '../../apps/api/src/common/http/request-rate-limit.middleware';
import { loadConfig } from '../../apps/api/src/infrastructure/config/config';
import { Database } from '../../apps/api/src/infrastructure/database/database';

function config() {
  return loadConfig({
    databaseUrl: 'postgresql://unused:unused@localhost/soon_test',
    development: true,
    appOrigin: 'http://localhost:4200',
    cleanupEnabled: false,
    smtp: { host: '', port: 587, secure: false, requireTLS: false, user: '', pass: '', from: '' },
  });
}

function reply() {
  const headers = new Map<string, string>();
  let status = 200;
  let body: unknown;
  const response = {
    setHeader: (name: string, value: string) => headers.set(name, value),
    status: (value: number) => {
      status = value;
      return response;
    },
    json: (value: unknown) => {
      body = value;
      return response;
    },
  } as unknown as Response;
  return { response, headers, status: () => status, body: () => body };
}

describe('API admission before authentication and database work', () => {
  it('uses a single valid client address only with the Northflank public ingress setting', () => {
    const request = {
      ip: '192.0.2.1',
      headers: { 'x-envoy-external-address': '2001:db8::1', 'x-forwarded-for': '203.0.113.1' },
    } as unknown as Request;
    assert.equal(requestIp(request, false), '192.0.2.1');
    assert.equal(requestIp(request, ['192.0.2.1/32']), '192.0.2.1');
    assert.equal(requestIp(request, 'northflank'), '2001:db8::1');
    request.headers['x-envoy-external-address'] = '203.0.113.1, 2001:db8::1';
    assert.equal(requestIp(request, 'northflank'), '192.0.2.1');
    delete request.headers['x-envoy-external-address'];
    assert.equal(requestIp(request, 'northflank'), '192.0.2.1');
  });

  it('limits unknown API calls by IP, skips static pages and returns JSON with Retry-After', () => {
    const settings = config();
    settings.limits.apiPerIpMinute = 1;
    const guard = requestRateLimitMiddleware(settings, new RateLimiter());
    let admitted = 0;
    const request = { path: '/api/invitations/' + 'x'.repeat(43), ip: '192.0.2.1' } as Request;
    const first = reply();
    guard(request, first.response, () => admitted++);
    assert.equal(admitted, 1);
    const second = reply();
    guard(request, second.response, () => admitted++);
    assert.equal(admitted, 1, 'Rejected work must never reach the next middleware or database');
    assert.equal(second.status(), 429);
    assert.equal((second.body() as { code: string }).code, 'RATE_LIMITED');
    assert.ok(Number(second.headers.get('Retry-After')) > 0);
    guard({ ...request, path: '/join/demo' } as Request, reply().response, () => admitted++);
    guard({ ...request, ip: '192.0.2.2' } as Request, reply().response, () => admitted++);
    assert.equal(admitted, 3);
  });

  it('shares the expensive-operation budget across routes for one identity', () => {
    const limiter = new RateLimiter();
    limiter.expensive('owner-one', 1, reply().response);
    assert.throws(() => limiter.expensive('owner-one', 1, reply().response), ApiError);
    assert.doesNotThrow(() => limiter.expensive('owner-two', 1, reply().response));
  });
});

describe('unexpected API errors retain safe diagnostics', () => {
  it('correlates a public 500 with fixed categories without logging exception or request secrets', (context) => {
    const writes: string[] = [];
    context.mock.method(process.stderr, 'write', (value: unknown) => {
      writes.push(String(value));
      return true;
    });
    const response = reply();
    const host = {
      switchToHttp: () => ({
        getResponse: () => response.response,
        getRequest: () => ({
          url: '/api/invitations/private-token',
          headers: { cookie: 'private-cookie' },
          body: { email: 'private@example.com', answers: 'private-answers' },
        }),
      }),
    } as unknown as ArgumentsHost;
    new ApiExceptionFilter().catch(
      Object.assign(new Error('password=private-database-secret'), { code: '57014' }),
      host,
    );
    assert.equal(response.status(), 500);
    const body = response.body() as { code: string; requestId: string };
    assert.equal(body.code, 'INTERNAL_ERROR');
    assert.match(body.requestId, /^[0-9a-f-]{36}$/);
    assert.equal(response.headers.get('X-Request-ID'), body.requestId);
    assert.deepEqual(JSON.parse(writes.join('')), {
      event: 'api_unexpected_error',
      requestId: body.requestId,
      category: 'database_timeout',
    });
    assert.doesNotMatch(writes.join('') + JSON.stringify(body), /private|password|cookie|answers/);
  });

  it('does not log routine client validation/access failures', (context) => {
    const write = context.mock.method(process.stderr, 'write', () => true);
    const response = reply();
    const host = {
      switchToHttp: () => ({ getResponse: () => response.response }),
    } as unknown as ArgumentsHost;
    new ApiExceptionFilter().catch(new ApiError(404, 'NOT_FOUND', 'Недоступно.'), host);
    assert.equal(response.status(), 404);
    assert.equal(write.mock.callCount(), 0);
  });
});

describe('database transaction cleanup', () => {
  it('preserves the original error and discards a connection when rollback fails', async (context) => {
    const database = new Database(config());
    const original = new Error('operation failure');
    const releases: unknown[] = [];
    const client = {
      query: async (sql: string) => {
        if (sql === 'ROLLBACK') throw new Error('connection closed');
        return {};
      },
      release: (discard: unknown) => releases.push(discard),
    } as unknown as PoolClient;
    context.mock.method(database.pool, 'connect', async () => client);
    try {
      await assert.rejects(
        database.transaction(async () => {
          throw original;
        }),
        (error) => error === original,
      );
      assert.deepEqual(releases, [true]);
    } finally {
      await database.onApplicationShutdown();
    }
  });
});
