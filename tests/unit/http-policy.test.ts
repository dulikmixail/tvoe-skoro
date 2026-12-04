import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  applicationHtml,
  contentSecurityPolicy,
  staticAssetCache,
} from '../../apps/api/src/common/http/content-security-policy';
import { localTestWebUrl } from '../../scripts/lib/test-environment.mjs';
import { runtimeRoleConfiguration } from '../../scripts/lib/runtime-role.mjs';

describe('application delivery policy', () => {
  it('gives Angular and build-owned critical CSS/scripts the same fresh nonce without permitting arbitrary inline scripts', () => {
    const template =
      '<style>body{margin:0}</style><app-root></app-root><script src="main-ABCDEFGH.js"></script><script>document.querySelector("link").media="all";</script>';
    const nonce = randomBytes(24).toString('base64');
    const html = applicationHtml(template, nonce);
    assert.ok(html.includes(`ngCspNonce="${nonce}"`));
    assert.equal(html.match(/\snonce="[^"]+"/g)?.length, 3);
    assert.ok(contentSecurityPolicy(nonce).includes(`'nonce-${nonce}'`));
    assert.doesNotMatch(contentSecurityPolicy(nonce), /unsafe-inline|unsafe-eval/);
    assert.ok(contentSecurityPolicy(nonce).includes("frame-ancestors 'none'"));
    assert.notEqual(applicationHtml(template, randomBytes(24).toString('base64')), html);
    assert.throws(() => applicationHtml(template, 'injected" nonce'), /nonce/);
    assert.throws(() => applicationHtml('<main>missing</main>', nonce), /root/);
  });

  it('caches only content-hashed JavaScript/CSS immutably and keeps stable asset names revalidated', () => {
    assert.equal(staticAssetCache('/app/main-ABCDEFGH.js'), 'public, max-age=31536000, immutable');
    assert.equal(
      staticAssetCache('/app/styles-ABCDEFGH.css'),
      'public, max-age=31536000, immutable',
    );
    for (const file of ['index.html', 'assets/favicon.svg', 'main.js', 'main-short.js'])
      assert.equal(staticAssetCache(file), 'public, max-age=0');
  });
});

describe('manual E2E isolation', () => {
  it('requires an explicit loopback test listener and rejects dev, external and credential-bearing URLs', () => {
    assert.equal(localTestWebUrl('http://127.0.0.1:3002').origin, 'http://127.0.0.1:3002');
    for (const value of [
      undefined,
      'http://localhost:4200',
      'http://localhost:3000',
      'http://external.example:3002',
      'http://test:secret@localhost:3002',
      'http://localhost:3002/path',
      'http://localhost:3002?override=1',
    ])
      assert.throws(() => localTestWebUrl(value), /TEST_WEB_URL/);
  });
});

describe('production runtime role configuration', () => {
  it('requires separate safe credentials and refuses unrelated databases/administrators without exposing secrets', () => {
    const password = 'a'.repeat(64);
    const databaseUrl = 'postgresql://soon:administrator@db:5432/soon';
    assert.deepEqual(runtimeRoleConfiguration(databaseUrl, password), {
      database: 'soon',
      password,
      administrator: 'soon',
      databaseUrl,
    });
    assert.equal(
      runtimeRoleConfiguration('postgresql://soon:administrator@db:5432/soon_test', password)
        .database,
      'soon_test',
    );
    for (const databaseUrl of [
      'postgresql://soon:administrator@db/other',
      'postgresql://other:administrator@db/soon',
      'postgresql://soon:administrator@db/soon?dbname=other',
      'invalid',
    ])
      assert.throws(
        () => runtimeRoleConfiguration(databaseUrl, password),
        /project migration administrator/,
      );
    for (const password of [undefined, '', 'short', "secret'with-quotes"])
      assert.throws(
        () => runtimeRoleConfiguration('postgresql://soon:administrator@db/soon', password),
        /APP_DATABASE_PASSWORD/,
      );
    assert.throws(
      () => runtimeRoleConfiguration(`postgresql://soon:${password}@db/soon`, password),
      /must differ/,
    );
  });

  it('accepts a configured managed administrator and requires certificate and hostname verification for TLS URLs', () => {
    const password = 'a'.repeat(64);
    const databaseUrl = 'postgresql://postgres:administrator@db.example.com:5432/soon';
    const configuration = runtimeRoleConfiguration(
      `${databaseUrl}?sslmode=require`,
      password,
      'postgres',
    );
    assert.equal(configuration.administrator, 'postgres');
    assert.equal(configuration.databaseUrl, `${databaseUrl}?sslmode=verify-full`);
    for (const suffix of ['?sslmode=no-verify', '?sslmode=verify-full&sslmode=disable']) {
      assert.throws(
        () => runtimeRoleConfiguration(databaseUrl + suffix, password, 'postgres'),
        /project migration administrator/,
      );
    }
    assert.throws(
      () =>
        runtimeRoleConfiguration(
          'postgresql://soon_app:administrator@db/soon',
          password,
          'soon_app',
        ),
      /project migration administrator/,
    );
  });
});
