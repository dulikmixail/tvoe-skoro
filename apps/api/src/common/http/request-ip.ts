import { isIP } from 'node:net';
import type { Request } from 'express';
import type { Config } from '../../infrastructure/config/config';

export function requestIp(request: Request, trustProxy: Config['trustProxy']): string {
  if (trustProxy === 'northflank') {
    // The public ingress replaces this header. Only enable it in an isolated project.
    const externalAddress = request.headers['x-envoy-external-address'];
    if (typeof externalAddress === 'string' && isIP(externalAddress)) return externalAddress;
  }
  return request.ip ?? request.socket.remoteAddress ?? 'unknown';
}
