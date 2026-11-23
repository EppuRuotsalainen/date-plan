-- "Ei muistutusta minulle": the answering member skips this plan's reminders (only for themselves).
ALTER TABLE responses ADD COLUMN no_remind INTEGER NOT NULL DEFAULT 0;
