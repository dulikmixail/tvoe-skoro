-- Visible archive pages and exact-situation history have different date orders.
-- Keep original migration checksums intact; retain tombstones as cursor anchors.
CREATE INDEX personal_answers_visible_saved_idx
  ON personal_answers(account_id, saved_at DESC, id ASC)
  WHERE deleted_at IS NULL;
CREATE INDEX personal_answers_visible_completed_idx
  ON personal_answers(account_id, completed_at DESC, id ASC)
  WHERE deleted_at IS NULL;
