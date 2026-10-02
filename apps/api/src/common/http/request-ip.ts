import type { Request } from 'express';

export function requestIp(request: Request): string {
  return request.ip ?? request.socket.remoteAddress ?? 'unknown';
}
