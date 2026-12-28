import { DatabaseSync } from "node:sqlite";

export function transact<T>(database: DatabaseSync, work: () => T): T {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
}

export function openDatabase(databasePath: string) {
  const database = new DatabaseSync(databasePath, { timeout: 5000 });
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("PRAGMA foreign_keys = ON");
  database.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activities (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('brainstorm', 'mcq')),
      title TEXT NOT NULL,
      prompt TEXT NOT NULL,
      identity_mode TEXT NOT NULL CHECK (identity_mode IN ('anonymous', 'nickname')),
      state TEXT NOT NULL CHECK (state IN ('draft', 'open', 'closed')) DEFAULT 'draft',
      board_visibility TEXT NOT NULL CHECK (board_visibility IN ('hidden', 'revealed')) DEFAULT 'hidden',
      entry_limit INTEGER,
      max_entry_length INTEGER,
      selection_mode TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS live_sessions (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      join_token_hash TEXT NOT NULL UNIQUE,
      public_base_url TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      stopped_at TEXT
    );

    CREATE TABLE IF NOT EXISTS participants (
      id TEXT PRIMARY KEY,
      live_session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
      capability_hash TEXT NOT NULL UNIQUE,
      nickname TEXT,
      joined_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS brainstorm_responses (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      normalized_text TEXT NOT NULL,
      hidden INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mcq_options (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      text TEXT NOT NULL,
      correct INTEGER NOT NULL DEFAULT 0,
      UNIQUE(activity_id, position)
    );

    CREATE TABLE IF NOT EXISTS mcq_responses (
      participant_id TEXT PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
      activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      selected_option_ids TEXT NOT NULL,
      correct INTEGER,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_live_sessions_activity ON live_sessions(activity_id);
    CREATE INDEX IF NOT EXISTS idx_participants_session ON participants(live_session_id);
    CREATE INDEX IF NOT EXISTS idx_brainstorm_activity ON brainstorm_responses(activity_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_mcq_options_activity ON mcq_options(activity_id, position);
    CREATE INDEX IF NOT EXISTS idx_mcq_responses_activity ON mcq_responses(activity_id);

    CREATE TABLE IF NOT EXISTS activity_styles (
      activity_id TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
      config TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS library_items (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK(kind IN ('folder', 'event')),
      activity_id TEXT UNIQUE REFERENCES activities(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      parent_id TEXT REFERENCES library_items(id) ON DELETE SET NULL,
      archived_at TEXT,
      trashed_at TEXT,
      expires_at TEXT,
      trash_root TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS library_parent ON library_items(parent_id);
    CREATE INDEX IF NOT EXISTS library_expiry ON library_items(expires_at);
  `);
  database
    .prepare("INSERT OR IGNORE INTO migrations (version, applied_at) VALUES (1, ?)")
    .run(new Date().toISOString());
  transact(database, () => {
    if (database.prepare("SELECT 1 FROM migrations WHERE version = 2").get()) return;
    database.exec("ALTER TABLE live_sessions ADD COLUMN round_id TEXT NOT NULL DEFAULT 'original'");
    database.prepare("INSERT INTO migrations (version, applied_at) VALUES (2, ?)").run(new Date().toISOString());
  });
  return database;
}
