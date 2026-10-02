import type { Request } from 'express';

export function readToken(request: Request, name: string): string | null {
  const matches = (request.headers.cookie?.split(';') ?? [])
    .map((value) => value.trim())
    .filter((value) => value.startsWith(`${name}=`));
  if (matches.length !== 1) return null;
  const value = matches[0].slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
