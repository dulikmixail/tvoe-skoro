CREATE TABLE accounts (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE account_sessions (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX account_sessions_account_idx ON account_sessions(account_id);
CREATE INDEX account_sessions_expires_idx ON account_sessions(expires_at);

CREATE TABLE email_challenges (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL,
  browser_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  delivered_at TIMESTAMPTZ,
  consumed_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  -- An absent/revoked session makes a consumed challenge unreplayable. No FK
  -- avoids retaining a session or locking this row during account deletion.
  verified_session_id UUID,
  receipt_expires_at TIMESTAMPTZ
);
CREATE INDEX email_challenges_email_created_idx ON email_challenges(email, created_at DESC);
CREATE INDEX email_challenges_expires_idx ON email_challenges(expires_at);

ALTER TABLE participants ADD COLUMN account_id UUID REFERENCES accounts(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX participants_session_account_idx ON participants(session_id, account_id) WHERE account_id IS NOT NULL;

-- Snapshots deliberately have no foreign key to guest rooms/participants:
-- normal 72-hour room cleanup must not erase the owner's personal answers.
CREATE TABLE personal_answers (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source_session_id UUID NOT NULL,
  source_participant_id UUID NOT NULL UNIQUE,
  question_set_version TEXT NOT NULL,
  questions JSONB,
  answers JSONB,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ NOT NULL,
  room_expires_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  UNIQUE (account_id, source_session_id),
  CHECK ((deleted_at IS NULL AND questions IS NOT NULL AND answers IS NOT NULL AND jsonb_typeof(questions) = 'array' AND jsonb_array_length(questions) = 5
    AND jsonb_typeof(answers) = 'array' AND jsonb_array_length(answers) = 5)
    OR (deleted_at IS NOT NULL AND questions IS NULL AND answers IS NULL))
);
CREATE INDEX personal_answers_account_saved_idx ON personal_answers(account_id, saved_at DESC);
