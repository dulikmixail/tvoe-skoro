/** Only build-owned HTML receives a nonce; request values never enter this template. */
export function contentSecurityPolicy(nonce?: string): string {
  const trustedNonce = nonce ? ` 'nonce-${nonce}'` : '';
  return [
    "default-src 'self'",
    "base-uri 'self'",
    `script-src 'self'${trustedNonce}`,
    `style-src 'self'${trustedNonce}`,
    "style-src-attr 'none'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');
}

export function applicationHtml(template: string, nonce: string): string {
  if (!/^[A-Za-z0-9+/]{32}$/.test(nonce)) throw new Error('Invalid application nonce.');
  if (!/<app-root(?:\s|>)/i.test(template)) throw new Error('The application root is missing.');
  return template
    .replace(/<app-root\b([^>]*)>/i, (_tag, attributes: string) => {
      const clean = attributes.replace(/\sngCspNonce\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
      return `<app-root${clean} ngCspNonce="${nonce}">`;
    })
    .replace(/<(script|style)\b([^>]*)>/gi, (_tag, name: string, attributes: string) => {
      const clean = attributes.replace(/\snonce\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
      return `<${name}${clean} nonce="${nonce}">`;
    });
}

export function staticAssetCache(filename: string): string {
  return /(?:^|[/\\])[^/\\]+-[A-Za-z0-9_-]{8,}\.(?:js|css)$/.test(filename)
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=0';
}
