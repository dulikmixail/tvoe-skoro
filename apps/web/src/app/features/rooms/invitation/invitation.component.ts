import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  afterRenderEffect,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { RoomApiService } from '../data-access/room-api.service';
import { errorCode, errorMessage, unavailable } from '../../../core/http/request-errors';
import type { Invitation } from '@soon/shared';
import { roomThemeForVersion } from '@soon/shared';
import { themeArtwork, themeTitle } from '../../../shared/themes/theme-presentation';
import { BrowserStorageService } from '../../../core/browser-storage/browser-storage.service';

@Component({
  selector: 'app-invitation',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink],
  templateUrl: './invitation.component.html',
  styleUrl: './invitation.component.css',
})
export class InvitationComponent implements OnInit {
  private readonly api = inject(RoomApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly storage = inject(BrowserStorageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly token = this.route.snapshot.paramMap.get('token') ?? '';
  protected readonly invitation = signal<Invitation | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly terminal = signal(false);
  protected readonly full = signal(false);
  protected readonly themeTitle = themeTitle;

  constructor() {
    afterRenderEffect(() => {
      if (!this.loading())
        this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  protected artwork(version: string): string {
    const theme = roomThemeForVersion(version);
    return theme ? themeArtwork(theme.id) : 'assets/skoriki/club-pair.svg';
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const invitation = await this.api.invitation(this.token);
      if (this.destroyRef.destroyed) return;
      if (invitation.action === 'resume' && invitation.sessionId) {
        this.storage.remember(
          invitation.sessionId,
          invitation.expiresAt,
          'answering',
          invitation.questionSetVersion,
        );
        await this.router.navigate(['/s', invitation.sessionId], { replaceUrl: true });
      } else if (invitation.action === 'unavailable') {
        this.full.set(true);
        this.terminal.set(true);
      } else this.invitation.set(invitation);
    } catch (error) {
      if (this.destroyRef.destroyed) return;
      this.error.set(errorMessage(error));
      this.terminal.set(unavailable(error));
    } finally {
      if (!this.destroyRef.destroyed) this.loading.set(false);
    }
  }

  protected async join(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const result = await this.api.join(this.token);
      if (this.destroyRef.destroyed) return;
      const invitation = this.invitation();
      if (invitation)
        this.storage.remember(
          result.sessionId,
          invitation.expiresAt,
          'answering',
          invitation.questionSetVersion,
        );
      await this.router.navigate(['/s', result.sessionId], { replaceUrl: true });
    } catch (error) {
      if (this.destroyRef.destroyed) return;
      this.error.set(errorMessage(error));
      this.full.set(errorCode(error) === 'SESSION_FULL');
      this.terminal.set(this.full() || unavailable(error));
    } finally {
      if (!this.destroyRef.destroyed) this.busy.set(false);
    }
  }
}
