import '@angular/compiler';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { DOCUMENT } from '@angular/common';
import { createEnvironmentInjector, runInInjectionContext } from '@angular/core';
import { AppearanceService } from '../../apps/web/src/app/core/appearance/appearance.service';
import { MemoryStorage } from '../support/memory-storage';

const storageKey = 'soon:appearance:v1';
const bootstrap = readFileSync(
  new URL('../../apps/web/src/index.html', import.meta.url),
  'utf8',
).match(/<script>([\s\S]*?)<\/script>/)![1];

function boot(saved: string | null, systemDark: boolean, blocked = false) {
  const root = { dataset: {} as Record<string, string> };
  let color = '';
  runInNewContext(bootstrap, {
    localStorage: {
      getItem(key: string) {
        assert.equal(key, storageKey);
        if (blocked) throw new Error('Storage blocked');
        return saved;
      },
    },
    window: { matchMedia: () => ({ matches: systemDark }) },
    document: {
      documentElement: root,
      querySelector: () => ({ setAttribute: (_name: string, value: string) => (color = value) }),
    },
  });
  return { theme: root.dataset['theme'], color };
}

it('chooses the device appearance before Angular starts', () => {
  assert.deepEqual(boot(null, true), { theme: 'dark', color: '#141218' });
  assert.deepEqual(boot(null, false), { theme: 'light', color: '#fff9e8' });
});

it('applies an explicit appearance before the first paint even when it differs from the device', () => {
  assert.equal(boot('light', true).theme, 'light');
  assert.equal(boot('dark', false).theme, 'dark');
});

it('ignores invalid stored appearance and falls back safely when storage is blocked', () => {
  assert.equal(boot('invalid', true).theme, 'dark');
  assert.equal(boot('dark', false, true).theme, 'light');
  assert.equal(boot(null, true, true).theme, 'dark');
});

function setup(systemDark = false, blocked = false) {
  const storage = new MemoryStorage();
  const root = { dataset: {} as Record<string, string> };
  const mediaListeners = new Set<() => void>();
  const storageListeners = new Set<
    (event: { key: string | null; newValue: string | null }) => void
  >();
  const media = {
    matches: systemDark,
    addEventListener: (_type: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => mediaListeners.delete(listener),
  };
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    localStorage: blocked
      ? {
          getItem() {
            throw new Error('Storage blocked');
          },
          setItem() {
            throw new Error('Storage blocked');
          },
        }
      : storage,
    window: {
      matchMedia: () => media,
      addEventListener: (
        _type: string,
        listener: (event: { key: string | null; newValue: string | null }) => void,
      ) => storageListeners.add(listener),
      removeEventListener: (
        _type: string,
        listener: (event: { key: string | null; newValue: string | null }) => void,
      ) => storageListeners.delete(listener),
    },
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  const injector = createEnvironmentInjector(
    [{ provide: DOCUMENT, useValue: { documentElement: root, querySelector: () => null } }],
    null!,
  );
  const appearance = runInInjectionContext(injector, () => new AppearanceService());
  return {
    appearance,
    storage,
    root,
    systemChange(dark: boolean) {
      media.matches = dark;
      for (const listener of mediaListeners) listener();
    },
    storageChange(key: string | null, newValue: string | null) {
      for (const listener of storageListeners) listener({ key, newValue });
    },
    close() {
      appearance.ngOnDestroy();
      assert.equal(mediaListeners.size, 0);
      assert.equal(storageListeners.size, 0);
      injector.destroy();
      for (const [name, original] of originals) {
        if (original) Object.defineProperty(globalThis, name, original);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}

it('tracks the device until a manual choice, then preserves that choice through device changes', () => {
  const fixture = setup();
  try {
    fixture.systemChange(true);
    assert.equal(fixture.appearance.dark(), true);
    fixture.appearance.toggle();
    assert.equal(fixture.storage.getItem(storageKey), 'light');
    fixture.systemChange(false);
    fixture.systemChange(true);
    assert.equal(fixture.appearance.dark(), false);
    assert.equal(fixture.root.dataset['theme'], 'light');
  } finally {
    fixture.close();
  }
});

it('synchronizes appearance from another tab without reacting to unrelated storage or writing back', () => {
  const fixture = setup(true);
  try {
    fixture.storageChange(storageKey, 'light');
    assert.equal(fixture.appearance.dark(), false);
    fixture.storageChange('soon:rooms:v1', null);
    assert.equal(fixture.appearance.dark(), false);
    fixture.storageChange(storageKey, 'invalid');
    assert.equal(fixture.appearance.dark(), true);
    fixture.storageChange(storageKey, 'light');
    fixture.storageChange(null, null);
    assert.equal(fixture.appearance.dark(), true);
    assert.equal(fixture.storage.getItem(storageKey), null);
  } finally {
    fixture.close();
  }
});

it('still switches appearance when reading and writing local storage are blocked', () => {
  const fixture = setup(true, true);
  try {
    fixture.appearance.toggle();
    assert.equal(fixture.appearance.dark(), false);
    fixture.systemChange(true);
    assert.equal(fixture.appearance.dark(), false);
    fixture.appearance.toggle();
    assert.equal(fixture.root.dataset['theme'], 'dark');
  } finally {
    fixture.close();
  }
});
