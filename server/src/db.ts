import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { env } from './env.js';

fs.mkdirSync(path.join(env.dataDir, 'uploads'), { recursive: true });

export const db = new Database(path.join(env.dataDir, 'app.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS documents (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title             TEXT NOT NULL,
  active_version_id TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id);

-- One row per upload of a document. Old versions are kept for audit but are
-- never retrieved from: retrieval joins on documents.active_version_id.
CREATE TABLE IF NOT EXISTS document_versions (
  id                TEXT PRIMARY KEY,
  document_id       TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version           INTEGER NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type         TEXT NOT NULL,
  byte_size         INTEGER NOT NULL,
  stored_path       TEXT NOT NULL,
  page_count        INTEGER NOT NULL DEFAULT 0,
  chunk_count       INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'processing',
  error             TEXT,
  created_at        TEXT NOT NULL,
  superseded_at     TEXT,
  UNIQUE (document_id, version)
);
CREATE INDEX IF NOT EXISTS idx_versions_doc ON document_versions(document_id);
CREATE INDEX IF NOT EXISTS idx_versions_user ON document_versions(user_id);

CREATE TABLE IF NOT EXISTS pages (
  id          TEXT PRIMARY KEY,
  version_id  TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL,
  page_number INTEGER NOT NULL,
  text        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pages_version ON pages(version_id, page_number);

CREATE TABLE IF NOT EXISTS chunks (
  id            TEXT PRIMARY KEY,
  document_id   TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_id    TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL,
  page_number   INTEGER NOT NULL,
  chunk_index   INTEGER NOT NULL,
  text          TEXT NOT NULL,
  suspicious    INTEGER NOT NULL DEFAULT 0,
  embedding     BLOB
);
CREATE INDEX IF NOT EXISTS idx_chunks_user_version ON chunks(user_id, version_id);

CREATE TABLE IF NOT EXISTS conversations (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_conv_user ON conversations(user_id);

CREATE TABLE IF NOT EXISTS messages (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL,
  role            TEXT NOT NULL,
  content         TEXT NOT NULL,
  citations       TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);

CREATE VIRTUAL TABLE IF NOT EXISTS chunk_fts USING fts5(
  text,
  chunk_id UNINDEXED,
  user_id UNINDEXED,
  version_id UNINDEXED,
  tokenize = 'porter unicode61'
);
`);

export const nowIso = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();
