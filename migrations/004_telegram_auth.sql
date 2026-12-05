ALTER TABLE accounts
  ALTER COLUMN email DROP NOT NULL,
  ADD COLUMN telegram_user_id BIGINT UNIQUE CHECK (telegram_user_id > 0),
  ADD CONSTRAINT accounts_login_required CHECK (email IS NOT NULL OR telegram_user_id IS NOT NULL);

CREATE TABLE telegram_login_proofs (
  proof_hash TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX telegram_login_proofs_expires_idx ON telegram_login_proofs(expires_at);
