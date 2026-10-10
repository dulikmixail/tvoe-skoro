import 'dotenv/config';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';
import {
  QUESTION_SET_VERSION,
  QUESTIONS,
  WALK_THEME,
  type Answer,
  type RoomThemeId,
  type SessionState,
} from '../../packages/shared/src/index';
import { CleanupService } from '../../apps/api/src/infrastructure/database/cleanup.service';
import { loadConfig } from '../../apps/api/src/infrastructure/config/config';
import { Database } from '../../apps/api/src/infrastructure/database/database';
import { TestApiProcess } from '../support/api-process';
import { objectBody } from '../support/http-reply';
import type { EndpointBody, Reply } from '../support/http-reply';
import type { SubmissionInput } from '../support/submission-input';

const apiUrl = process.env.TEST_API_URL ?? 'http://localhost:3000';
const origin = process.env.TEST_ORIGIN ?? 'http://localhost:4200';
const databaseUrl = process.env.TEST_DATABASE_URL;
const pool = new pg.Pool({ connectionString: databaseUrl, max: 3 });
const createdRooms: string[] = [];
const guestHashes = new Set<string>();
const api = new TestApiProcess();

const ownerAnswers: Answer[] = [
  { questionId: 'call_soon', minMinutes: 10, maxMinutes: 20 },
  { questionId: 'late_a_little', minMinutes: 5, maxMinutes: 10 },
  { questionId: 'short_visit', minMinutes: 30, maxMinutes: 60 },
  { questionId: 'get_ready_quickly', minMinutes: 5, maxMinutes: 15 },
  { questionId: 'free_in_a_bit', minMinutes: 3, maxMinutes: 10 },
];
const partnerAnswers: Answer[] = [
  { questionId: 'call_soon', minMinutes: 10, maxMinutes: 20 },
  { questionId: 'late_a_little', minMinutes: 10, maxMinutes: 20 },
  { questionId: 'short_visit', minMinutes: 90, maxMinutes: 120 },
  { questionId: 'get_ready_quickly', minMinutes: 10, maxMinutes: 20 },
  { questionId: 'free_in_a_bit', minMinutes: 0, maxMinutes: 0 },
];
const walkOwnerAnswers: Answer[] = [
  { questionId: 'walk_leave_home', minMinutes: 0, maxMinutes: 0 },
  { questionId: 'walk_arrive_at_park', minMinutes: 3, maxMinutes: 7 },
  { questionId: 'walk_duration', minMinutes: 30, maxMinutes: 60 },
  { questionId: 'walk_coffee_stop', minMinutes: 1, maxMinutes: 1 },
  { questionId: 'walk_return_home', minMinutes: 179, maxMinutes: 180 },
];
const walkPartnerAnswers: Answer[] = [
  { questionId: 'walk_leave_home', minMinutes: 0, maxMinutes: 0 },
  { questionId: 'walk_arrive_at_park', minMinutes: 7, maxMinutes: 9 },
  { questionId: 'walk_duration', minMinutes: 90, maxMinutes: 120 },
  { questionId: 'walk_coffee_stop', minMinutes: 0, maxMinutes: 2 },
  { questionId: 'walk_return_home', minMinutes: 0, maxMinutes: 0 },
];

class BrowserClient {
  cookie = '';
  lastSetCookie = '';

  async request<Path extends string>(
    method: string,
    path: Path,
    body?: unknown,
    requestOrigin: string | null = origin,
  ): Promise<Reply<EndpointBody<Path>>> {
    const headers: Record<string, string> = {};
    if (this.cookie) headers.Cookie = this.cookie;
    if (method !== 'GET' && requestOrigin !== null) headers.Origin = requestOrigin;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(new URL(path, apiUrl), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) {
      this.lastSetCookie = setCookie;
      this.cookie = setCookie.split(';')[0];
      guestHashes.add(this.tokenHash());
    }
    const raw = await response.text();
    let parsed: unknown = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        assert.fail(`API returned non-JSON (${response.status}): ${raw.slice(0, 160)}`);
      }
    }
    return {
      status: response.status,
      body: parsed as EndpointBody<Path>,
      headers: response.headers,
      raw,
    };
  }

  tokenHash(): string {
    const token = decodeURIComponent(this.cookie.slice(this.cookie.indexOf('=') + 1));
    return createHash('sha256').update(token).digest('hex');
  }

  submit(
    sessionId: string,
    answers: Answer[] = ownerAnswers,
    questionSetVersion = QUESTION_SET_VERSION,
  ): Promise<Reply<SessionState>> {
    return this.request('POST', `/api/sessions/${sessionId}/submit`, {
      questionSetVersion,
      answers,
    });
  }
}

async function guest(): Promise<BrowserClient> {
  const client = new BrowserClient();
  const response = await client.request('POST', '/api/guest');
  assert.equal(response.status, 204, response.raw);
  assert.ok(client.cookie, 'bootstrap must establish a cookie');
  return client;
}

