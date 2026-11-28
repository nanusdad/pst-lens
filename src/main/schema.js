'use strict'

// Database schema for pst2db. One SQLite file per imported PST.
const SCHEMA_VERSION = 1

const CREATE_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS folders (
  id            INTEGER PRIMARY KEY,
  parent_id     INTEGER REFERENCES folders(id),
  name          TEXT NOT NULL,
  path          TEXT NOT NULL,
  depth         INTEGER NOT NULL DEFAULT 0,
  container_class TEXT,
  item_count    INTEGER NOT NULL DEFAULT 0,
  unread_count  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS messages (
  id                INTEGER PRIMARY KEY,
  folder_id         INTEGER NOT NULL REFERENCES folders(id),
  descriptor_id     TEXT,
  message_class     TEXT,
  subject           TEXT,
  sender_name       TEXT,
  sender_email      TEXT,
  display_to        TEXT,
  display_cc        TEXT,
  display_bcc       TEXT,
  date              INTEGER,           -- unix ms (delivery time, falling back to submit/creation)
  sent_at           INTEGER,
  received_at       INTEGER,
  importance        INTEGER,
  is_read           INTEGER,
  size              INTEGER,
  has_attachments   INTEGER NOT NULL DEFAULT 0,
  attachment_count  INTEGER NOT NULL DEFAULT 0,
  internet_message_id TEXT,
  in_reply_to       TEXT,
  conversation_topic TEXT,
  snippet           TEXT
);

CREATE TABLE IF NOT EXISTS message_bodies (
  message_id  INTEGER PRIMARY KEY REFERENCES messages(id),
  body_text   TEXT,
  body_html   TEXT,
  headers     TEXT
);

CREATE TABLE IF NOT EXISTS recipients (
  message_id  INTEGER NOT NULL REFERENCES messages(id),
  type        INTEGER,                 -- 1 To, 2 Cc, 3 Bcc
  name        TEXT,
  email       TEXT
);

CREATE TABLE IF NOT EXISTS attachments (
  id            INTEGER PRIMARY KEY,
  message_id    INTEGER NOT NULL REFERENCES messages(id),
  att_index     INTEGER NOT NULL,      -- position inside the message, for re-reading from the PST
  filename      TEXT,
  extension     TEXT,
  mime_type     TEXT,
  size          INTEGER,
  content_id    TEXT,
  method        INTEGER,
  is_embedded_message INTEGER NOT NULL DEFAULT 0,
  stored        INTEGER NOT NULL DEFAULT 0,
  sha256        TEXT                   -- content fingerprint, spots identical files
);

CREATE TABLE IF NOT EXISTS attachment_data (
  attachment_id INTEGER PRIMARY KEY REFERENCES attachments(id),
  data          BLOB
);

-- prefix='2 3': extra index entries for 2- and 3-letter word starts, so short prefix
-- searches (typing "pr", "inv") don't scan every matching term. Databases imported before
-- this have no prefix index; they keep working the same way, just without the speed-up.
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  subject, sender, recipients, body, attachments,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);
`

// Indexes are created after the bulk import, which is much faster.
const INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_messages_folder_date ON messages(folder_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_messages_date ON messages(date DESC);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_email);
CREATE INDEX IF NOT EXISTS idx_recipients_message ON recipients(message_id);
CREATE INDEX IF NOT EXISTS idx_recipients_email ON recipients(email);
CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments(message_id);
CREATE INDEX IF NOT EXISTS idx_attachments_ext ON attachments(extension);
CREATE INDEX IF NOT EXISTS idx_attachments_sha ON attachments(sha256);
CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id);
`

module.exports = { SCHEMA_VERSION, CREATE_SQL, INDEX_SQL }
