import '@angular/compiler';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ElementRef, createEnvironmentInjector, runInInjectionContext } from '@angular/core';
import {
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationSkipped,
  NavigationStart,
  Router,
  Scroll,
  type Event as RouterEvent,
} from '@angular/router';
import { Subject } from 'rxjs';
import {
  PagePositionRestoreService,
  WAIT_FOR_ROUTER_SCROLL,
} from '../../apps/web/src/app/core/routing/page-position-restore.service';

function setup({ waitForScroll = true, navigationId = 10 } = {}) {
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const frames = new Map<number, FrameRequestCallback>();
  const events = new Subject<RouterEvent>();
  const listeners = new Map<string, Set<() => void>>();
  const scrolls: ScrollToOptions[] = [];
  const focused: { element: HTMLElement; options?: FocusOptions }[] = [];
  let frameId = 0;
  const body = {} as HTMLElement;
  const document = {
    body,
    activeElement: body as Element | null,
    addEventListener(type: string, listener: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
  };
  const interact = (type: string) => {
    for (const listener of listeners.get(type) ?? []) listener();
  };
  const element = (): HTMLElement => {
    // Only the DOM operations used by the real service are replaced at this test boundary.
    const target = {
      focus(options?: FocusOptions) {
        document.activeElement = target;
        focused.push({ element: target, options });
        interact('focusin');
      },
    } as HTMLElement;
    return target;
  };
  const heading = element();
  const target = element();
  const host = { ownerDocument: document, isConnected: true, querySelector: () => heading };
  for (const [name, value] of Object.entries({
    window: { scrollTo: (options: ScrollToOptions) => scrolls.push(options) },
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  const router = {
    events: events.asObservable(),
    currentNavigation: () => (navigationId ? { id: navigationId } : null),
    lastSuccessfulNavigation: () => null,
  };
  const injector = createEnvironmentInjector(
    [
      { provide: Router, useValue: router },
      { provide: ElementRef, useValue: new ElementRef(host) },
      { provide: WAIT_FOR_ROUTER_SCROLL, useValue: waitForScroll },
    ],
    null!,
  );
  const position = runInInjectionContext(injector, () => new PagePositionRestoreService());
  const scroll = (id = navigationId) =>
    events.next(new Scroll(new NavigationEnd(id, '/page', '/page'), null, null));
  const frame = () => {
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback(0);
  };
  return {
    position,
    host,
    heading,
    target,
    document,
    events,
    frames,
    focused,
    scrolls,
    interact,
    element,
    scroll,
    frame,
    listeners,
    prepare: (top = 400, isCurrent = () => true) =>
      position.prepareRestore({ scrollY: top, findTarget: () => target, isCurrent }),
    navigate: (id: number) => {
      navigationId = id;
      events.next(new NavigationStart(id, '/next'));
    },
    destroy: () => injector.destroy(),
    close: () => {
      if (!injector.destroyed) injector.destroy();
      for (const [name, original] of originals) {
        if (original) Object.defineProperty(globalThis, name, original);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}

it('waits for rendering and the matching Scroll even when it arrives much later', () => {
  const fixture = setup();
  try {
    fixture.prepare()();
    for (let i = 0; i < 20; i += 1) fixture.frame();
    assert.equal(fixture.frames.size, 0); // Waiting does not poll on every frame.
    assert.deepEqual(fixture.scrolls, []);
    fixture.scroll(9);
    fixture.frame();
    assert.deepEqual(fixture.scrolls, []);
    fixture.scroll();
    fixture.frame();
    assert.deepEqual(fixture.scrolls, [{ top: 400, behavior: 'instant' }]);
    assert.deepEqual(fixture.focused, [
      { element: fixture.target, options: { preventScroll: true } },
    ]);
  } finally {
    fixture.close();
  }
});

it('remembers Scroll before view readiness and restores exactly once', () => {
  const fixture = setup();
  try {
    fixture.scroll();
    const rendered = fixture.prepare();
    fixture.scroll(9); // An older late event must not erase completion of navigation 10.
    fixture.frame();
    assert.deepEqual(fixture.scrolls, []);
    rendered();
    fixture.frame();
    fixture.scroll();
    rendered();
    fixture.frame();
    assert.equal(fixture.scrolls.length, 1);
    assert.equal(fixture.focused.length, 1);
  } finally {
    fixture.close();
  }
});

it('a canceled frame cannot restore or cancel the next navigation request', () => {
  const fixture = setup();
  try {
    fixture.scroll();
    fixture.prepare(100)();
    const obsolete = [...fixture.frames.values()][0];
    assert.ok(obsolete);
    fixture.navigate(11);
    fixture.prepare(200)();
    fixture.scroll(11);
    obsolete(0);
    fixture.frame();
    assert.deepEqual(fixture.scrolls, [{ top: 200, behavior: 'instant' }]);
    assert.equal(fixture.focused.length, 1);
  } finally {
    fixture.close();
  }
});

for (const event of [
  new NavigationCancel(10, '/page', 'fixture cancellation'),
  new NavigationError(10, '/page', new Error('fixture navigation error')),
  new NavigationSkipped(10, '/page', 'fixture skip'),
]) {
  it(`discards a pending restore on ${event.constructor.name}`, () => {
    const fixture = setup();
    try {
      fixture.prepare()();
      fixture.events.next(event);
      fixture.prepare()(); // A late data response must not restart a canceled restoration.
      fixture.scroll();
      fixture.frame();
      assert.deepEqual(fixture.scrolls, []);
      assert.deepEqual(fixture.focused, []);
    } finally {
      fixture.close();
    }
  });
}

for (const reason of ['stale data', 'detached host'] as const) {
  it(`discards a ready restore with ${reason}`, () => {
    const fixture = setup();
    try {
      let current = true;
      fixture.scroll();
      fixture.prepare(400, () => current)();
      if (reason === 'stale data') current = false;
      else fixture.host.isConnected = false;
      fixture.frame();
      assert.deepEqual(fixture.scrolls, []);
      assert.deepEqual(fixture.focused, []);
    } finally {
      fixture.close();
    }
  });
}

for (const timing of ['before data is ready', 'while waiting for Scroll'] as const) {
  it(`preserves user focus moved ${timing}`, () => {
    const fixture = setup();
    try {
      const other = fixture.element();
      if (timing === 'before data is ready') other.focus();
      fixture.prepare()();
      if (timing === 'while waiting for Scroll') other.focus();
      fixture.scroll();
      fixture.frame();
      assert.deepEqual(fixture.scrolls, []);
      assert.equal(fixture.document.activeElement, other);
    } finally {
      fixture.close();
    }
  });
}

it('pointer, keyboard, wheel and touch intent cancel pending restoration', () => {
  for (const input of ['pointerdown', 'keydown', 'wheel', 'touchmove']) {
    const fixture = setup();
    try {
      fixture.prepare()();
      fixture.interact(input);
      fixture.scroll();
      fixture.frame();
      assert.deepEqual(fixture.scrolls, [], input);
      assert.deepEqual(fixture.focused, [], input);
    } finally {
      fixture.close();
    }
  }
});

it('destroy removes browser listeners, Router subscription and pending frame', () => {
  const fixture = setup();
  try {
    fixture.scroll();
    fixture.prepare()();
    assert.equal(fixture.frames.size, 1);
    fixture.destroy();
    assert.equal(fixture.frames.size, 0);
    assert.equal(fixture.events.observed, false);
    for (const listeners of fixture.listeners.values()) assert.equal(listeners.size, 0);
    fixture.scroll();
    fixture.frame();
    fixture.prepare()();
    assert.deepEqual(fixture.scrolls, []);
  } finally {
    fixture.close();
  }
});

for (const configuration of [{ waitForScroll: false }, { navigationId: 0 }]) {
  it(`restores after rendering without Scroll for ${JSON.stringify(configuration)}`, () => {
    const fixture = setup(configuration);
    try {
      const rendered = fixture.prepare();
      fixture.frame();
      assert.deepEqual(fixture.scrolls, []);
      rendered();
      fixture.frame();
      assert.deepEqual(fixture.scrolls, [{ top: 400, behavior: 'instant' }]);
    } finally {
      fixture.close();
    }
  });
}

it('a missing target falls back to the heading with normal browser focus', () => {
  const fixture = setup();
  try {
    const rendered = fixture.position.prepareRestore({
      scrollY: 400,
      findTarget: () => null,
      isCurrent: () => true,
    });
    rendered();
    fixture.scroll();
    fixture.frame();
    assert.deepEqual(fixture.scrolls, [{ top: 400, behavior: 'instant' }]);
    assert.equal(fixture.document.activeElement, fixture.heading);
    assert.equal(fixture.focused.length, 1);
    assert.equal(fixture.focused[0].options, undefined);
  } finally {
    fixture.close();
  }
});
