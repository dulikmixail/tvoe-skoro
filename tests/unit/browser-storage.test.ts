import assert from 'node:assert/strict';
import { it } from 'node:test';
import { BrowserStorageService } from '../../apps/web/src/app/core/browser-storage/browser-storage.service';
import { MemoryStorage } from '../support/memory-storage';

function setup(storage = new MemoryStorage()) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  const service = new BrowserStorageService();
  return {
    storage,
    service,
    close: () => {
      service.ngOnDestroy();
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    },
  };
}

it('removes expired drafts on reopening while preserving active drafts and unrelated storage', () => {
  const storage = new MemoryStorage();
  storage.setItem('unrelated-project', 'keep');
  storage.setItem(
    'soon:draft:expired:time-ru-v1',
    JSON.stringify({ expiresAt: '2000-01-01T00:00:00Z', answers: {} }),
  );
  const fixture = setup(storage);
  try {
    const expiresAt = new Date(Date.now() + 3600000).toISOString();
    fixture.service.saveDraft(
      'active',
      'time-ru-v1',
      { call_soon: { minMinutes: 0, maxMinutes: 0 } },
      expiresAt,
      1,
    );
    assert.equal(storage.getItem('soon:draft:expired:time-ru-v1'), null);
    assert.equal(storage.getItem('unrelated-project'), 'keep');
    assert.deepEqual(fixture.service.draft('active', 'time-ru-v1', 1), {
      call_soon: { minMinutes: 0, maxMinutes: 0 },
    });
    assert.deepEqual(fixture.service.draft('active', 'time-ru-v1', 2), {});
  } finally {
    fixture.close();
  }
});

it('migrates active legacy drafts using their room expiry and drops legacy drafts with no live room', () => {
  const storage = new MemoryStorage();
  const expiresAt = new Date(Date.now() + 3600000).toISOString();
  storage.setItem(
    'soon:rooms:v1',
    JSON.stringify([{ sessionId: 'legacy', expiresAt, status: 'answering' }]),
  );
  const draft = { call_soon: { minMinutes: 10, maxMinutes: 20 } };
  storage.setItem('soon:draft:legacy:time-ru-v1', JSON.stringify(draft));
  storage.setItem('soon:draft:orphan:time-ru-v1', JSON.stringify(draft));
  const fixture = setup(storage);
  try {
    assert.deepEqual(fixture.service.draft('legacy', 'time-ru-v1', 1), draft);
    assert.equal(JSON.parse(storage.getItem('soon:draft:legacy:time-ru-v1')!).expiresAt, expiresAt);
    assert.equal(storage.getItem('soon:draft:orphan:time-ru-v1'), null);
  } finally {
    fixture.close();
  }
});

it('cleans expired drafts even if their room was removed from the saved list', () => {
  const fixture = setup();
  try {
    const key = 'soon:draft:removed:time-ru-v1';
    fixture.storage.setItem(
      key,
      JSON.stringify({ expiresAt: '2000-01-01T00:00:00Z', answers: {} }),
    );
    fixture.service.cleanup();
    assert.equal(fixture.storage.getItem(key), null);
    fixture.service.saveDraft('expired', 'time-ru-v1', {}, '2000-01-01T00:00:00Z', 1);
    assert.equal(fixture.storage.getItem('soon:draft:expired:time-ru-v1'), null);
  } finally {
    fixture.close();
  }
});
