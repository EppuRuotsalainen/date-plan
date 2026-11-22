-- Date plan schema v1 (ready for v1.5 Telegram and v2 additions).
-- Timestamps are Unix epoch milliseconds. Dates are 'YYYY-MM-DD', times 'HH:MM' in the pair's timezone.

CREATE TABLE pairs (
  id          TEXT PRIMARY KEY,
  tz          TEXT NOT NULL DEFAULT 'Europe/Helsinki',
  settings    TEXT NOT NULL DEFAULT '{}',      -- JSON, e.g. home lat/lon for weather (v2)
  created_at  INTEGER NOT NULL
);

CREATE TABLE members (
  id            TEXT PRIMARY KEY,
  pair_id       TEXT NOT NULL REFERENCES pairs(id),
  name          TEXT NOT NULL,
  lang          TEXT,                          -- 'fi' | 'en' | NULL = automatic
  token_ver     INTEGER NOT NULL DEFAULT 1,    -- bump to invalidate this member's links
  can_propose   INTEGER NOT NULL DEFAULT 0,    -- may create plans (v2: enable for both)
  is_admin      INTEGER NOT NULL DEFAULT 0,    -- may mint/rotate links and invites; TG_CHAT_ID fallback
  tg_user_id    INTEGER UNIQUE,                -- v1.5 Telegram identity
  tg_chat_id    INTEGER,
  tg_dm         INTEGER NOT NULL DEFAULT 0,    -- 1 = bot may DM (set by /start, cleared by /stop)
  tg_linked_at  INTEGER,
  created_at    INTEGER NOT NULL
);
CREATE INDEX members_by_pair ON members(pair_id);

CREATE TABLE plans (
  id               TEXT PRIMARY KEY,
  pair_id          TEXT NOT NULL REFERENCES pairs(id),
  creator_id       TEXT NOT NULL REFERENCES members(id),
  lang             TEXT NOT NULL,
  title            TEXT NOT NULL,
  body             TEXT NOT NULL,              -- JSON document: note, answerBy, questions[]
  rev              INTEGER NOT NULL DEFAULT 1,
  state            TEXT NOT NULL DEFAULT 'draft',  -- draft | open | confirmed | cancelled
  answer_by        TEXT,
  reminded_at      INTEGER,
  confirmed        TEXT,                       -- JSON snapshot of the locked-in date
  confirmed_start  INTEGER,
  confirm_seq      INTEGER NOT NULL DEFAULT 0, -- .ics SEQUENCE
  confirmed_at     INTEGER,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE INDEX plans_by_pair ON plans(pair_id, updated_at DESC);
CREATE INDEX plans_due_reminder ON plans(answer_by) WHERE state = 'open' AND reminded_at IS NULL;
CREATE INDEX plans_history ON plans(pair_id, confirmed_start) WHERE state = 'confirmed';

CREATE TABLE responses (
  plan_id           TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  member_id         TEXT NOT NULL REFERENCES members(id),
  answers           TEXT NOT NULL DEFAULT '{}',
  status            TEXT NOT NULL DEFAULT 'in_progress',  -- in_progress | final | updated
  sent_at           INTEGER,
  notify_due_at     INTEGER,
  last_notified_at  INTEGER,
  updated_at        INTEGER NOT NULL,
  PRIMARY KEY (plan_id, member_id)
) WITHOUT ROWID;
CREATE INDEX responses_notify_due ON responses(notify_due_at) WHERE notify_due_at IS NOT NULL;

-- v1.5: one-time Telegram opt-in codes (only the SHA-256 hash is stored)
CREATE TABLE tg_invites (
  code_hash   TEXT PRIMARY KEY,
  member_id   TEXT NOT NULL REFERENCES members(id),
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER
);

-- v1.5: bot messages we may need to edit later (inline-button answers)
CREATE TABLE tg_messages (
  plan_id     TEXT NOT NULL,
  member_id   TEXT NOT NULL,
  chat_id     INTEGER NOT NULL,
  message_id  INTEGER NOT NULL,
  kind        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (plan_id, member_id, kind)
) WITHOUT ROWID;

-- Fallback limiter, only used if the Workers rate-limiting binding is unavailable.
CREATE TABLE rate_limits (
  key     TEXT PRIMARY KEY,
  win     INTEGER NOT NULL,
  count   INTEGER NOT NULL
) WITHOUT ROWID;
