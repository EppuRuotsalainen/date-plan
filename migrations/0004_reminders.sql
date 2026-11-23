-- Reminders in Telegram (ROADMAP 1). Additive: the running code keeps working before the deploy.

-- Each member's own settings: JSON {"on": true, "at": ["eve18"]}; NULL = the default (on, the evening before).
ALTER TABLE members ADD COLUMN reminders TEXT;

-- What the cron has done, one row per reminder: (plan, member, preset, lock-in sequence).
-- Inserted before sending, so a reminder goes out once even if two cron runs overlap.
-- A reschedule bumps plans.confirm_seq, so the new time gets a fresh set.
CREATE TABLE reminder_log (
  plan_id    TEXT NOT NULL,
  member_id  TEXT NOT NULL,
  kind       TEXT NOT NULL,       -- eve18 | morn9 | 2h | 1h
  seq        INTEGER NOT NULL,    -- plans.confirm_seq it was for
  status     TEXT NOT NULL,       -- sending | sent | blocked | failed | missed
  at         INTEGER NOT NULL,
  PRIMARY KEY (plan_id, member_id, kind, seq)
) WITHOUT ROWID;

-- The 2-minute cron looks at locked-in plans starting within ~32 h: usually none or a few rows.
CREATE INDEX plans_upcoming ON plans(confirmed_start) WHERE state = 'confirmed';
