import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { RoomApiService } from '../rooms/data-access/room-api.service';
import { errorMessage } from '../../core/http/request-errors';
import { BrowserStorageService } from '../../core/browser-storage/browser-storage.service';

@Component({
  selector: 'app-home',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DatePipe],
  templateUrl: './home.component.html',
})
export class HomeComponent {
  private readonly api = inject(RoomApiService);
  private readonly router = inject(Router);
  private readonly storage = inject(BrowserStorageService);
  protected readonly rooms = signal(this.storage.rooms());
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  async create(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const result = await this.api.create();
      this.storage.remember(result.sessionId, result.expiresAt);
      await this.router.navigate(['/s', result.sessionId]);
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
