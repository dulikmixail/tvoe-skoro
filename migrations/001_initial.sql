CREATE TABLE guests (
  id UUID PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX guests_expires_at_idx ON guests (expires_at);

CREATE TABLE sessions (
  id UUID PRIMARY KEY,
  question_set_version TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'ru' CHECK (locale = 'ru'),
  invite_token TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

CREATE TABLE participants (
  id UUID PRIMARY KEY,
  session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  guest_id UUID NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
  slot SMALLINT NOT NULL CHECK (slot IN (1, 2)),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ,
  answers JSONB,
  UNIQUE (session_id, slot),
  UNIQUE (session_id, guest_id),
  CHECK ((answers IS NULL AND submitted_at IS NULL) OR
         (answers IS NOT NULL AND submitted_at IS NOT NULL AND jsonb_typeof(answers) = 'array' AND jsonb_array_length(answers) = 5))
);
CREATE INDEX participants_guest_id_idx ON participants (guest_id);

-- A programming error cannot overwrite a participant's final submission.
CREATE FUNCTION reject_answer_replacement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.submitted_at IS NOT NULL AND
    (NEW.answers IS DISTINCT FROM OLD.answers OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at) THEN
    RAISE EXCEPTION 'Final answers are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER participant_answers_immutable BEFORE UPDATE ON participants
FOR EACH ROW EXECUTE FUNCTION reject_answer_replacement();