async function room(
  existingOwner?: BrowserClient,
  themeId?: RoomThemeId,
): Promise<{ owner: BrowserClient; sessionId: string; token: string }> {
  const owner = existingOwner ?? (await guest());
  const response = await owner.request('POST', '/api/sessions', themeId ? { themeId } : undefined);
  assert.equal(response.status, 201, response.raw);
  assert.equal(typeof response.body.sessionId, 'string');
  createdRooms.push(response.body.sessionId);
  const token = new URL(response.body.inviteUrl, origin).pathname.split('/').pop()!;
  assert.ok(token.length >= 43, 'invite must contain 32 random bytes');
  return { owner, sessionId: response.body.sessionId, token };
}

function errorIs(response: Reply, status: number, code: string): void {
  assert.equal(response.status, status, response.raw);
  const body = objectBody(response);
  assert.equal(body.code, code);
  assert.equal(typeof body.message, 'string');
}

function containsAnswer(value: unknown, answer: Answer): boolean {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (
    record.questionId === answer.questionId &&
    record.minMinutes === answer.minMinutes &&
    record.maxMinutes === answer.maxMinutes
  )
    return true;
  return Object.values(record).some((child) => containsAnswer(child, answer));
}

before(async () => {
  assert.ok(
    databaseUrl,
    'Set TEST_DATABASE_URL explicitly to a dedicated test database also used by the test API. Cleanup tests must not use the application database.',
  );
  assert.equal(
    new URL(databaseUrl).pathname,
    '/soon_test',
    'Use only the dedicated soon_test database.',
  );
  const database = await pool.query('SELECT version() AS version');
  assert.match(database.rows[0].version, /PostgreSQL/);
  await api.start();
  const response = await new BrowserClient().request('GET', '/api/health');
  assert.equal(response.status, 200, 'Start the migrated API before running integration tests.');
  const probe = await guest();
  const storedProbe = await pool.query('SELECT id FROM guests WHERE token_hash = $1', [
    probe.tokenHash(),
  ]);
  assert.equal(
    storedProbe.rowCount,
    1,
    'The API must use the same dedicated test database as TEST_DATABASE_URL.',
  );
});

after(async () => {
  try {
    if (createdRooms.length)
      await pool.query('DELETE FROM sessions WHERE id = ANY($1::uuid[])', [createdRooms]);
    if (guestHashes.size)
      await pool.query('DELETE FROM guests WHERE token_hash = ANY($1::text[])', [[...guestHashes]]);
  } finally {
    await pool.end();
    await api.stop();
  }
});

