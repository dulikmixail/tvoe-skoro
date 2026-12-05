import type {
  AccountState,
  CreatedSession,
  EmailChallenge,
  Invitation,
  PersonalAnswers,
  PersonalAnswersList,
  PersonalAnswersState,
  PersonalDictionaryPage,
  PersonalHistoryPage,
  SessionResults,
  SessionState,
} from '../../packages/shared/src';

export type Reply<Body = unknown> = { status: number; body: Body; headers: Headers; raw: string };

export type EndpointBody<Path extends string> = Path extends '/api/auth/request-code'
  ? EmailChallenge & Record<string, unknown>
  : Path extends '/api/auth/verify-code' | '/api/auth/telegram/mini-app' | '/api/account'
    ? AccountState
    : Path extends '/api/account/dictionary' | `/api/account/dictionary?${string}`
      ? PersonalDictionaryPage
      : Path extends '/api/account/answers' | `/api/account/answers?${string}`
        ? PersonalAnswersList
        : Path extends `/api/account/answers/${string}/history/${string}`
          ? PersonalHistoryPage
          : Path extends `/api/account/answers/${string}`
            ? PersonalAnswers
            : Path extends '/api/sessions'
              ? CreatedSession
              : Path extends `/api/sessions/${string}/personal-answers`
                ? PersonalAnswersState
                : Path extends `/api/sessions/${string}/results`
                  ? SessionResults
                  : Path extends `/api/sessions/${string}`
                    ? SessionState
                    : Path extends `/api/invitations/${string}/join`
                      ? { sessionId: string }
                      : Path extends `/api/invitations/${string}`
                        ? Invitation & Record<string, unknown>
                        : Record<string, unknown>;

export function objectBody(reply: Reply): Record<string, unknown> {
  if (!reply.body || typeof reply.body !== 'object' || Array.isArray(reply.body))
    throw new Error('Expected an object response body.');
  return reply.body as Record<string, unknown>;
}

export function accountBody(reply: Reply<AccountState>) {
  if (!reply.body.account) throw new Error('Expected an authenticated account response.');
  return reply.body.account;
}
