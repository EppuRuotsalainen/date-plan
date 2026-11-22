-- Observability: "Avattu" (when each member opened each plan) and plan-message delivery.
-- Additive only: safe to apply before the code that uses it is deployed.

-- First and last time a member opened a plan (Mini App or web link). Written at most every few
-- minutes per member and plan.
CREATE TABLE plan_views (
  plan_id    TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  member_id  TEXT NOT NULL REFERENCES members(id),
  first_at   INTEGER NOT NULL,
  last_at    INTEGER NOT NULL,
  PRIMARY KEY (plan_id, member_id)
) WITHOUT ROWID;

-- Delivery of the plan message to the answerer:
--   'sent' | 'failed' | 'blocked' (bot blocked) | 'none' (not on Telegram / messages off)
ALTER TABLE responses ADD COLUMN dm_status TEXT;
ALTER TABLE responses ADD COLUMN dm_at INTEGER;

-- Set when Telegram reports that this member blocked the bot (their messages are then off).
ALTER TABLE members ADD COLUMN tg_blocked_at INTEGER;
