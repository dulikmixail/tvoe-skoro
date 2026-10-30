import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  Answer,
  MinuteRange,
  PersonalAnswers,
  PersonalAnswersList,
  PersonalAnswersState,
  PersonalAnswersSummary,
  PersonalDictionaryPage,
  PersonalHistoryPage,
  Question,
} from '../../../../../packages/shared/src/index';
import {
  ROOM_THEMES,
  isHistoryQuestionId,
  isUuid,
  validateAccountDeletion,
  validatePersonalAnswersQuery,
  validatePersonalDictionaryQuery,
  validatePersonalHistoryQuery,
  validateSaveConsent,
} from '../../../../../packages/shared/src/index';
import type { PoolClient } from 'pg';
import { Database } from '../../infrastructure/database/database';
import { ApiError, expired, unavailable } from '../../common/http/errors';
import { questionsFor } from '../rooms/questions';
import type { AuthSession } from '../auth/auth.types';
import type { GuestRow } from '../guest/guest.types';
import type { ParticipantRow, SessionRow } from '../rooms/rooms.types';

// The exact JavaScript \s set, rather than PostgreSQL's locale-dependent space class.
const DICTIONARY_WHITESPACE =
  '[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+';
// Explicit Russian folding also works when the database locale only lowercases ASCII.
// The final quote characters have no counterparts, so translate removes them.
const DICTIONARY_FOLD_FROM = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯё«»"';
const DICTIONARY_FOLD_TO = 'абвгдеежзийклмнопрстуфхцчшщъыьэюяе';
interface PersonalSummaryRow {
  id: string;
  source_session_id: string;
  question_set_version: string;
  saved_at: Date;
  completed_at: Date;
  room_expires_at: Date;
}
interface PersonalSnapshotRow extends PersonalSummaryRow {
  questions: Question[];
  answers: Answer[];
}
interface PersonalStateRow {
  id: string;
  deleted_at: Date | null;
}
interface HistoryContext {
  question_set_version: string;
  question: Question;
  cursor_valid: boolean;
}
type HistoryRow = HistoryContext &
  (
    | { entry_id: string; completed_at: Date; answer: unknown }
    | { entry_id: null; completed_at: null; answer: null }
  );
