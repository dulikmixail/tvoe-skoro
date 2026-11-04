import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const eslint = new ESLint({ cwd });
const api = 'apps/api/src/features/rooms/rooms.service.ts';
const web = 'apps/web/src/app/features/account/login.component.ts';
const core = 'apps/web/src/app/core/account/account.service.ts';
const shared = 'packages/shared/src/rooms.ts';

// Existing file paths let the real project configuration type-check lintText
// snippets in memory. No application files are replaced or executed.
async function check(file: string, source: string, ...expectedRules: string[]): Promise<void> {
  const results = await eslint.lintText(source, { filePath: resolve(cwd, file) });
  assert.equal(results.length, 1);
  const result = results[0];
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages));
  assert.equal(result.warningCount, 0);
  assert.deepEqual(
    result.messages.map((message) => message.ruleId).sort(),
    expectedRules.sort(),
    JSON.stringify(result.messages),
  );
}

describe('Promise lint policies', () => {
  for (const [name, file] of [
    ['API', api],
    ['web', web],
  ] as const) {
    it(`${name}: rejects a floating Promise`, async () => {
      await check(
        file,
        'export function run(): void { Promise.resolve(); }',
        '@typescript-eslint/no-floating-promises',
      );
    });

    it(`${name}: rejects a Promise in a synchronous condition`, async () => {
      await check(
        file,
        'export function ready(): boolean { if (Promise.resolve(true)) return true; return false; }',
        '@typescript-eslint/no-misused-promises',
      );
    });

    it(`${name}: rejects an async callback where the caller expects void`, async () => {
      await check(
        file,
        `export function invoke(callback: () => void): void { callback(); }
         invoke(async () => { await Promise.resolve(); });`,
        '@typescript-eslint/no-misused-promises',
      );
    });

    it(`${name}: allows await, return, catch and an explicit void opt-out`, async () => {
      await check(
        file,
        `export async function wait(): Promise<void> { await Promise.resolve(); }
         export function forward(): Promise<void> { return wait(); }
         export function schedule(): void {
           setTimeout(() => { void wait().catch(() => { /* Safe fallback. */ }); }, 0);
         }`,
      );
      // Explicit void is accepted by lint; review still owns rejection handling.
      await check(file, 'export function markIntent(): void { void Promise.resolve(); }');
    });
  }
});

describe('import boundary lint policies', () => {
  it('allows the API to import shared contracts and its own features', async () => {
    await check(api, "export type { Answer } from '../../../../../packages/shared/src';");
    await check(api, "export { GuestService } from '../guest/guest.service';");
  });

  it('rejects API imports and reexports of web implementation', async () => {
    for (const source of [
      "import { LoginComponent } from '../../../../web/src/app/features/account/login.component'; export { LoginComponent };",
      "export { LoginComponent } from '../../../../web/src/app/features/account/login.component';",
    ])
      await check(api, source, 'no-restricted-imports');
  });

  it('rejects web imports of API implementation', async () => {
    await check(
      web,
      "export { RoomsService } from '../../../../../api/src/features/rooms/rooms.service';",
      'no-restricted-imports',
    );
  });

  it('keeps core and shared UI independent of features', async () => {
    const source = "export { LoginComponent } from '../../features/account/login.component';";
    await check(core, source, 'no-restricted-imports');
    await check('apps/web/src/app/shared/time/time-format.ts', source, 'no-restricted-imports');
    await check(web, "export { DictionaryComponent } from './dictionary/dictionary.component';");
  });

  it('allows shared modules to import concrete domain modules', async () => {
    await check(shared, "export type { Answer } from './answers';");
    await check(
      'packages/shared/src/themes/walk.ts',
      "export type { Question } from '../questions';",
    );
  });

  it('rejects imports of the shared package from inside that package', async () => {
    for (const path of ['@soon/shared', '@soon/shared/index', '@soon/shared/answers'])
      await check(shared, `export type { Answer } from '${path}';`, 'no-restricted-imports');
  });

  it('rejects relative imports of the public shared barrel, including directory shorthand', async () => {
    for (const path of ['./index', './index.ts', './index.js', '.', './'])
      await check(shared, `export type { Answer } from '${path}';`, 'no-restricted-imports');
    for (const path of ['../index', '../index.ts', '..', '../'])
      await check(
        'packages/shared/src/themes/walk.ts',
        `export type { Answer } from '${path}';`,
        'no-restricted-imports',
      );
  });

  it('rejects long paths back to the public shared barrel', async () => {
    for (const path of ['../../../packages/shared/src', '../../../packages/shared/src/index'])
      await check(shared, `export type { Answer } from '${path}';`, 'no-restricted-imports');
  });

  it('keeps shared independent of applications and frameworks', async () => {
    for (const path of ['@angular/core', '@nestjs/common', '../../../apps/api/src/app'])
      await check(shared, `export * from '${path}';`, 'no-restricted-imports');
  });
});

describe('shared DOM lint policies', () => {
  it('rejects browser globals and access through globalThis', async () => {
    for (const expression of [
      'document.title',
      'window.location.href',
      'navigator.language',
      'localStorage.length',
      'sessionStorage.length',
      'requestAnimationFrame(() => undefined)',
      'cancelAnimationFrame(1)',
      'globalThis.document.title',
      "globalThis['localStorage'].length",
    ])
      await check(shared, `export const value = ${expression};`, 'no-restricted-globals');
  });

  it('allows pure data, local parameters with the same names and browser APIs in web', async () => {
    await check(
      shared,
      'export function title(document: { title: string }): string { return document.title; }',
    );
    await check(shared, "export const labels = { document: 'Вопросы', window: 'Промежуток' };");
    await check(web, 'export const title = document.title;');
  });
});

describe('writable signal lint policies', () => {
  it('rejects public, implicit public and protected writable service signals', async () => {
    for (const access of ['', 'public ', 'protected '])
      await check(
        core,
        `import { signal } from '@angular/core';
         export class ProbeService { ${access}readonly value = signal(0); }`,
        'no-restricted-syntax',
      );
  });

  it('allows private writable signals with a read-only public API', async () => {
    await check(
      core,
      `import { signal } from '@angular/core';
       export class ProbeService {
         private readonly _value = signal(0);
         readonly value = this._value.asReadonly();
       }`,
    );
    await check(
      core,
      `import { signal } from '@angular/core';
       export class ProbeService {
         readonly #value = signal(0);
         readonly value = this.#value.asReadonly();
       }`,
    );
  });
});
