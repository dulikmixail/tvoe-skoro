import '@angular/compiler';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createEnvironmentInjector, runInInjectionContext, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { QUESTIONS, type SessionState } from '@soon/shared';
import { RoomDraftService } from '../../apps/web/src/app/features/rooms/room/room-draft.service';
import { RoomSessionService } from '../../apps/web/src/app/features/rooms/room/room-session.service';
import { BrowserStorageService } from '../../apps/web/src/app/core/browser-storage/browser-storage.service';

function setup() {
  const state = signal<SessionState | null>(null);
  const accepted = new Subject<SessionState>();
  const room = {
    state,
    acceptedState$: accepted.asObservable(),
    busy: signal(false),
    uncertain: signal(false),
    error: signal(''),
  };
  const saved: unknown[] = [];
  const storage = { draft: () => ({}), saveDraft: (...args: unknown[]) => saved.push(args) };
  const injector = createEnvironmentInjector(
    [
      { provide: RoomSessionService, useValue: room },
      { provide: BrowserStorageService, useValue: storage },
    ],
    null!,
  );
  const editor = runInInjectionContext(injector, () => new RoomDraftService());
  const initial: SessionState = {
    sessionId: 'fixture-room',
    questionSetVersion: 'time-ru-v1',
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    status: 'in_progress',
    questions: [...QUESTIONS],
    self: { slot: 1, status: 'answering', answers: null },
    partnerStatus: 'not_joined',
  };
  const accept = (next: SessionState) => {
    state.set(next);
    accepted.next(next);
  };
  accept(initial);
  return { editor, initial, accept, saved, close: () => injector.destroy() };
}

it('commits FormControl changes synchronously and retains the guest editor on same-context account recheck', () => {
  const fixture = setup();
  try {
    fixture.editor.form.setValue({ minMinutes: 11, maxMinutes: 21 });
    assert.deepEqual(fixture.editor.allAnswers()[0].answer, { minMinutes: 11, maxMinutes: 21 });
    assert.deepEqual(fixture.editor.previewRange(), { minMinutes: 11, maxMinutes: 21 });
    assert.equal(fixture.saved.length, 1);
    fixture.accept({ ...fixture.initial });
    assert.deepEqual(fixture.editor.form.getRawValue(), { minMinutes: 11, maxMinutes: 21 });
  } finally {
    fixture.close();
  }
});

it('resets editor and review for another room, version or participant slot', () => {
  for (const change of [
    { sessionId: 'another-room' },
    { questionSetVersion: 'historical-version' },
    { self: { slot: 2 as const, status: 'answering' as const, answers: null } },
  ]) {
    const fixture = setup();
    try {
      fixture.editor.form.setValue({ minMinutes: 11, maxMinutes: 21 });
      fixture.editor.review.set(true);
      fixture.accept({ ...fixture.initial, ...change });
      assert.deepEqual(fixture.editor.form.getRawValue(), { minMinutes: null, maxMinutes: null });
      assert.equal(fixture.editor.review(), false);
      assert.equal(fixture.editor.previewRange(), null);
      assert.equal(fixture.editor.completedCount(), 0);
    } finally {
      fixture.close();
    }
  }
});
