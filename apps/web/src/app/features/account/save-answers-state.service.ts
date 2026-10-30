import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { FormControl } from '@angular/forms';
import type { PersonalAnswersState, SessionState } from '@soon/shared';
import { AccountService, type AccountReadAccess } from '../../core/account/account.service';
import { accountError } from '../../core/account/account-errors';
import { ambiguousSubmission, retryDelay } from '../../core/http/request-errors';
import { RoomApiService } from '../rooms/data-access/room-api.service';

interface SaveSnapshot {
  sessionId: string;
  access: AccountReadAccess;
  claim: PersonalAnswersState;
  room: SessionState | null;
}

interface SaveOperation {
  kind: 'save' | 'reconcile';
  sessionId: string;
  access: AccountReadAccess;
  owned: () => boolean;
}

/** One save page owns its requests, consent, uncertain result and retry deadline. */
@Injectable()
export class SaveAnswersStateService {
  private readonly accounts = inject(AccountService);
  private readonly api = inject(RoomApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly parameters = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  readonly id = computed(() => this.parameters().get('sessionId') ?? '');
  readonly consent = new FormControl(false, { nonNullable: true });
  private readonly snapshot = signal<SaveSnapshot | null>(null);
  private readonly currentSnapshot = computed(() => {
    const snapshot = this.snapshot();
    return snapshot?.sessionId === this.id() && this.accounts.hasReadAccess(snapshot.access)
      ? snapshot
      : null;
  });
  readonly room = computed(() => this.currentSnapshot()?.room ?? null);
  readonly claim = computed(() => this.currentSnapshot()?.claim ?? null);
  private readonly activeOperation = signal<SaveOperation | null>(null);
  readonly busy = computed(() => this.activeOperation() !== null);
  private readonly _loading = signal(true);
  readonly loading = this._loading.asReadonly();
  private readonly _uncertain = signal(false);
  readonly uncertain = this._uncertain.asReadonly();
  private readonly _coolingDown = signal(false);
  readonly coolingDown = this._coolingDown.asReadonly();
  private readonly _error = signal('');
  readonly error = this._error.asReadonly();
  private request = 0;
  private verification = 0;
  private cooldown: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // Entry and retry verify access; this effect is the single entry for reading page data.
    void this.refreshAccess();
    effect(() => {
      const id = this.id();
      const access = this.accounts.readAccess();
      const known = this.accounts.known();
      this.accounts.identityVersion();
      untracked(() => {
        this.request += 1;
        this.verification += 1;
        this.snapshot.set(null);
        this.consent.reset(false);
        this._uncertain.set(false);
        const operation = this.activeOperation();
        if (operation && !this.current(operation)) this.activeOperation.set(null);
        if (access) void this.loadSnapshot(id, access);
        else if (!known) void this.refreshAccess();
        else this._loading.set(false);
      });
    });
    this.destroyRef.onDestroy(() => {
      this.request += 1;
      this.verification += 1;
      this.activeOperation.set(null);
      this.snapshot.set(null);
      if (this.cooldown) clearTimeout(this.cooldown);
    });
  }

  async retry(): Promise<void> {
    if (this.busy() || this.loading() || this.coolingDown() || this.destroyRef.destroyed) return;
    if (this.uncertain()) await this.reconcile();
    else {
      this._error.set('');
      await this.refreshAccess();
    }
  }

  async submit(): Promise<void> {
    if (!this.consent.value || this.uncertain() || !this.room()) return;
    const operation = this.begin('save');
    if (!operation) return;
    this._error.set('');
    let reconcile = false;
    try {
      const claim = await this.accounts.save(operation.sessionId);
      if (!this.current(operation)) return;
      this.acceptClaim(claim);
    } catch (error) {
      if (!this.current(operation)) return;
      this.pause(error);
      if (ambiguousSubmission(error)) {
        this._uncertain.set(true);
        this._error.set('Проверяем, сохранились ли ответы.');
        reconcile = true;
      } else this._error.set(accountError(error));
    } finally {
      if (this.current(operation)) this.activeOperation.set(null);
    }
    if (reconcile) await this.reconcile();
  }

