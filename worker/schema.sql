PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admin_users (
  username TEXT PRIMARY KEY COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (username) REFERENCES admin_users(username) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires
  ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS ideas (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  school_class TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('school', 'website')),
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  notification_sent_at INTEGER,
  author_notification_sent_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_ideas_status_created
  ON ideas(status, created_at DESC);

CREATE TABLE IF NOT EXISTS story_likes (
  story_id TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (story_id, visitor_id)
);

CREATE INDEX IF NOT EXISTS idx_story_likes_story
  ON story_likes(story_id);

CREATE TABLE IF NOT EXISTS site_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_id TEXT NOT NULL,
  page_path TEXT NOT NULL,
  visited_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_site_visits_date
  ON site_visits(visited_at DESC);

CREATE INDEX IF NOT EXISTS idx_site_visits_visitor
  ON site_visits(visitor_id, visited_at DESC);

CREATE TABLE IF NOT EXISTS api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_window
  ON api_rate_limits(window_start);

-- Aggregated historical analytics migrated without exposing visitor identifiers.
CREATE TABLE IF NOT EXISTS legacy_site_visit_summary (
  day TEXT NOT NULL,
  page_path TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  unique_sessions INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, page_path)
);

CREATE INDEX IF NOT EXISTS idx_legacy_site_visit_summary_day
  ON legacy_site_visit_summary(day);

-- Hashed legacy session IDs preserve unique-session counts without exposing raw visitor IDs.
CREATE TABLE IF NOT EXISTS legacy_site_visit_sessions (
  visitor_hash TEXT PRIMARY KEY,
  last_seen_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_legacy_site_visit_sessions_last_seen
  ON legacy_site_visit_sessions(last_seen_at);
