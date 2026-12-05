import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { PersonalAnswersState } from '../../../../../packages/shared/src';
import {
  isUuid,
  validateAccountDeletion,
  validateSaveConsent,
} from '../../../../../packages/shared/src';
import type { PoolClient } from 'pg';
import { Database } from '../../infrastructure/database/database';
import { ApiError, expired, unavailable } from '../../common/http/errors';
import { questionsFor } from '../rooms/questions';
import type { AuthSession } from '../auth/auth.types';
import type { GuestRow } from '../guest/guest.types';
import type { ParticipantRow, SessionRow } from '../rooms/rooms.types';

interface PersonalStateRow {
  id: string;
  deleted_at: Date | null;
}
function savedState(row: PersonalStateRow): PersonalAnswersState {
  return row.deleted_at ? { status: 'deleted' } : { status: 'saved', entryId: row.id };
}

@Injectable()
export class AccountsService {
  constructor(@Inject(Database) private readonly database: Database) {}
  private async lockAccount(client: PoolClient, session: AuthSession): Promise<void> {
    const account = await client.query('SELECT id FROM accounts WHERE id = $1 FOR UPDATE', [
      session.account_id,
    ]);
    const active = await client.query(
      'SELECT id FROM account_sessions WHERE id = $1 AND account_id = $2 AND expires_at > now()',
      [session.id, session.account_id],
    );
    if (!account.rowCount || !active.rowCount)
      throw new ApiError(
        401,
        'ACCOUNT_SESSION_REQUIRED',
        'Войди в аккаунт, чтобы открыть личные ответы.',
      );
  }
  async deleteEntry(session: AuthSession, id: string): Promise<void> {
    if (!isUuid(id)) return;
    await this.database.transaction(async (client) => {
      await this.lockAccount(client, session);
      // Retain only a short tombstone while this live room exists, preventing
      // an ambiguous retry or another tab from silently restoring deleted data.
      await client.query(
        'UPDATE personal_answers SET questions = NULL, answers = NULL, deleted_at = now() WHERE account_id = $1 AND id = $2 AND deleted_at IS NULL',
        [session.account_id, id],
      );
    });
  }
  async deleteAccount(session: AuthSession, body: unknown): Promise<void> {
    validateAccountDeletion(body);
    await this.database.transaction(async (client) => {
      if (session.email)
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 726301911))', [
          `auth-email:${session.email}`,
        ]);
      await this.lockAccount(client, session);
      // Also invalidate old pending codes and erase the email from challenges.
      if (session.email)
        await client.query('DELETE FROM email_challenges WHERE email = $1', [session.email]);
      await client.query('DELETE FROM accounts WHERE id = $1', [session.account_id]);
    });
  }
  private claimedElsewhere(): never {
    throw new ApiError(
      409,
      'PARTICIPATION_CLAIMED',
      'Эти ответы уже сохранены в другом аккаунте. Мы не стали менять привязку.',
    );
  }
  async state(
    session: AuthSession,
    id: string,
    guest: GuestRow | null,
  ): Promise<PersonalAnswersState> {
    if (!isUuid(id)) unavailable();
    const existing = (
      await this.database.pool.query<PersonalStateRow & { source_participant_id: string }>(
        'SELECT id, deleted_at, source_participant_id FROM personal_answers WHERE account_id = $1 AND source_session_id = $2',
        [session.account_id, id],
      )
    ).rows[0];
    const room = (
      await this.database.pool.query<Pick<SessionRow, 'expires_at'>>(
        'SELECT expires_at FROM sessions WHERE id = $1',
        [id],
      )
    ).rows[0];
    const participants = room
      ? (
          await this.database.pool.query<
            Pick<ParticipantRow, 'id' | 'guest_id' | 'account_id' | 'submitted_at'>
          >(
            'SELECT id, guest_id, account_id, submitted_at FROM participants WHERE session_id = $1',
            [id],
          )
        ).rows
      : [];
    const original = participants.find((value) => value.guest_id === guest?.id);
    if (original?.account_id && original.account_id !== session.account_id) this.claimedElsewhere();
    if (original && existing && existing.source_participant_id === original.id)
      return savedState(existing);
    // A previous explicit claim is sufficient to reconcile after room expiry,
    // cleanup, or loss of the original guest cookie on another device.
    if (!original && existing) return savedState(existing);
    if (!original)
      throw new ApiError(
        403,
        'GUEST_PROOF_REQUIRED',
        'Для сохранения открой этот раунд в браузере, где отвечал.',
      );
    if (!room || room.expires_at.getTime() <= Date.now()) expired();
    return {
      status:
        participants.length === 2 && participants.every((value) => value.submitted_at !== null)
          ? 'available'
          : 'unavailable',
    };
  }
  async save(
    session: AuthSession,
    id: string,
    guest: GuestRow | null,
    body: unknown,
  ): Promise<PersonalAnswersState> {
    validateSaveConsent(body);
    if (!isUuid(id)) unavailable();
    if (!guest)
      throw new ApiError(
        403,
        'GUEST_PROOF_REQUIRED',
        'Для сохранения открой этот раунд в браузере, где отвечал.',
      );
    return this.database.transaction(async (client) => {
      await this.lockAccount(client, session);
      const room = (
        await client.query<SessionRow>('SELECT * FROM sessions WHERE id = $1 FOR UPDATE', [id])
      ).rows[0];
      if (!room) unavailable();
      const participants = (
        await client.query<ParticipantRow>(
          'SELECT * FROM participants WHERE session_id = $1 ORDER BY slot',
          [id],
        )
      ).rows;
      const self = participants.find((value) => value.guest_id === guest.id);
      const proof = await client.query(
        'SELECT id FROM guests WHERE id = $1 AND expires_at > now()',
        [guest.id],
      );
      if (!self || !proof.rowCount)
        throw new ApiError(
          403,
          'GUEST_PROOF_REQUIRED',
          'Для сохранения открой этот раунд в браузере, где отвечал.',
        );
      if (self.account_id && self.account_id !== session.account_id) this.claimedElsewhere();
      if (
        participants.some(
          (value) => value.id !== self.id && value.account_id === session.account_id,
        )
      )
        throw new ApiError(
          409,
          'ACCOUNT_ALREADY_IN_ROOM',
          'Этот аккаунт уже связан с другим участием в этом раунде. Сохранить оба участия нельзя.',
        );
      const previous = (
        await client.query<PersonalStateRow & { account_id: string }>(
          'SELECT id, deleted_at, account_id FROM personal_answers WHERE source_participant_id = $1',
          [self.id],
        )
      ).rows[0];
      if (previous) {
        if (previous.account_id !== session.account_id) this.claimedElsewhere();
        if (previous.deleted_at)
          throw new ApiError(
            409,
            'ARCHIVE_DELETED',
            'Эта личная запись была удалена. Мы не стали создавать её заново.',
          );
        return savedState(previous);
      }
      if (room.expires_at.getTime() <= Date.now()) expired();
      if (participants.length !== 2 || participants.some((value) => value.submitted_at === null))
        throw new ApiError(
          409,
          'RESULTS_NOT_READY',
          'Сначала оба участника должны отправить ответы.',
        );
      const entryId = randomUUID();
      await client.query('UPDATE participants SET account_id = $2 WHERE id = $1', [
        self.id,
        session.account_id,
      ]);
      await client.query(
        `INSERT INTO personal_answers (
          id, account_id, source_session_id, source_participant_id,
          question_set_version, questions, answers, completed_at, room_expires_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6::jsonb, $7::jsonb,
          (SELECT max(submitted_at) FROM participants WHERE session_id = $3), $8
        )`,
        [
          entryId,
          session.account_id,
          id,
          self.id,
          room.question_set_version,
          JSON.stringify(questionsFor(room.question_set_version)),
          JSON.stringify(self.answers),
          room.expires_at,
        ],
      );
      return { status: 'saved', entryId };
    });
  }
}
