import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { ApiError, expired, unavailable } from '../../common/http/errors';
import type { Config } from '../../infrastructure/config/config';
import { APP_CONFIG } from '../../infrastructure/config/config.module';
import { Database } from '../../infrastructure/database/database';
import { GuestService } from '../guest/guest.service';
import { questionsFor } from './questions';
import {
  compareRanges,
  isUuid,
  validateCreateSession,
  validateSubmission,
} from '../../../../../packages/shared/src/index';
import type {
  CreatedSession,
  Invitation,
  SessionResults,
  SessionState,
} from '../../../../../packages/shared/src/index';
import type { GuestRow } from '../guest/guest.types';
import type { ParticipantRow, RoomIdentity, SessionRow } from './rooms.types';

type Connection = Pool | PoolClient;
interface Room {
  session: SessionRow;
  participants: ParticipantRow[];
  self: ParticipantRow;
}

@Injectable()
export class RoomsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(GuestService) private readonly guests: GuestService,
    @Inject(APP_CONFIG) private readonly config: Config,
  ) {}
  private active(session: SessionRow): void {
    if (session.expires_at.getTime() <= Date.now()) expired();
  }
  private inviteUrl(session: SessionRow): string {
    return `${this.config.appOrigin}/join/${session.invite_token}`;
  }
  async create(
    guest: GuestRow,
    body?: unknown,
  ): Promise<{ body: CreatedSession; guestExpiresAt: Date }> {
    const theme = validateCreateSession(body);
    return this.database.transaction(async (client) => {
      const guestExpiresAt = await this.guests.renew(client, guest);
      const result = await client.query<SessionRow>(
        "INSERT INTO sessions (id, question_set_version, invite_token, expires_at) VALUES ($1, $2, $3, now() + ($4::double precision * interval '1 hour')) RETURNING *",
        [
          randomUUID(),
          theme.questionSetVersion,
          randomBytes(32).toString('base64url'),
          this.config.roomLifetimeHours,
        ],
      );
      const session = result.rows[0];
      await client.query(
        'INSERT INTO participants (id, session_id, guest_id, slot) VALUES ($1, $2, $3, 1)',
        [randomUUID(), session.id, guest.id],
      );
      return {
        body: {
          sessionId: session.id,
          inviteUrl: this.inviteUrl(session),
          expiresAt: session.expires_at.toISOString(),
          questionSetVersion: session.question_set_version,
        },
        guestExpiresAt,
      };
    });
  }
  private async invitationRoom(
    token: string,
    connection: Connection,
    lock = false,
  ): Promise<SessionRow> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token))
      throw new ApiError(404, 'INVITATION_UNAVAILABLE', 'Ссылка недействительна или истекла.');
    const result = await connection.query<SessionRow>(
      `SELECT * FROM sessions WHERE invite_token = $1${lock ? ' FOR UPDATE' : ''}`,
      [token],
    );
    if (!result.rows[0])
      throw new ApiError(404, 'INVITATION_UNAVAILABLE', 'Ссылка недействительна или истекла.');
    this.active(result.rows[0]);
    return result.rows[0];
  }
  async invitation(
    token: string,
    guest: GuestRow | null,
    accountId: string | null = null,
  ): Promise<Invitation> {
    const session = await this.invitationRoom(token, this.database.pool);
    const participants = (
      await this.database.pool.query<Pick<ParticipantRow, 'guest_id' | 'slot' | 'account_id'>>(
        'SELECT guest_id, slot, account_id FROM participants WHERE session_id = $1',
        [session.id],
      )
    ).rows;
    const self =
      participants.find((participant) => participant.guest_id === guest?.id) ??
      participants.find(
        (participant) => accountId !== null && participant.account_id === accountId,
      );
    return {
      expiresAt: session.expires_at.toISOString(),
      questionSetVersion: session.question_set_version,
      action: self
        ? 'resume'
        : participants.some((participant) => participant.slot === 2)
          ? 'unavailable'
          : 'join',
      ...(self ? { sessionId: session.id } : {}),
    };
  }
  async join(
    token: string,
    guest: GuestRow,
    accountId: string | null = null,
  ): Promise<{ body: { sessionId: string }; guestExpiresAt: Date }> {
    return this.database.transaction(async (client) => {
      const session = await this.invitationRoom(token, client, true);
      const participants = (
        await client.query<ParticipantRow>('SELECT * FROM participants WHERE session_id = $1', [
          session.id,
        ])
      ).rows;
      const existing =
        participants.find((participant) => participant.guest_id === guest.id) ??
        participants.find(
          (participant) => accountId !== null && participant.account_id === accountId,
        );
      if (!existing) {
        if (participants.some((participant) => participant.slot === 2))
          throw new ApiError(409, 'SESSION_FULL', 'Место уже занято другим участником.');
        await client.query(
          'INSERT INTO participants (id, session_id, guest_id, slot) VALUES ($1, $2, $3, 2)',
          [randomUUID(), session.id, guest.id],
        );
      }
      const guestExpiresAt = await this.guests.renew(client, guest);
      return { body: { sessionId: session.id }, guestExpiresAt };
    });
  }
  private async room(
    id: string,
    identity: GuestRow | RoomIdentity,
    connection: Connection,
    lock = false,
  ): Promise<Room> {
    if (!isUuid(id)) unavailable();
    const session = (
      await connection.query<SessionRow>(
        `SELECT * FROM sessions WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
        [id],
      )
    ).rows[0];
    if (!session) unavailable();
    const participants = (
      await connection.query<ParticipantRow>(
        'SELECT * FROM participants WHERE session_id = $1 ORDER BY slot',
        [id],
      )
    ).rows;
    const guest = 'guest' in identity ? identity.guest : identity;
    const accountId = 'guest' in identity ? identity.accountId : null;
    const self =
      participants.find((participant) => participant.guest_id === guest?.id) ??
      participants.find(
        (participant) => accountId !== null && participant.account_id === accountId,
      );
    if (!self) unavailable();
    this.active(session);
    return { session, participants, self };
  }
  private state(room: Room): SessionState {
    const { session, participants, self } = room;
    const partner = participants.find((participant) => participant.id !== self.id);
    const ready =
      participants.length === 2 &&
      participants.every((participant) => participant.submitted_at !== null);
    return {
      sessionId: session.id,
      status: ready ? 'ready' : participants.length < 2 ? 'waiting_for_partner' : 'in_progress',
      expiresAt: session.expires_at.toISOString(),
      questionSetVersion: session.question_set_version,
      questions: [...questionsFor(session.question_set_version)],
      self: {
        slot: self.slot,
        status: self.submitted_at ? 'submitted' : 'answering',
        answers: self.answers,
      },
      partnerStatus: !partner ? 'not_joined' : partner.submitted_at ? 'submitted' : 'answering',
      ...(self.slot === 1 ? { inviteUrl: this.inviteUrl(session) } : {}),
    };
  }
  async status(id: string, identity: GuestRow | RoomIdentity): Promise<SessionState> {
    return this.state(await this.room(id, identity, this.database.pool));
  }
  async submit(
    id: string,
    identity: GuestRow | RoomIdentity,
    body: unknown,
  ): Promise<SessionState> {
    return this.database.transaction(async (client) => {
      // All writes take the same room lock, including submissions by different participants.
      const room = await this.room(id, identity, client, true);
      const canonical = validateSubmission(body, room.session.question_set_version);
      if (room.self.submitted_at) {
        const changed = canonical.some((answer) => {
          const saved = room.self.answers!.find((value) => value.questionId === answer.questionId);
          return (
            !saved ||
            saved.minMinutes !== answer.minMinutes ||
            saved.maxMinutes !== answer.maxMinutes
          );
        });
        if (changed)
          throw new ApiError(409, 'ANSWERS_LOCKED', 'Ответы уже отправлены. Изменить их нельзя.');
      } else {
        const updated = await client.query<ParticipantRow>(
          'UPDATE participants SET answers = $2::jsonb, submitted_at = now() WHERE id = $1 RETURNING *',
          [room.self.id, JSON.stringify(canonical)],
        );
        room.self = updated.rows[0];
        room.participants = room.participants.map((participant) =>
          participant.id === room.self.id ? room.self : participant,
        );
      }
      return this.state(room);
    });
  }
  async results(id: string, identity: GuestRow | RoomIdentity): Promise<SessionResults> {
    const room = await this.room(id, identity, this.database.pool);
    const partner = room.participants.find((participant) => participant.id !== room.self.id);
    if (!room.self.submitted_at || !partner?.submitted_at)
      throw new ApiError(
        409,
        'RESULTS_NOT_READY',
        'Сравнение откроется после отправки ответов обоими участниками.',
      );
    const questions = [...questionsFor(room.session.question_set_version)];
    return {
      sessionId: room.session.id,
      questionSetVersion: room.session.question_set_version,
      questions,
      comparisons: questions.map((question) => {
        const yours = room.self.answers!.find((answer) => answer.questionId === question.id)!;
        const theirs = partner.answers!.find((answer) => answer.questionId === question.id)!;
        return {
          questionId: question.id,
          yourRange: { minMinutes: yours.minMinutes, maxMinutes: yours.maxMinutes },
          partnerRange: { minMinutes: theirs.minMinutes, maxMinutes: theirs.maxMinutes },
          ...compareRanges(yours, theirs),
        };
      }),
    };
  }
}
