import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  afterRenderEffect,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { PersonalAnswersState, SessionState } from '@soon/shared';
import { AccountService } from '../../core/account/account.service';
import { accountError } from '../../core/account/account-errors';
import { RoomApiService } from '../rooms/data-access/room-api.service';
import { ambiguousSubmission, retryDelay } from '../../core/http/request-errors';
import { formatRange, phrase } from '../../shared/time/time-format';

@Component({
  selector: 'app-save-answers',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, ReactiveFormsModule, RouterLink],
  templateUrl: './save-answers.component.html',
})
export class SaveAnswersComponent implements OnInit {
  protected readonly accounts = inject(AccountService);
  private readonly api = inject(RoomApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly id = this.route.snapshot.paramMap.get('sessionId') ?? '';
  protected readonly room = signal<SessionState | null>(null);
  protected readonly claim = signal<PersonalAnswersState | null>(null);
  protected readonly consent = new FormControl(false, { nonNullable: true });
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly uncertain = signal(false);
  protected readonly coolingDown = signal(false);
  protected readonly error = signal('');
  protected readonly phrase = phrase;
  private operation = 0;
  private cooldown: ReturnType<typeof setTimeout> | null = null;
  private initialized = false;

  constructor() {
    afterRenderEffect(() => {
      if (!this.loading() && this.accounts.known())
        this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    });
    effect(() => {
      const known = this.accounts.known();
      this.accounts.identityVersion();
      this.accounts.dataVersion();
      if (!this.initialized) return;
      untracked(() => {
        this.operation += 1;
        this.busy.set(false);
        this.room.set(null);
        this.claim.set(null);
        this.consent.reset(false);
        this.uncertain.set(false);
        if (known) void this.load(false);
        else {
          this.loading.set(true);
          void this.checkAccess(this.operation);
        }
      });
    });
    this.destroyRef.onDestroy(() => {
      this.operation += 1;
      if (this.cooldown) clearTimeout(this.cooldown);
    });
  }

  ngOnInit(): void {
    this.initialized = true;
    void this.load();
  }

  protected async load(refreshAccess = true): Promise<void> {
    if (this.destroyRef.destroyed) return;
    if (this.coolingDown()) {
      // A freshness check can finish during Retry-After; no data request is running.
      this.loading.set(false);
      return;
    }
    const operation = ++this.operation;
    this.loading.set(true);
    this.error.set('');
    try {
      if (refreshAccess) {
        await this.accounts.refresh();
        return;
      }
      if (this.destroyRef.destroyed || operation !== this.operation) return;
      const accountId = this.accounts.account()?.id;
      if (!accountId) {
        this.room.set(null);
        this.claim.set(null);
        return;
      }
      const claim = await this.accounts.claimState(this.id);
      if (!this.current(operation, accountId)) return;
      this.claim.set(claim);
      if (claim.status === 'available') {
        const room = await this.api.state(this.id);
        if (!this.current(operation, accountId)) return;
        if (room.status === 'ready' && room.self.answers?.length === 5) this.room.set(room);
      } else this.room.set(null);
    } catch (error) {
      if (this.destroyRef.destroyed || operation !== this.operation) return;
      this.room.set(null);
      this.claim.set(null);
      this.error.set(accountError(error));
      this.pause(error);
    } finally {
      if (!this.destroyRef.destroyed && operation === this.operation) this.loading.set(false);
    }
  }

  protected answer(questionId: string): string {
    const answer = this.room()?.self.answers?.find((value) => value.questionId === questionId);
    return answer ? formatRange(answer) : '—';
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (
      !this.consent.value ||
      this.busy() ||
      this.uncertain() ||
      this.coolingDown() ||
      !this.room()
    )
      return;
    const operation = ++this.operation;
    const accountId = this.accounts.account()?.id;
    if (!accountId) return;
    this.busy.set(true);
    this.error.set('');
    let reconcile = false;
    try {
      const claim = await this.accounts.save(this.id);
      if (!this.current(operation, accountId)) return;
      this.claim.set(claim);
      this.room.set(null);
    } catch (error) {
      if (!this.current(operation, accountId)) return;
      this.pause(error);
      if (ambiguousSubmission(error)) {
        this.uncertain.set(true);
        this.error.set('Проверяем, сохранились ли ответы.');
        reconcile = true;
      } else this.error.set(accountError(error));
    } finally {
      if (this.current(operation, accountId)) this.busy.set(false);
    }
    if (reconcile) await this.reconcile();
  }

  protected async reconcile(): Promise<void> {
    if (this.busy() || this.coolingDown()) return;
    const operation = ++this.operation;
    const accountId = this.accounts.account()?.id;
    this.busy.set(true);
    try {
      const claim = await this.accounts.claimState(this.id);
      if (!this.current(operation, accountId)) return;
      this.claim.set(claim);
      this.uncertain.set(false);
      if (claim.status === 'saved') {
        this.room.set(null);
        this.error.set('');
      } else if (claim.status === 'available')
        this.error.set('Ответы ещё не сохранены. Можно повторить сохранение.');
      else {
        this.room.set(null);
        this.error.set(
          claim.status === 'deleted'
            ? 'Личная запись уже удалена.'
            : 'Сохранение недоступно. Вернись к сравнению.',
        );
      }
    } catch (error) {
      if (!this.current(operation, accountId)) return;
      this.pause(error);
      this.error.set(
        'Пока не удалось проверить сохранение. Восстанови подключение и повтори проверку.',
      );
    } finally {
      if (this.current(operation, accountId)) this.busy.set(false);
    }
  }

  private current(operation: number, accountId: string | undefined): boolean {
    return (
      !this.destroyRef.destroyed &&
      operation === this.operation &&
      accountId === this.accounts.account()?.id
    );
  }

  private pause(error: unknown): void {
    const delay = retryDelay(error);
    if (delay === null) return;
    this.coolingDown.set(true);
    if (this.cooldown) clearTimeout(this.cooldown);
    this.cooldown = setTimeout(() => this.coolingDown.set(false), delay);
  }

  private async checkAccess(operation: number): Promise<void> {
    try {
      await this.accounts.refresh();
    } catch (error) {
      if (this.destroyRef.destroyed || operation !== this.operation) return;
      this.loading.set(false);
      this.error.set(accountError(error));
    }
  }
}
