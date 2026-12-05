import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { getTelegramWebApp } from '../../../core/telegram/telegram-web-app';

const invitationMessage = 'А сколько длится твоё «скоро»? Давай сравним.';

@Component({
  selector: 'app-invite-share',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './invite-share.component.html',
  styleUrl: './invite-share.component.css',
})
export class InviteShareComponent {
  readonly url = input.required<string>();
  private readonly destroyRef = inject(DestroyRef);
  private readonly telegram = getTelegramWebApp();
  protected readonly busy = signal<'copy' | 'share' | null>(null);
  protected readonly message = signal('');
  protected readonly nativeShareAvailable = computed(() => {
    const url = this.url();
    if (this.telegram?.initData || typeof navigator.share !== 'function') return false;
    try {
      return typeof navigator.canShare !== 'function' || navigator.canShare({ url });
    } catch {
      return false;
    }
  });
  protected readonly telegramShareUrl = computed(() => {
    const link = new URL('https://t.me/share/url');
    link.searchParams.set('url', this.url());
    link.searchParams.set('text', invitationMessage);
    return link.href;
  });

  protected async share(): Promise<void> {
    if (this.busy() || !this.nativeShareAvailable()) return;
    const url = this.url();
    this.busy.set('share');
    this.message.set('');
    try {
      // Keep this call in the click handler: native sharing needs user activation.
      await navigator.share({
        title: 'Клуб скоро',
        text: invitationMessage,
        url,
      });
      if (this.isCurrent(url)) {
        this.message.set('Проверьте отправку в выбранном приложении.');
      }
    } catch (error) {
      if (!this.isCurrent(url)) return;
      if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') {
        return;
      }
      this.message.set('Не удалось открыть меню. Нажмите «Скопировать ссылку».');
    } finally {
      if (!this.destroyRef.destroyed) this.busy.set(null);
    }
  }

  protected shareInTelegram(event: MouseEvent): void {
    if (this.busy()) {
      event.preventDefault();
      return;
    }
    this.message.set('');
    if (!this.telegram?.initData || !this.telegram.openTelegramLink) return;
    try {
      this.telegram.openTelegramLink(this.telegramShareUrl());
      event.preventDefault();
    } catch {
      // Follow the same Telegram link if the client declines the Mini App API call.
    }
  }

  protected async copy(link: HTMLInputElement): Promise<void> {
    if (this.busy()) return;
    const url = this.url();
    this.busy.set('copy');
    this.message.set('');
    try {
      let copied = false;
      try {
        if (typeof navigator.clipboard?.writeText === 'function') {
          await navigator.clipboard.writeText(url);
          copied = true;
        }
      } catch {
        // HTTP on a local network and denied clipboard access need the fallback below.
      }
      if (!this.isCurrent(url)) return;
      if (!copied) copied = this.copySelectedLink(link);
      this.message.set(
        copied
          ? 'Ссылка скопирована. Отправьте её нужному человеку лично.'
          : 'Не получилось скопировать автоматически. Ссылка выделена: выберите «Копировать» в меню выделения.',
      );
    } finally {
      if (!this.destroyRef.destroyed) this.busy.set(null);
    }
  }

  private isCurrent(url: string): boolean {
    return !this.destroyRef.destroyed && this.url() === url;
  }

  private copySelectedLink(link: HTMLInputElement): boolean {
    const document = link.ownerDocument;
    const focused = document.activeElement;
    const selection = document.getSelection();
    const ranges = selection
      ? Array.from({ length: selection.rangeCount }, (_, index) =>
          selection.getRangeAt(index).cloneRange(),
        )
      : [];
    const linkSelection = [link.selectionStart, link.selectionEnd] as const;
    const field =
      focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement
        ? focused
        : null;
    const fieldSelection = field
      ? ([field.selectionStart, field.selectionEnd, field.selectionDirection] as const)
      : null;

    link.focus({ preventScroll: true });
    link.select();
    link.setSelectionRange(0, link.value.length);
    let copied: boolean;
    try {
      // Legacy fallback only: execCommand also works on some non-secure LAN pages.
      copied = document.execCommand('copy') === true;
    } catch {
      copied = false;
    }
    // Leave the visible link selected when the browser requires manual copying.
    if (!copied) return false;

    if (linkSelection[0] !== null && linkSelection[1] !== null) {
      link.setSelectionRange(linkSelection[0], linkSelection[1]);
    }
    link.blur();
    if (focused instanceof HTMLElement && focused.isConnected) {
      focused.focus({ preventScroll: true });
    }
    if (selection) {
      selection.removeAllRanges();
      for (const range of ranges) {
        if (range.commonAncestorContainer.isConnected) selection.addRange(range);
      }
    }
    if (field?.isConnected && fieldSelection?.[0] != null && fieldSelection[1] !== null) {
      field.setSelectionRange(fieldSelection[0], fieldSelection[1], fieldSelection[2] ?? undefined);
    }
    return true;
  }
}
