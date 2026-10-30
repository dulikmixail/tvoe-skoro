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
import { Router, RouterLink } from '@angular/router';
import { ROOM_THEMES } from '@soon/shared';
import { AccountService } from '../../../core/account/account.service';
import { DictionaryNavigationStateService } from '../../../core/account/dictionary-navigation-state.service';
import { PagePositionRestoreService } from '../../../core/routing/page-position-restore.service';
import { historyPath } from '../../../core/account/history-route';
import { themeTitle } from '../../../shared/themes/theme-presentation';
import { formatRange } from '../../../shared/time/time-format';
import { DictionaryStateService } from './dictionary-state.service';
import type { DictionaryPageRequest, DictionaryViewEvent } from './dictionary-state.service';

@Component({
  selector: 'app-dictionary',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink],
  providers: [DictionaryStateService, PagePositionRestoreService],
  templateUrl: './dictionary.component.html',
  styleUrl: './dictionary.component.css',
})
export class DictionaryComponent {
  protected readonly accounts = inject(AccountService);
  protected readonly dictionary = inject(DictionaryStateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly navigation = inject(DictionaryNavigationStateService);
  private readonly position = inject(PagePositionRestoreService);
  protected readonly themes = ROOM_THEMES;
  protected readonly themeTitle = themeTitle;
  protected readonly format = formatRange;
  protected readonly historyPath = historyPath;
  private pageFocus: { request: DictionaryPageRequest; element: Element | null } | null = null;

  constructor() {
    this.dictionary.viewEvents$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.handleViewEvent(event));
    afterNextRender(() => {
      if (!this.dictionary.returning)
        this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    });
  }

  protected submitSearch(event: Event): void {
    event.preventDefault();
    this.dictionary.submitSearch();
  }

  protected resetFilters(): void {
    this.dictionary.resetFilters();
    this.host.nativeElement
      .querySelector<HTMLInputElement>('#dictionary-search')
      ?.focus({ preventScroll: true });
  }

  protected openHistory(event: MouseEvent, entryId: string, questionId: string): void {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    if (!this.dictionary.rememberForHistory(entryId, questionId, window.scrollY)) return;
    this.navigation.beginHistory(entryId, questionId);
    void this.router.navigateByUrl(historyPath(entryId, questionId));
  }

  private handleViewEvent(event: DictionaryViewEvent): void {
    const document = this.host.nativeElement.ownerDocument;
    switch (event.type) {
      case 'cancelRestore':
        this.position.cancel();
        break;
      case 'loadStarted':
        this.pageFocus = { request: event.request, element: document.activeElement };
        break;
      case 'pageAppended': {
        const focus = this.pageFocus;
        if (focus?.request !== event.request || focus.element?.closest('.dictionary-filters'))
          return;
        const focusedBefore = focus.element;
        afterNextRender(
          () => {
            if (
              event.request.isCurrent() &&
              (document.activeElement === focusedBefore || document.activeElement === document.body)
            ) {
              this.host.nativeElement
                .querySelector<HTMLElement>('#dictionary-round-' + event.entryId)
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
          findTarget: () => {
            const focus = event.position.focus;
            if (!focus) return null;
            return (
              [
                ...this.host.nativeElement.querySelectorAll<HTMLElement>('[data-history-entry]'),
              ].find(
                (element) =>
                  element.dataset['historyEntry'] === focus.entryId &&
                  element.dataset['historyQuestion'] === focus.questionId,
              ) ?? null
            );
          },
          isCurrent: event.isCurrent,
        });
        afterNextRender(restore, { injector: this.injector });
        break;
      }
    }
  }
}