describe(
  'real PostgreSQL and HTTP API acceptance',
  { concurrency: false, timeout: 120_000 },
  () => {
    it('bootstraps an HttpOnly guest, reuses it, and stores only its token hash', async () => {
      const client = await guest();
      assert.match(client.lastSetCookie, /HttpOnly/i);
      assert.match(client.lastSetCookie, /SameSite=Lax/i);
      assert.match(client.lastSetCookie, /Path=\//i);
      assert.doesNotMatch(client.lastSetCookie, /(?:^|;)\s*Domain=/i);
      const originalCookie = client.cookie;
      const response = await client.request('POST', '/api/guest');
      assert.equal(response.status, 204);
      assert.equal(response.raw, '');
      assert.equal(client.cookie, originalCookie);
      const db = await pool.query('SELECT * FROM guests WHERE token_hash = $1', [
        client.tokenHash(),
      ]);
      assert.equal(db.rowCount, 1);
      assert.equal(db.rows[0].token_hash.length, 64);
      const secret = decodeURIComponent(client.cookie.split('=')[1]);
      assert.ok(!JSON.stringify(db.rows[0]).includes(secret));
    });

    it('requires a valid cookie and rejects missing or foreign Origin on mutations', async () => {
      const anonymous = new BrowserClient();
      errorIs(await anonymous.request('POST', '/api/sessions'), 401, 'GUEST_SESSION_REQUIRED');
      for (const invalidOrigin of [null, 'https://untrusted.example']) {
        const response = await anonymous.request('POST', '/api/guest', undefined, invalidOrigin);
        errorIs(response, 403, 'ORIGIN_NOT_ALLOWED');
        assert.equal(anonymous.cookie, '');
      }
      const { owner, sessionId, token } = await room();
      for (const [path, body] of [
        ['/api/sessions', undefined],
        [`/api/invitations/${token}/join`, undefined],
        [
          `/api/sessions/${sessionId}/submit`,
          { questionSetVersion: QUESTION_SET_VERSION, answers: ownerAnswers },
        ],
      ] as const) {
        assert.equal(
          (await owner.request('POST', path, body, 'https://untrusted.example')).status,
          403,
        );
      }
      const state = await owner.request('GET', `/api/sessions/${sessionId}`);
      assert.equal(state.body.self.status, 'answering');
      assert.equal(state.body.partnerStatus, 'not_joined');
    });

    it('keeps GET invitation previews read-only and returns creators to their original place', async () => {
      const { owner, sessionId, token } = await room();
      const anonymous = new BrowserClient();
      for (let preview = 0; preview < 3; preview++) {
        const response = await anonymous.request('GET', `/api/invitations/${token}`);
        assert.equal(response.status, 200);
        assert.equal(response.body.action, 'join');
        assert.equal(response.body.questionSetVersion, QUESTION_SET_VERSION);
        assert.equal(response.body.answers, undefined);
        assert.equal(response.body.questions, undefined);
        assert.equal(anonymous.cookie, '');
      }
      const ownInvitation = await owner.request('GET', `/api/invitations/${token}`);
      assert.equal(ownInvitation.body.action, 'resume');
      const ownJoin = await owner.request('POST', `/api/invitations/${token}/join`);
      assert.equal(ownJoin.status, 200);
      assert.equal(ownJoin.body.sessionId, sessionId);
      const state = await owner.request('GET', `/api/sessions/${sessionId}`);
      assert.equal(state.body.self.slot, 1);
      assert.equal(state.body.partnerStatus, 'not_joined');
      assert.ok(state.body.inviteUrl);
      assert.match(state.headers.get('cache-control') ?? '', /no-store/);
      const count = await pool.query(
        'SELECT COUNT(*)::int AS count FROM participants WHERE session_id = $1',
        [sessionId],
      );
      assert.equal(count.rows[0].count, 1);
    });

    it('admits exactly one concurrent joiner and safely resumes repeated joins', async () => {
      const { owner, sessionId, token } = await room();
      const contenders = await Promise.all([guest(), guest()]);
      const results = await Promise.all(
        contenders.map((client) => client.request('POST', `/api/invitations/${token}/join`)),
      );
      assert.deepEqual(results.map((response) => response.status).sort(), [200, 409]);
      const winnerIndex = results.findIndex((response) => response.status === 200);
      errorIs(results[1 - winnerIndex], 409, 'SESSION_FULL');
      const winner = contenders[winnerIndex];
      const retry = await winner.request('POST', `/api/invitations/${token}/join`);
      assert.equal(retry.status, 200);
      assert.equal(retry.body.sessionId, sessionId);
      assert.equal(
        (await winner.request('GET', `/api/invitations/${token}`)).body.action,
        'resume',
      );
      assert.equal(
        (await contenders[1 - winnerIndex].request('GET', `/api/invitations/${token}`)).body.action,
        'unavailable',
      );
      const winnerState = await winner.request('GET', `/api/sessions/${sessionId}`);
      assert.equal(winnerState.body.self.slot, 2);
      assert.equal(winnerState.body.inviteUrl, undefined);
      const ownerState = await owner.request('GET', `/api/sessions/${sessionId}`);
      assert.equal(ownerState.body.partnerStatus, 'answering');
      const slots = await pool.query(
        'SELECT slot FROM participants WHERE session_id = $1 ORDER BY slot',
        [sessionId],
      );
      assert.deepEqual(
        slots.rows.map((row: { slot: number }) => row.slot),
        [1, 2],
      );
    });

    it('hides rooms/results from outsiders, forged cookies, and participant-id spoofing', async () => {
      const { owner, sessionId, token } = await room();
      const outsider = await guest();
      errorIs(
        await outsider.request('GET', `/api/sessions/${sessionId}`),
        404,
        'SESSION_NOT_FOUND',
      );
      errorIs(
        await outsider.request('GET', `/api/sessions/${sessionId}/results`),
        404,
        'SESSION_NOT_FOUND',
      );
      errorIs(await outsider.submit(sessionId), 404, 'SESSION_NOT_FOUND');
      const participant = await pool.query(
        'SELECT id, guest_id FROM participants WHERE session_id = $1',
        [sessionId],
      );
      errorIs(
        await outsider.request('POST', `/api/sessions/${sessionId}/submit`, {
          questionSetVersion: QUESTION_SET_VERSION,
          answers: ownerAnswers,
          participantId: participant.rows[0].id,
          guestId: participant.rows[0].guest_id,
        }),
        404,
        'SESSION_NOT_FOUND',
      );
      const forged = new BrowserClient();
      forged.cookie = `${owner.cookie.split('=')[0]}=${randomBytes(32).toString('base64url')}`;
      errorIs(
        await forged.request('GET', `/api/sessions/${sessionId}`),
        401,
        'GUEST_SESSION_REQUIRED',
      );
      errorIs(
        await forged.request('GET', `/api/sessions/${sessionId}/results`),
        401,
        'GUEST_SESSION_REQUIRED',
      );
      errorIs(
        await forged.request('POST', `/api/invitations/${token}/join`),
        401,
        'GUEST_SESSION_REQUIRED',
      );
      errorIs(
        await outsider.request('GET', `/api/sessions/${randomUUID()}`),
        404,
        'SESSION_NOT_FOUND',
      );
    });

    it('keeps submitted answers private until both finish, canonicalizes retries, and locks changes', async () => {
      const { owner, sessionId, token } = await room();
      const submitted = await owner.submit(sessionId);
      assert.equal(submitted.status, 200, submitted.raw);
      assert.equal(submitted.body.self.status, 'submitted');
      assert.equal(submitted.body.partnerStatus, 'not_joined');
      errorIs(
        await owner.request('GET', `/api/sessions/${sessionId}/results`),
        409,
        'RESULTS_NOT_READY',
      );
      const partner = await guest();
      assert.equal((await partner.request('POST', `/api/invitations/${token}/join`)).status, 200);
      const unseen = await partner.request('GET', `/api/sessions/${sessionId}`);
      assert.equal(unseen.body.self.answers, null);
      assert.equal(unseen.body.partnerStatus, 'submitted');
      for (const answer of ownerAnswers)
        assert.equal(
          containsAnswer(unseen.body, answer),
          false,
          'partner answer leaked before both submissions',
        );
      const premature = await partner.request('GET', `/api/sessions/${sessionId}/results`);
      errorIs(premature, 409, 'RESULTS_NOT_READY');
      for (const answer of ownerAnswers)
        assert.equal(containsAnswer(premature.body, answer), false);
      const snapshot = await pool.query(
        'SELECT answers, submitted_at FROM participants WHERE session_id = $1 AND slot = 1',
        [sessionId],
      );
      const retry = await owner.submit(sessionId, [...ownerAnswers].reverse());
      assert.equal(retry.status, 200, retry.raw);
      assert.deepEqual(retry.body.self.answers, ownerAnswers);
      errorIs(await owner.submit(sessionId, partnerAnswers), 409, 'ANSWERS_LOCKED');
      const unchanged = await pool.query(
        'SELECT answers, submitted_at FROM participants WHERE session_id = $1 AND slot = 1',
        [sessionId],
      );
      assert.deepEqual(
        unchanged.rows,
        snapshot.rows,
        'a retry must not rewrite answers or submission time',
      );
      assert.equal((await partner.submit(sessionId, partnerAnswers)).status, 200);
      const ownerResult = await owner.request('GET', `/api/sessions/${sessionId}/results`);
      const partnerResult = await partner.request('GET', `/api/sessions/${sessionId}/results`);
      assert.equal(ownerResult.status, 200, ownerResult.raw);
      assert.equal(partnerResult.status, 200, partnerResult.raw);
      assert.equal(ownerResult.body.comparisons.length, 5);
      assert.deepEqual(
        ownerResult.body.comparisons.map((comparison) => comparison.relation),
        ['identical', 'overlap', 'disjoint', 'overlap', 'disjoint'],
      );
      assert.deepEqual(ownerResult.body.comparisons[1].intersection, {
        minMinutes: 10,
        maxMinutes: 10,
      });
      assert.equal(ownerResult.body.comparisons[2].intersection, null);
      for (let index = 0; index < 5; index++) {
        assert.equal(
          ownerResult.body.comparisons[index].questionId,
          ownerAnswers[index].questionId,
        );
        assert.deepEqual(
          ownerResult.body.comparisons[index].yourRange,
          partnerResult.body.comparisons[index].partnerRange,
        );
        assert.deepEqual(
          ownerResult.body.comparisons[index].partnerRange,
          partnerResult.body.comparisons[index].yourRange,
        );
      }
      assert.match(ownerResult.headers.get('cache-control') ?? '', /no-store/);
      const outsider = await guest();
      errorIs(
        await outsider.request('GET', `/api/sessions/${sessionId}/results`),
        404,
        'SESSION_NOT_FOUND',
      );
    });

    it('finishes concurrent submissions without losing either participant', async () => {
      const { owner, sessionId, token } = await room();
      const partner = await guest();
      assert.equal((await partner.request('POST', `/api/invitations/${token}/join`)).status, 200);
      const submitted = await Promise.all([
        owner.submit(sessionId),
        partner.submit(sessionId, partnerAnswers),
      ]);
      assert.deepEqual(
        submitted.map((response) => response.status),
        [200, 200],
      );
      for (const client of [owner, partner]) {
        const state = await client.request('GET', `/api/sessions/${sessionId}`);
        assert.equal((state.body as SessionState).status, 'ready');
        assert.equal(state.body.self.status, 'submitted');
        assert.equal(state.body.partnerStatus, 'submitted');
        assert.equal(
          (await client.request('GET', `/api/sessions/${sessionId}/results`)).status,
          200,
        );
      }
      const persisted = await pool.query<{ answers: Answer[]; submitted_at: Date }>(
        'SELECT answers, submitted_at FROM participants WHERE session_id = $1 ORDER BY slot',
        [sessionId],
      );
      assert.deepEqual(
        persisted.rows.map((row) => row.answers),
        [ownerAnswers, partnerAnswers],
      );
      assert.ok(persisted.rows.every((row) => row.submitted_at instanceof Date));
    });

    it('preserves submitted answers, access cookies, and results through a backend restart', async () => {
      const { owner, sessionId, token } = await room();
      const partner = await guest();
      assert.equal((await owner.submit(sessionId)).status, 200);
      const beforeRestart = await owner.request('GET', `/api/sessions/${sessionId}`);
      await api.stop();
      await api.start();
      const restored = await owner.request('GET', `/api/sessions/${sessionId}`);
      assert.equal(restored.status, 200, restored.raw);
      assert.deepEqual(restored.body, beforeRestart.body);
      assert.equal((await partner.request('POST', `/api/invitations/${token}/join`)).status, 200);
      assert.equal((await partner.submit(sessionId, partnerAnswers)).status, 200);
      const ready = await owner.request('GET', `/api/sessions/${sessionId}/results`);
      assert.equal(ready.status, 200, ready.raw);
      await api.stop();
      await api.start();
      const restoredResult = await owner.request('GET', `/api/sessions/${sessionId}/results`);
      assert.equal(restoredResult.status, 200, restoredResult.raw);
      assert.deepEqual(restoredResult.body, ready.body);
      const partnerState = await partner.request('GET', `/api/sessions/${sessionId}`);
      assert.equal(partnerState.body.status, 'ready');
      assert.deepEqual(partnerState.body.self.answers, partnerAnswers);
    });

    it('rejects malformed, incomplete, duplicate, untrusted and out-of-range answers atomically', async () => {
      const { owner, sessionId } = await room();
      const badBodies: unknown[] = [];
      const add = (mutate: (body: SubmissionInput) => void): void => {
        const body: SubmissionInput = {
          questionSetVersion: QUESTION_SET_VERSION,
          answers: ownerAnswers.map((answer) => ({ ...answer })),
        };
        mutate(body);
        badBodies.push(body);
      };
      add((body) => body.answers.pop());
      add((body) => {
        body.answers[4] = body.answers[0];
      });
      add((body) => {
        body.answers[0].questionId = 'unknown';
      });
      add((body) => {
        body.answers[0].minMinutes = -1;
      });
      add((body) => {
        body.answers[0].maxMinutes = 181;
      });
      add((body) => {
        body.answers[0].minMinutes = 1.5;
      });
      add((body) => {
        body.answers[0].minMinutes = '10';
      });
      add((body) => {
        body.answers[0].minMinutes = 21;
      });
      add((body) => {
        body.answers[2].minMinutes = 31;
      });
      add((body) => {
        body.answers[0].unexpected = true;
      });
      add((body) => {
        body.unexpected = true;
      });
      add((body) => {
        body.questionSetVersion = 'time-ru-v999';
      });
      for (const body of badBodies) {
        const response = await owner.request('POST', `/api/sessions/${sessionId}/submit`, body);
        errorIs(response, 400, 'VALIDATION_ERROR');
        const fieldErrors = objectBody(response).fieldErrors;
        assert.ok(
          fieldErrors && typeof fieldErrors === 'object' && Object.keys(fieldErrors).length > 0,
        );
      }
      const state = await owner.request('GET', `/api/sessions/${sessionId}`);
      assert.equal(state.body.self.answers, null);
      assert.equal(state.body.self.status, 'answering');
      const stored = await pool.query(
        'SELECT answers, submitted_at FROM participants WHERE session_id = $1',
        [sessionId],
      );
      assert.deepEqual(stored.rows, [{ answers: null, submitted_at: null }]);
      const oversized = await owner.request('POST', `/api/sessions/${sessionId}/submit`, {
        padding: 'x'.repeat(17_000),
      });
      assert.equal(oversized.status, 413, oversized.raw);
    });

    it('checks expiration on every endpoint before scheduled cleanup', async () => {
      const { owner, sessionId, token } = await room();
      const joiner = await guest();
      await pool.query(
        "UPDATE sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1",
        [sessionId],
      );
      for (const response of await Promise.all([
        owner.request('GET', `/api/sessions/${sessionId}`),
        owner.request('GET', `/api/sessions/${sessionId}/results`),
        owner.submit(sessionId),
        joiner.request('GET', `/api/invitations/${token}`),
        joiner.request('POST', `/api/invitations/${token}/join`),
      ]))
        errorIs(response, 410, 'SESSION_EXPIRED');
      const stored = await pool.query('SELECT COUNT(*)::int AS count FROM sessions WHERE id = $1', [
        sessionId,
      ]);
      assert.equal(
        stored.rows[0].count,
        1,
        'expired room remains present; access must be denied independently of cleanup',
      );
    });

    it('denies expired guest tokens and bootstraps a fresh anonymous session', async () => {
      const { owner, sessionId } = await room();
      const oldCookie = owner.cookie;
      await pool.query(
        "UPDATE guests SET expires_at = NOW() - INTERVAL '1 second' WHERE token_hash = $1",
        [owner.tokenHash()],
      );
      errorIs(
        await owner.request('GET', `/api/sessions/${sessionId}`),
        401,
        'GUEST_SESSION_REQUIRED',
      );
      assert.equal((await owner.request('POST', '/api/guest')).status, 204);
      assert.notEqual(owner.cookie, oldCookie);
      errorIs(await owner.request('GET', `/api/sessions/${sessionId}`), 404, 'SESSION_NOT_FOUND');
    });

    it('deletes dependent participants and answers when a room is removed', async () => {
      const { owner, sessionId, token } = await room();
      assert.equal((await owner.submit(sessionId)).status, 200);
      await pool.query('DELETE FROM sessions WHERE id = $1', [sessionId]);
      const participants = await pool.query(
        'SELECT COUNT(*)::int AS count FROM participants WHERE session_id = $1',
        [sessionId],
      );
      assert.equal(participants.rows[0].count, 0);
      errorIs(await owner.request('GET', `/api/sessions/${sessionId}`), 404, 'SESSION_NOT_FOUND');
      errorIs(
        await owner.request('GET', `/api/invitations/${token}`),
        404,
        'INVITATION_UNAVAILABLE',
      );
    });

    it('runs the actual cleanup service to erase expired rooms, answers, and guests while retaining active rooms', async () => {
      const active = await room();
      const expired = await room();
      assert.equal((await expired.owner.submit(expired.sessionId)).status, 200);
      await pool.query(
        "UPDATE sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1",
        [expired.sessionId],
      );
      await pool.query(
        "UPDATE guests SET expires_at = NOW() - INTERVAL '1 second' WHERE token_hash = $1",
        [expired.owner.tokenHash()],
      );
      const config = loadConfig({ databaseUrl: databaseUrl!, cleanupEnabled: false });
      const database = new Database(config);
      try {
        await new CleanupService(database, config).run();
      } finally {
        await database.onApplicationShutdown();
      }
      const deletedRooms = await pool.query('SELECT id FROM sessions WHERE id = $1', [
        expired.sessionId,
      ]);
      const deletedAnswers = await pool.query('SELECT id FROM participants WHERE session_id = $1', [
        expired.sessionId,
      ]);
      const deletedGuest = await pool.query('SELECT id FROM guests WHERE token_hash = $1', [
        expired.owner.tokenHash(),
      ]);
      assert.equal(deletedRooms.rowCount, 0);
      assert.equal(deletedAnswers.rowCount, 0);
      assert.equal(deletedGuest.rowCount, 0);
      assert.equal(
        (await active.owner.request('GET', `/api/sessions/${active.sessionId}`)).status,
        200,
      );
      errorIs(
        await expired.owner.request('GET', `/api/invitations/${expired.token}`),
        404,
        'INVITATION_UNAVAILABLE',
      );
    });
  },
);

describe('bounded database work', { concurrency: false, timeout: 10_000 }, () => {
  it('cancels slow statements and blocked room locks while keeping the pool usable', async () => {
    const selected = await room();
    const database = new Database(
      loadConfig({
        databaseUrl: databaseUrl!,
        development: true,
        cleanupEnabled: false,
        databaseStatementTimeoutMs: 200,
        databaseLockTimeoutMs: 50,
        databaseIdleTransactionTimeoutMs: 500,
      }),
    );
    const blocker = await pool.connect();
    const hasCode = (expected: string) => (error: unknown) =>
      error instanceof Error && 'code' in error && error.code === expected;
    try {
      for (const [setting, expected] of [
        ['statement_timeout', '200ms'],
        ['lock_timeout', '50ms'],
        ['idle_in_transaction_session_timeout', '500ms'],
      ]) {
        const configured = await database.pool.query('SELECT current_setting($1) AS value', [
          setting,
        ]);
        assert.equal(configured.rows[0].value, expected);
      }
      await assert.rejects(
        database.transaction((client) => client.query('SELECT pg_sleep(1)')),
        hasCode('57014'),
      );
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM sessions WHERE id = $1 FOR UPDATE', [selected.sessionId]);
      await assert.rejects(
        database.transaction((client) =>
          client.query('SELECT id FROM sessions WHERE id = $1 FOR UPDATE', [selected.sessionId]),
        ),
        hasCode('55P03'),
      );
      assert.equal((await database.pool.query('SELECT 1 AS value')).rows[0].value, 1);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      await database.onApplicationShutdown();
    }
  });
});

describe(
  'rooms pinned to everyday or walking questions',
  { concurrency: false, timeout: 120_000 },
  () => {
    it('pins each selected set in PostgreSQL and preserves a room stored before theme selection', async () => {
      const owner = await guest();
      const legacyId = randomUUID();
      createdRooms.push(legacyId);
      await pool.query(
        "INSERT INTO sessions (id, question_set_version, invite_token, created_at, expires_at) VALUES ($1, $2, $3, now() - interval '1 hour', now() + interval '71 hours')",
        [legacyId, 'time-ru-v1', randomBytes(32).toString('base64url')],
      );
      await pool.query(
        'INSERT INTO participants (id, session_id, guest_id, slot) SELECT $1, $2, id, 1 FROM guests WHERE token_hash = $3',
        [randomUUID(), legacyId, owner.tokenHash()],
      );
      const original = await owner.request('GET', `/api/sessions/${legacyId}`);
      assert.equal(original.status, 200);
      assert.equal(original.body.questionSetVersion, 'time-ru-v1');
      assert.deepEqual(original.body.questions, QUESTIONS);

      for (const [body, version, questions] of [
        [undefined, QUESTION_SET_VERSION, QUESTIONS],
        [{}, QUESTION_SET_VERSION, QUESTIONS],
        [{ themeId: 'everyday' }, QUESTION_SET_VERSION, QUESTIONS],
        [{ themeId: 'walk' }, WALK_THEME.questionSetVersion, WALK_THEME.questions],
      ] as const) {
        const created = await owner.request('POST', '/api/sessions', body);
        assert.equal(created.status, 201);
        const sessionId = created.body.sessionId;
        createdRooms.push(sessionId);
        assert.equal(created.body.questionSetVersion, version);
        const stored = await pool.query('SELECT question_set_version FROM sessions WHERE id = $1', [
          sessionId,
        ]);
        assert.deepEqual(stored.rows, [{ question_set_version: version }]);
        const state = await owner.request('GET', `/api/sessions/${sessionId}`);
        assert.equal(state.body.questionSetVersion, version);
        assert.deepEqual(state.body.questions, questions);
        assert.equal(state.body.self.answers, null);
        const token = new URL(created.body.inviteUrl, origin).pathname.split('/').pop()!;
        const invitation = await new BrowserClient().request('GET', `/api/invitations/${token}`);
        assert.equal(invitation.body.questionSetVersion, version);
        assert.equal(invitation.body.questions, undefined);
        assert.equal(invitation.body.answers, undefined);
      }
      const legacyAfter = await owner.request('GET', `/api/sessions/${legacyId}`);
      assert.deepEqual(legacyAfter.body, original.body);
      assert.equal((await owner.submit(legacyId)).status, 200);
      assert.deepEqual(
        (await owner.request('GET', `/api/sessions/${legacyId}`)).body.self.answers,
        ownerAnswers,
      );
    });

    it('rejects invalid create selectors without adding a room or participation for the guest', async () => {
      const owner = await guest();
      const count = async () => {
        const result = await pool.query(
          'SELECT s.id FROM sessions s JOIN participants p ON p.session_id = s.id JOIN guests g ON g.id = p.guest_id WHERE g.token_hash = $1 AND p.slot = 1 ORDER BY s.id',
          [owner.tokenHash()],
        );
        return result.rows;
      };
      const before = await count();
      for (const body of [
        { themeId: 'unknown' },
        { themeId: '' },
        { themeId: null },
        { themeId: 1 },
        { themeId: false },
        { themeId: [] },
        { themeId: {} },
        { themeId: '__proto__' },
        { themeId: 'constructor' },
        { themeId: 'toString' },
        { questionSetVersion: 'walk-ru-v1' },
        { themeId: 'walk', questionSetVersion: 'walk-ru-v1' },
        { themeId: 'walk', participantId: randomUUID() },
        null,
        [],
        'walk',
        42,
        false,
      ]) {
        const reply = await owner.request('POST', '/api/sessions', body);
        const returned = objectBody(reply);
        if (typeof returned.sessionId === 'string') createdRooms.push(returned.sessionId);
        errorIs(reply, 400, 'VALIDATION_ERROR');
        assert.deepEqual(await count(), before, 'Rejected selectors must not create room rows.');
      }
    });

    it('rejects cross-theme, incomplete, duplicate and invalid walking ranges without writing answers', async () => {
      const walking = await room(undefined, 'walk');
      const everyday = await room(walking.owner);
      const body = (): SubmissionInput => ({
        questionSetVersion: WALK_THEME.questionSetVersion,
        answers: walkOwnerAnswers.map((answer) => ({ ...answer })),
      });
      const invalid: SubmissionInput[] = [
        {
          questionSetVersion: QUESTION_SET_VERSION,
          answers: ownerAnswers.map((answer) => ({ ...answer })),
        },
        {
          questionSetVersion: WALK_THEME.questionSetVersion,
          answers: ownerAnswers.map((answer) => ({ ...answer })),
        },
      ];
      for (const mutate of [
        (value: SubmissionInput) => {
          value.questionSetVersion = QUESTION_SET_VERSION;
        },
        (value: SubmissionInput) => {
          value.answers.pop();
        },
        (value: SubmissionInput) => {
          value.answers[4] = value.answers[0];
        },
        (value: SubmissionInput) => {
          value.answers[0].maxMinutes = 61;
        },
        (value: SubmissionInput) => {
          value.answers[2].minMinutes = 31;
        },
        (value: SubmissionInput) => {
          value.answers[2].maxMinutes = 61;
        },
        (value: SubmissionInput) => {
          value.answers[4].maxMinutes = 181;
        },
      ]) {
        const value = body();
        mutate(value);
        invalid.push(value);
      }
      for (const value of invalid)
        errorIs(
          await walking.owner.request('POST', `/api/sessions/${walking.sessionId}/submit`, value),
          400,
          'VALIDATION_ERROR',
        );
      for (const value of [body(), { ...body(), questionSetVersion: QUESTION_SET_VERSION }])
        errorIs(
          await everyday.owner.request('POST', `/api/sessions/${everyday.sessionId}/submit`, value),
          400,
          'VALIDATION_ERROR',
        );
      for (const selected of [walking, everyday]) {
        const state = await selected.owner.request('GET', `/api/sessions/${selected.sessionId}`);
        assert.equal(state.body.self.answers, null);
        assert.equal(state.body.self.status, 'answering');
        const stored = await pool.query(
          'SELECT answers, submitted_at FROM participants WHERE session_id = $1',
          [selected.sessionId],
        );
        assert.deepEqual(stored.rows, [{ answers: null, submitted_at: null }]);
      }
    });

    it('uses the same walking questions for both guests, keeps waiting private and preserves immutable results', async () => {
      const { owner, sessionId, token } = await room(undefined, 'walk');
      const submitted = await owner.submit(
        sessionId,
        [...walkOwnerAnswers].reverse(),
        WALK_THEME.questionSetVersion,
      );
      assert.equal(submitted.status, 200);
      assert.equal(submitted.body.questionSetVersion, WALK_THEME.questionSetVersion);
      assert.deepEqual(submitted.body.questions, WALK_THEME.questions);
      assert.deepEqual(submitted.body.self.answers, walkOwnerAnswers);
      assert.equal(submitted.body.partnerStatus, 'not_joined');
      errorIs(
        await owner.request('GET', `/api/sessions/${sessionId}/results`),
        409,
        'RESULTS_NOT_READY',
      );
      const partner = await guest();
      assert.equal((await partner.request('POST', `/api/invitations/${token}/join`)).status, 200);
      const partnerState = await partner.request('GET', `/api/sessions/${sessionId}`);
      assert.equal(partnerState.body.questionSetVersion, WALK_THEME.questionSetVersion);
      assert.deepEqual(partnerState.body.questions, submitted.body.questions);
      assert.equal(partnerState.body.self.answers, null);
      assert.equal(partnerState.body.partnerStatus, 'submitted');
      for (const answer of walkOwnerAnswers)
        assert.equal(containsAnswer(partnerState.body, answer), false);
      const premature = await partner.request('GET', `/api/sessions/${sessionId}/results`);
      errorIs(premature, 409, 'RESULTS_NOT_READY');
      for (const answer of walkOwnerAnswers)
        assert.equal(containsAnswer(premature.body, answer), false);

      const beforeRetry = await pool.query(
        'SELECT answers, submitted_at FROM participants WHERE session_id = $1 AND slot = 1',
        [sessionId],
      );
      assert.equal(
        (await owner.submit(sessionId, walkOwnerAnswers, WALK_THEME.questionSetVersion)).status,
        200,
      );
      errorIs(
        await owner.submit(sessionId, walkPartnerAnswers, WALK_THEME.questionSetVersion),
        409,
        'ANSWERS_LOCKED',
      );
      const afterRetry = await pool.query(
        'SELECT answers, submitted_at FROM participants WHERE session_id = $1 AND slot = 1',
        [sessionId],
      );
      assert.deepEqual(afterRetry.rows, beforeRetry.rows);
      assert.equal(
        (await partner.submit(sessionId, walkPartnerAnswers, WALK_THEME.questionSetVersion)).status,
        200,
      );
      const ownerResult = await owner.request('GET', `/api/sessions/${sessionId}/results`);
      const partnerResult = await partner.request('GET', `/api/sessions/${sessionId}/results`);
      assert.equal(ownerResult.status, 200);
      assert.equal(partnerResult.status, 200);
      assert.equal(ownerResult.body.questionSetVersion, WALK_THEME.questionSetVersion);
      assert.deepEqual(ownerResult.body.questions, WALK_THEME.questions);
      assert.deepEqual(partnerResult.body.questions, WALK_THEME.questions);
      assert.deepEqual(
        ownerResult.body.comparisons.map((comparison) => comparison.questionId),
        walkOwnerAnswers.map((answer) => answer.questionId),
      );
      assert.deepEqual(
        ownerResult.body.comparisons.map((comparison) => comparison.relation),
        ['identical', 'overlap', 'disjoint', 'overlap', 'disjoint'],
      );
      assert.deepEqual(ownerResult.body.comparisons[1].intersection, {
        minMinutes: 7,
        maxMinutes: 7,
      });
      for (let index = 0; index < walkOwnerAnswers.length; index++) {
        assert.deepEqual(
          ownerResult.body.comparisons[index].yourRange,
          partnerResult.body.comparisons[index].partnerRange,
        );
        assert.deepEqual(
          ownerResult.body.comparisons[index].partnerRange,
          partnerResult.body.comparisons[index].yourRange,
        );
      }
      assert.equal(
        (
          await owner.submit(
            sessionId,
            [...walkOwnerAnswers].reverse(),
            WALK_THEME.questionSetVersion,
          )
        ).status,
        200,
      );
      assert.deepEqual(
        (await owner.request('GET', `/api/sessions/${sessionId}/results`)).body,
        ownerResult.body,
      );
      assert.equal(
        (
          await partner.submit(
            sessionId,
            [...walkPartnerAnswers].reverse(),
            WALK_THEME.questionSetVersion,
          )
        ).status,
        200,
      );
      assert.deepEqual(
        (await partner.request('GET', `/api/sessions/${sessionId}/results`)).body,
        partnerResult.body,
      );
    });
  },
);