function summary(row: PersonalSummaryRow): PersonalAnswersSummary {
  return {
    id: row.id,
    questionSetVersion: row.question_set_version,
    savedAt: row.saved_at.toISOString(),
    completedAt: row.completed_at.toISOString(),
    sourceSessionId: row.source_session_id,
    roomExpiresAt: row.room_expires_at.toISOString(),
  };
}
function savedState(row: PersonalStateRow): PersonalAnswersState {
  return row.deleted_at ? { status: 'deleted' } : { status: 'saved', entryId: row.id };
}
function snapshot(row: PersonalSnapshotRow): PersonalAnswers {
  return { ...summary(row), questions: row.questions, answers: row.answers };
}
function historyRange(value: unknown, question: Question): MinuteRange | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { minMinutes, maxMinutes } = value as Record<string, unknown>;
  if (
    typeof minMinutes !== 'number' ||
    typeof maxMinutes !== 'number' ||
    !Number.isInteger(minMinutes) ||
    !Number.isInteger(maxMinutes) ||
    !Number.isInteger(question.minMinutes) ||
    !Number.isInteger(question.maxMinutes) ||
    !Number.isInteger(question.step) ||
    question.step <= 0 ||
    minMinutes < question.minMinutes ||
    maxMinutes > question.maxMinutes ||
    minMinutes > maxMinutes ||
    minMinutes % question.step !== 0 ||
    maxMinutes % question.step !== 0
  )
    return null;
  return { minMinutes, maxMinutes };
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
  private async archiveCursor(session: AuthSession, before?: string) {
    if (!before) return undefined;
    // A retained tombstone remains a valid cursor; do not truncate PostgreSQL micros.
    const cursor = (
      await this.database.pool.query<{ id: string; saved_at: string }>(
        'SELECT id, saved_at::text AS saved_at FROM personal_answers WHERE account_id = $1 AND id = $2',
        [session.account_id, before],
      )
    ).rows[0];
    if (!cursor) return this.missingEntry();
    return cursor;
  }
  async list(session: AuthSession, query: unknown = {}): Promise<PersonalAnswersList> {
    const { before } = validatePersonalAnswersQuery(query);
    const cursor = await this.archiveCursor(session, before);
    const rows = (
      await this.database.pool.query<PersonalSummaryRow>(
        `SELECT id, question_set_version, saved_at, completed_at, source_session_id, room_expires_at
         FROM personal_answers WHERE account_id = $1 AND deleted_at IS NULL
           ${cursor ? 'AND (saved_at < $2::timestamptz OR (saved_at = $2::timestamptz AND id > $3::uuid))' : ''}
         ORDER BY saved_at DESC, id ASC LIMIT 11`,
        cursor ? [session.account_id, cursor.saved_at, cursor.id] : [session.account_id],
      )
    ).rows;
    const entries = rows.slice(0, 10).map(summary);
    return { entries, nextCursor: rows.length > 10 ? entries[entries.length - 1].id : null };
  }
  async dictionary(session: AuthSession, query: unknown = {}): Promise<PersonalDictionaryPage> {
    const { before, q, themeId } = validatePersonalDictionaryQuery(query);
    const cursor = await this.archiveCursor(session, before);
    const values: unknown[] = [session.account_id];
    const filters = ['account_id = $1', 'deleted_at IS NULL'];
    if (cursor) {
      values.push(cursor.saved_at, cursor.id);
      filters.push(
        '(saved_at < $2::timestamptz OR (saved_at = $2::timestamptz AND id > $3::uuid))',
      );
    }
    if (themeId) {
      values.push(
        ROOM_THEMES.filter((theme) => theme.id === themeId).map(
          (theme) => theme.questionSetVersion,
        ),
      );
      filters.push(`question_set_version = ANY($${values.length}::text[])`);
    }
    if (q) {
      const first = values.length + 1;
      values.push(q, DICTIONARY_WHITESPACE, DICTIONARY_FOLD_FROM, DICTIONARY_FOLD_TO);
      // Match the same saved phrase as dictionaryPhrase/normalizeDictionarySearch.
      // strpos treats percent, underscore and apostrophe as literal search characters.
      filters.push(`EXISTS (
        SELECT 1 FROM jsonb_array_elements(questions) AS saved_question(value)
        WHERE strpos(
          btrim(regexp_replace(
            translate(lower(COALESCE(
              substring(saved_question.value ->> 'context' FROM '«[^»]+»'),
              saved_question.value ->> 'text'
            )), $${first + 2}::text, $${first + 3}::text),
            $${first + 1}::text, ' ', 'g'
          )), $${first}::text
        ) > 0
      )`);
    }
    const rows = (
      await this.database.pool.query<PersonalSnapshotRow>(
        `SELECT id, question_set_version, saved_at, completed_at, source_session_id, room_expires_at, questions, answers
         FROM personal_answers WHERE ${filters.join(' AND ')} ORDER BY saved_at DESC, id ASC LIMIT 11`,
        values,
      )
    ).rows;
    const entries = rows.slice(0, 10).map(snapshot);
    return {
      entries,
      nextCursor: rows.length > 10 ? entries[entries.length - 1].id : null,
    };
  }
  async detail(session: AuthSession, id: string): Promise<PersonalAnswers> {
    if (!isUuid(id)) return this.missingEntry();
    const row = (
      await this.database.pool.query<PersonalSnapshotRow>(
        `SELECT id, question_set_version, saved_at, completed_at, source_session_id, room_expires_at, questions, answers
         FROM personal_answers WHERE account_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [session.account_id, id],
      )
    ).rows[0];
    if (!row) return this.missingEntry();
    return snapshot(row);
  }
  async history(
    session: AuthSession,
    entryId: string,
    questionId: string,
    query: unknown = {},
  ): Promise<PersonalHistoryPage> {
    const { before } = validatePersonalHistoryQuery(query);
    if (!isUuid(entryId) || !isHistoryQuestionId(questionId)) return this.missingEntry();
    // Anchor, exact situation, cursor and page share one PostgreSQL statement snapshot.
    // A history cursor must retain its question: an erased tombstone cannot prove a match.
    const rows = (
      await this.database.pool.query<HistoryRow>(
        `WITH anchor AS (
          SELECT personal.question_set_version, saved_question.value AS question
          FROM personal_answers AS personal
          CROSS JOIN LATERAL jsonb_array_elements(personal.questions) AS saved_question(value)
          WHERE personal.account_id = $1 AND personal.id = $2 AND personal.deleted_at IS NULL
            AND saved_question.value -> 'id' = to_jsonb($3::text)
          LIMIT 1
        ), matching AS NOT MATERIALIZED (
          SELECT personal.id, personal.completed_at, personal.answers
          FROM personal_answers AS personal CROSS JOIN anchor
          WHERE personal.account_id = $1 AND personal.deleted_at IS NULL
            AND personal.question_set_version COLLATE "C" = anchor.question_set_version COLLATE "C"
            AND EXISTS (
              SELECT 1 FROM jsonb_array_elements(personal.questions) AS saved_question(value)
              WHERE saved_question.value @> jsonb_build_object(
                'id', anchor.question -> 'id',
                'context', anchor.question -> 'context',
                'text', anchor.question -> 'text',
                'minMinutes', anchor.question -> 'minMinutes',
                'maxMinutes', anchor.question -> 'maxMinutes',
                'step', anchor.question -> 'step'
              )
            )
        ), history_cursor AS (
          SELECT id, completed_at::text AS completed_at FROM matching WHERE id = $4::uuid
        ), history_page AS (
          SELECT matching.* FROM matching LEFT JOIN history_cursor ON true
          WHERE $4::uuid IS NULL OR (
            matching.completed_at < history_cursor.completed_at::timestamptz OR
            (matching.completed_at = history_cursor.completed_at::timestamptz AND matching.id > history_cursor.id)
          )
          ORDER BY matching.completed_at DESC, matching.id ASC LIMIT 11
        )
        SELECT anchor.question_set_version, anchor.question,
          ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM history_cursor)) AS cursor_valid,
          history_page.id AS entry_id, history_page.completed_at,
          (SELECT saved_answer.value
            FROM jsonb_array_elements(history_page.answers) AS saved_answer(value)
            WHERE saved_answer.value -> 'questionId' = to_jsonb($3::text)
            LIMIT 1) AS answer
        FROM anchor LEFT JOIN history_page ON true
        ORDER BY history_page.completed_at DESC, history_page.id ASC`,
        [session.account_id, entryId, questionId, before ?? null],
      )
    ).rows;
    const anchor = rows[0];
    if (!anchor || !anchor.cursor_valid) return this.missingEntry();
    const page = rows.filter((row) => row.entry_id !== null);
    const entries = page.slice(0, 10).map((row) => ({
      entryId: row.entry_id,
      completedAt: row.completed_at.toISOString(),
      answer: historyRange(row.answer, anchor.question),
    }));
    return {
      questionSetVersion: anchor.question_set_version,
      question: anchor.question,
      entries,
      nextCursor: page.length > 10 ? entries[entries.length - 1].entryId : null,
    };
  }
  private missingEntry(): never {
    throw new ApiError(404, 'PERSONAL_ANSWERS_NOT_FOUND', 'Эти личные ответы недоступны.');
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
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 726301911))', [
        `auth-email:${session.email}`,
      ]);
      await this.lockAccount(client, session);
      // Also invalidate old pending codes and erase the email from challenges.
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
      const completedAt = new Date(
        Math.max(...participants.map((value) => value.submitted_at!.getTime())),
      );
      await client.query('UPDATE participants SET account_id = $2 WHERE id = $1', [
        self.id,
        session.account_id,
      ]);
      await client.query(
        'INSERT INTO personal_answers (id, account_id, source_session_id, source_participant_id, question_set_version, questions, answers, completed_at, room_expires_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)',
        [
          entryId,
          session.account_id,
          id,
          self.id,
          room.question_set_version,
          JSON.stringify(questionsFor(room.question_set_version)),
          JSON.stringify(self.answers),
          completedAt,
          room.expires_at,
        ],
      );
      return { status: 'saved', entryId };
    });
  }
}