  private async refreshAccess(): Promise<void> {
    if (this.destroyRef.destroyed) return;
    const verification = ++this.verification;
    const id = this.id();
    const owned = this.accounts.captureMutation();
    this._loading.set(true);
    try {
      await this.accounts.refresh();
    } catch (error) {
      if (
        !this.destroyRef.destroyed &&
        verification === this.verification &&
        this.id() === id &&
        owned()
      ) {
        this._loading.set(false);
        this._error.set(accountError(error));
      }
    }
  }

  private async loadSnapshot(id: string, access: AccountReadAccess): Promise<void> {
    if (this.coolingDown()) {
      this._loading.set(false);
      return;
    }
    const request = ++this.request;
    const current = (): boolean =>
      !this.destroyRef.destroyed &&
      request === this.request &&
      this.id() === id &&
      this.accounts.hasReadAccess(access);
    this._loading.set(true);
    this._error.set('');
    try {
      const claim = await this.accounts.claimState(id);
      if (!current()) return;
      this.snapshot.set({ sessionId: id, access, claim, room: null });
      if (claim.status === 'available') {
        const room = await this.api.state(id);
        if (!current()) return;
        if (room.status === 'ready' && room.self.answers?.length === 5)
          this.snapshot.set({ sessionId: id, access, claim, room });
      }
    } catch (error) {
      if (!current()) return;
      this.snapshot.set(null);
      this._error.set(accountError(error));
      this.pause(error);
    } finally {
      if (current()) this._loading.set(false);
    }
  }

  private begin(kind: SaveOperation['kind']): SaveOperation | null {
    const access = this.accounts.readAccess();
    if (!access || this.busy() || this.coolingDown() || this.destroyRef.destroyed) return null;
    const operation = {
      kind,
      sessionId: this.id(),
      access,
      owned: this.accounts.captureMutation(),
    };
    this.activeOperation.set(operation);
    return operation;
  }

  private current(operation: SaveOperation): boolean {
    return (
      !this.destroyRef.destroyed &&
      this.activeOperation() === operation &&
      this.id() === operation.sessionId &&
      this.accounts.known() &&
      operation.owned() &&
      (operation.kind === 'save' || this.accounts.hasReadAccess(operation.access))
    );
  }

  private acceptClaim(claim: PersonalAnswersState): void {
    const access = this.accounts.readAccess();
    if (!access) return;
    const room = claim.status === 'available' ? this.room() : null;
    this.snapshot.set({ sessionId: this.id(), access, claim, room });
  }

  private async reconcile(): Promise<void> {
    const operation = this.begin('reconcile');
    if (!operation) return;
    try {
      const claim = await this.accounts.claimState(operation.sessionId);
      if (!this.current(operation)) return;
      this.acceptClaim(claim);
      this._uncertain.set(false);
      if (claim.status === 'saved') this._error.set('');
      else if (claim.status === 'available')
        this._error.set('Ответы ещё не сохранены. Можно повторить сохранение.');
      else
        this._error.set(
          claim.status === 'deleted'
            ? 'Личная запись уже удалена.'
            : 'Сохранение недоступно. Вернись к сравнению.',
        );
    } catch (error) {
      if (!this.current(operation)) return;
      this.pause(error);
      this._error.set(
        'Пока не удалось проверить сохранение. Восстанови подключение и повтори проверку.',
      );
    } finally {
      if (this.current(operation)) this.activeOperation.set(null);
    }
  }

  private pause(error: unknown): void {
    const delay = retryDelay(error);
    if (delay === null) return;
    this._coolingDown.set(true);
    if (this.cooldown) clearTimeout(this.cooldown);
    this.cooldown = setTimeout(() => this._coolingDown.set(false), delay);
  }
}
