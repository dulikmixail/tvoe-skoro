import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { RoomApiService } from '../data-access/room-api.service';
import { errorCode, errorMessage, unavailable } from '../../../core/http/request-errors';
import type { Invitation } from '@soon/shared';
import { BrowserStorageService } from '../../../core/browser-storage/browser-storage.service';

@Component({
  selector: 'app-invitation',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink],
  templateUrl: './invitation.component.html',
})
export class InvitationComponent implements OnInit {
  private readonly api = inject(RoomApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly storage = inject(BrowserStorageService);
  private readonly token = this.route.snapshot.paramMap.get('token') ?? '';
  protected readonly invitation = signal<Invitation | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly terminal = signal(false);
  protected readonly full = signal(false);
  ngOnInit(): void {
    void this.load();
  }
  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const invitation = await this.api.invitation(this.token);
      if (invitation.action === 'resume' && invitation.sessionId) {
        this.storage.remember(invitation.sessionId, invitation.expiresAt);
        await this.router.navigate(['/s', invitation.sessionId], { replaceUrl: true });
      } else if (invitation.action === 'unavailable') {
        this.full.set(true);
        this.terminal.set(true);
      } else this.invitation.set(invitation);
    } catch (error) {
      this.error.set(errorMessage(error));
      this.terminal.set(unavailable(error));
    } finally {
      this.loading.set(false);
    }
  }
  async join(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const result = await this.api.join(this.token);
      if (this.invitation()) this.storage.remember(result.sessionId, this.invitation()!.expiresAt);
      await this.router.navigate(['/s', result.sessionId], { replaceUrl: true });
    } catch (error) {
      this.error.set(errorMessage(error));
      this.full.set(errorCode(error) === 'SESSION_FULL');
      this.terminal.set(this.full() || unavailable(error));
    } finally {
      this.busy.set(false);
    }
  }
}
