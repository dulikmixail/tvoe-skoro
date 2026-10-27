import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { DEFAULT_ROOM_THEME_ID } from '@soon/shared';
import type { RoomThemeId } from '@soon/shared';
import { RoomApiService } from '../rooms/data-access/room-api.service';
import { errorMessage } from '../../core/http/request-errors';
import { BrowserStorageService } from '../../core/browser-storage/browser-storage.service';
import { ThemePickerComponent } from '../../shared/themes/theme-picker.component';
import { themeTitle } from '../../shared/themes/theme-presentation';

@Component({
  selector: 'app-home',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DatePipe, ThemePickerComponent],
  templateUrl: './home.component.html',
  styleUrl: './home.component.css',
})
export class HomeComponent {
  private readonly api = inject(RoomApiService);
  private readonly router = inject(Router);
  private readonly storage = inject(BrowserStorageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly rooms = signal(this.storage.rooms());
  protected readonly selectedTheme = signal<RoomThemeId>(DEFAULT_ROOM_THEME_ID);
  protected readonly themeTitle = themeTitle;
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    afterNextRender(() =>
      this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true }),
    );
  }

  protected async create(): Promise<void> {
    if (this.busy()) return;
    const themeId = this.selectedTheme();
    this.busy.set(true);
    this.error.set('');
    try {
      const result = await this.api.create(themeId === DEFAULT_ROOM_THEME_ID ? undefined : themeId);
      if (this.destroyRef.destroyed) return;
      this.storage.remember(
        result.sessionId,
        result.expiresAt,
        'answering',
        result.questionSetVersion,
      );
      await this.router.navigate(['/s', result.sessionId]);
    } catch (error) {
      if (!this.destroyRef.destroyed) this.error.set(errorMessage(error));
    } finally {
      if (!this.destroyRef.destroyed) this.busy.set(false);
    }
  }
}
