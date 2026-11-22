-- Drafts can be marked "ready" (valmis) so several can be sent at once later.
ALTER TABLE plans ADD COLUMN ready INTEGER NOT NULL DEFAULT 0;
