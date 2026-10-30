import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router, RouterLink } from '@angular/router';
import { dictionaryPhrase } from '@soon/shared';
import type { Question } from '@soon/shared';
import { AccountService } from '../../../core/account/account.service';
import { DictionaryNavigationStateService } from '../../../core/account/dictionary-navigation-state.service';
import { PagePositionRestoreService } from '../../../core/routing/page-position-restore.service';
import { themeTitle } from '../../../shared/themes/theme-presentation';
import { formatRange } from '../../../shared/time/time-format';
import { HistoryStateService } from './history-state.service';
import type { HistoryPageRequest, HistoryViewEvent } from './history-state.service';

@Component({
  selector: 'app-history',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink],
  providers: [HistoryStateService, PagePositionRestoreService],
  templateUrl: './history.component.html',
  styleUrl: './history.component.css',
})
export class HistoryComponent {
  protected readonly accounts = inject(AccountService);
  protected readonly history = inject(HistoryStateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly navigation = inject(DictionaryNavigationStateService);
  private readonly position = inject(PagePositionRestoreService);
  protected readonly phrase = dictionaryPhrase;
  protected readonly themeTitle = themeTitle;
  protected readonly format = formatRange;
  private pageFocus: { request: HistoryPageRequest; element: Element | null } | null = null;

  constructor() {
    this.history.viewEvents$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.handleViewEvent(event));
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (
        event instanceof NavigationStart &&
        (event.url === '/account/dictionary' || /^\/account\/answers\/[0-9a-f-]+$/i.test(event.url))
      )
        this.history.remember(window.scrollY);
    });
  }

  protected tickPosition(question: Question, value: number): number {
    const span = question.maxMinutes - question.minMinutes;
    return span === 0 ? 0 : ((value - question.minMinutes) / span) * 100;
  }

  protected openSource(event: MouseEvent, entryId: string): void {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    if (!this.history.rememberSource(entryId, window.scrollY)) return;
    this.navigation.beginSource(entryId);
    void this.router.navigateByUrl(`/account/answers/${encodeURIComponent(entryId)}`);
  }

  private handleViewEvent(event: HistoryViewEvent): void {
    const document = this.host.nativeElement.ownerDocument;
    switch (event.type) {
      case 'cancelRestore':
        this.position.cancel();
        break;
      case 'focusHeading':
        afterNextRender(
          () => {
            if (!this.destroyRef.destroyed)
              this.host.nativeElement
                .querySelector<HTMLElement>('h1')
                ?.focus({ preventScroll: true });
          },
          { injector: this.injector },
        );
        break;
      case 'loadStarted':
        this.pageFocus = { request: event.request, element: document.activeElement };
        break;
      case 'pageAppended': {
        const focus = this.pageFocus;
        if (focus?.request !== event.request) return;
        const focusedBefore = focus.element;
        afterNextRender(
          () => {
            if (
              event.request.isCurrent() &&
              (document.activeElement === focusedBefore || document.activeElement === document.body)
            ) {
              this.host.nativeElement
                .querySelector<HTMLElement>('#history-record-' + event.entryId)
                ?.focus();
            }
          },
          { injector: this.injector },
        );
        break;
      }
      case 'restorePosition': {
        const restore = this.position.prepareRestore({
          scrollY: event.position.scrollY,
          findTarget: () =>
            event.position.focusEntryId
              ? this.host.nativeElement.querySelector<HTMLElement>(
                  '#history-source-' + event.position.focusEntryId,
                )
              : null,
          isCurrent: event.isCurrent,
        });
        afterNextRender(restore, { injector: this.injector });
        break;
      }
    }
  }
}
