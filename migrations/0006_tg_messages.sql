-- Every bot message per plan and member, so plan changes keep the Telegram chats in sync
-- (delete when Telegram allows, else edit to a neutral line). Replaces the one-row-per-kind table.
CREATE TABLE tg_messages_new (
  chat_id     INTEGER NOT NULL,
  message_id  INTEGER NOT NULL,
  plan_id     TEXT NOT NULL,
  member_id   TEXT NOT NULL,
  kind        TEXT NOT NULL,             -- plan | date (Sovittu / Uusi aika / Peruttu) | ics | reminder | notice
  seq         INTEGER NOT NULL DEFAULT 0, -- plans.confirm_seq it belongs to (date, ics, reminder)
  created_at  INTEGER NOT NULL,           -- Telegram deletes only messages under 48 h old
  ends_at     INTEGER,                    -- reminders: the plan's end (the 2-minute cron removes them then)
  PRIMARY KEY (chat_id, message_id)
) WITHOUT ROWID;
INSERT OR IGNORE INTO tg_messages_new (chat_id, message_id, plan_id, member_id, kind, seq, created_at)
  SELECT chat_id, message_id, plan_id, member_id, kind, 0, created_at FROM tg_messages;
DROP TABLE tg_messages;
ALTER TABLE tg_messages_new RENAME TO tg_messages;
CREATE INDEX tg_messages_by_plan ON tg_messages(plan_id);
CREATE INDEX tg_messages_reminders_ended ON tg_messages(ends_at) WHERE kind = 'reminder';
-- Deleting a locked-in, upcoming plan cancels it and keeps it hidden as state 'deleted' (a tombstone)
-- until its time has passed, so the calendar link can still remove the event; the daily cron purges it.
-- (state is free text: no schema change needed.)
