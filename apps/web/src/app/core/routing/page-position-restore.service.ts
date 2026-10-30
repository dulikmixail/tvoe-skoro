import { DestroyRef, ElementRef, Injectable, InjectionToken, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  NavigationCancel,
  NavigationError,
  NavigationSkipped,
  NavigationStart,
  Router,
  Scroll,
} from '@angular/router';

/** Set false in an application without withInMemoryScrolling; then rendering alone is sufficient. */
export const WAIT_FOR_ROUTER_SCROLL = new InjectionToken<boolean>('Wait for Router Scroll', {
  providedIn: 'root',
  factory: () => true,
});

interface ReturnPosition {
  scrollY: number;
  findTarget(): HTMLElement | null;
  isCurrent(): boolean;
}

interface PendingRestore {
  position: ReturnPosition;
  navigationId: number;
  focusedBefore: Element | null;
  rendered: boolean;
}

/** Component-scoped DOM restoration; navigation memory and data loading have separate owners. */
@Injectable()
export class PagePositionRestoreService {
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroyRef = inject(DestroyRef);
  private readonly waitForScroll = inject(WAIT_FOR_ROUTER_SCROLL);
  private pending: PendingRestore | null = null;
  private frame = 0;
  private lastScrollNavigation = 0;
  private interrupted = false;

  constructor() {
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (event instanceof NavigationStart) {
        this.cancel();
        this.interrupted = false;
      } else if (
        event instanceof NavigationCancel ||
        event instanceof NavigationError ||
        event instanceof NavigationSkipped
      ) {
        this.interrupted = true;
        this.cancel();
      } else if (event instanceof Scroll) {
        this.lastScrollNavigation = Math.max(this.lastScrollNavigation, event.routerEvent.id);
        this.schedule();
      }
    });
    const document = this.host.ownerDocument;
    const interact = (): void => {
      this.interrupted = true;
      this.cancel();
    };
    const focus = (): void => {
      if (document.activeElement !== document.body) interact();
    };
    const inputs = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
    for (const type of inputs)
      document.addEventListener(type, interact, { capture: true, passive: true });
    document.addEventListener('focusin', focus, true);
    this.destroyRef.onDestroy(() => {
      this.cancel();
      for (const type of inputs) document.removeEventListener(type, interact, true);
      document.removeEventListener('focusin', focus, true);
    });
  }

  /** Prepare before rendering; invoke the returned callback from afterNextRender. */
  prepareRestore(position: ReturnPosition): () => void {
    this.cancel();
    if (this.interrupted || this.destroyRef.destroyed) return () => {};
    const request: PendingRestore = {
      position,
      navigationId:
        this.router.currentNavigation()?.id ?? this.router.lastSuccessfulNavigation()?.id ?? 0,
      focusedBefore: this.host.ownerDocument.activeElement,
      rendered: false,
    };
    this.pending = request;
    return () => {
      if (this.pending !== request) return;
      request.rendered = true;
      this.schedule();
    };
  }

  cancel(): void {
    this.pending = null;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private current(request: PendingRestore): boolean {
    const document = this.host.ownerDocument;
    return (
      !this.destroyRef.destroyed &&
      !this.interrupted &&
      this.host.isConnected &&
      request.position.isCurrent() &&
      (document.activeElement === request.focusedBefore || document.activeElement === document.body)
    );
  }

  private schedule(): void {
    const request = this.pending;
    if (!request?.rendered || this.frame) return;
    if (
      this.waitForScroll &&
      request.navigationId !== 0 &&
      this.lastScrollNavigation !== request.navigationId
    )
      return;
    if (!this.current(request)) {
      this.cancel();
      return;
    }
    // One frame lets Router finish consuming Scroll and the rendered layout settle; no polling.
    this.frame = requestAnimationFrame(() => {
      if (this.pending !== request) return;
      this.frame = 0;
      if (!this.current(request)) {
        this.cancel();
        return;
      }
      this.pending = null;
      window.scrollTo({ top: request.position.scrollY, behavior: 'instant' });
      const target = request.position.findTarget();
      if (target) target.focus({ preventScroll: true });
      else this.host.querySelector<HTMLElement>('h1')?.focus();
    });
  }
}
