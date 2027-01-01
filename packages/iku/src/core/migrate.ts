import type { Db } from './db.js'
import { log } from './log.js'

/** Slugs are objects, as in Sanity, but a plain text field called `slug` works too. */
const slugSql = (json: string) => `CASE json_type(${json}, '$.slug') WHEN 'object' THEN json_extract(${json}, '$.slug.current') ELSE json_extract(${json}, '$.slug') END`

/**
 * Content types and fields never need a migration. This DDL only covers the storage envelope and
 * is idempotent, so it runs on every cold start.
 *
 * `rev` detects concurrent edits. `published_slug` keeps public URLs working while the slug of a
 * draft is being changed.
 */
export const DDL = [
  `CREATE TABLE IF NOT EXISTS documents (
    id             TEXT PRIMARY KEY,
    draft_json     TEXT NOT NULL,
    published_json TEXT,
    rev            TEXT NOT NULL,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    published_at   INTEGER,
    doc_type       TEXT GENERATED ALWAYS AS (json_extract(draft_json, '$._type')) VIRTUAL,
    slug           TEXT GENERATED ALWAYS AS (${slugSql('draft_json')}) VIRTUAL,
    published_slug TEXT GENERATED ALWAYS AS (${slugSql('published_json')}) VIRTUAL,
    status         TEXT GENERATED ALWAYS AS (CASE WHEN published_json IS NOT NULL THEN 'published' ELSE 'draft' END) VIRTUAL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_docs_type_slug ON documents(doc_type, slug)`,
  `CREATE INDEX IF NOT EXISTS idx_docs_type_updated ON documents(doc_type, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_docs_published_slug ON documents(doc_type, published_slug)`,
  `CREATE TABLE IF NOT EXISTS doc_refs (
    source_id    TEXT NOT NULL,
    target_id    TEXT NOT NULL,
    field_path   TEXT NOT NULL,
    weak         INTEGER NOT NULL DEFAULT 0,
    in_draft     INTEGER NOT NULL DEFAULT 0,
    in_published INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (source_id, target_id, field_path)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_refs_target ON doc_refs(target_id)`,
  // The texts of a document, ready for searching. `document_rev` tells what they were made from.
  `CREATE TABLE IF NOT EXISTS search_texts (
    document_id  TEXT NOT NULL,
    perspective  TEXT NOT NULL,
    document_rev TEXT NOT NULL,
    search_title TEXT NOT NULL,
    search_body  TEXT NOT NULL,
    PRIMARY KEY (document_id, perspective)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_docs_rev ON documents(id, rev)`,
  `CREATE TABLE IF NOT EXISTS media_assets (
    id          TEXT PRIMARY KEY,
    storage_key TEXT NOT NULL UNIQUE,
    public_url  TEXT NOT NULL,
    mime_type   TEXT NOT NULL,
    size_bytes  INTEGER NOT NULL,
    meta_json   TEXT,
    created_at  INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_media_created ON media_assets(created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('admin', 'editor')),
    password_hash TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS login_codes (
    token_hash TEXT PRIMARY KEY,
    code_hash  TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS login_devices (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS presence (
    document_id TEXT NOT NULL,
    client      TEXT NOT NULL,
    user_id     TEXT NOT NULL,
    editing     INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL,
    PRIMARY KEY (document_id, client)
  )`,
  `CREATE TABLE IF NOT EXISTS document_versions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id  TEXT NOT NULL,
    kind         TEXT NOT NULL,
    content_json TEXT NOT NULL,
    rev          TEXT NOT NULL,
    user_id      TEXT,
    started_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_versions_document ON document_versions(document_id, id)`,
  `CREATE TABLE IF NOT EXISTS access_keys (
    id         TEXT PRIMARY KEY,
    key_hash   TEXT NOT NULL UNIQUE,
    user_id    TEXT NOT NULL,
    name       TEXT NOT NULL,
    start      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    used_at    INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_access_keys_user ON access_keys(user_id)`,
  // What plugins keep that is not content, such as messages of visitors. Nothing that reads content can reach it.
  `CREATE TABLE IF NOT EXISTS plugin_data (
    plugin     TEXT NOT NULL,
    id         TEXT NOT NULL,
    value_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER,
    PRIMARY KEY (plugin, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_plugin_data_created ON plugin_data(plugin, created_at DESC)`,
  // Also for the limits of plugins.
  `CREATE TABLE IF NOT EXISTS login_attempts (
    key      TEXT PRIMARY KEY,
    count    INTEGER NOT NULL,
    reset_at INTEGER NOT NULL
  )`,
]

const FIELD_PATH = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/
export const indexColumn = (path: string, perspective: 'draft' | 'published') =>
  `x_${perspective}_${path.replaceAll('.', '__')}`

/**
 * Adds VIRTUAL columns and indexes for the given JSON paths, so filtering or sorting on them uses a
 * B-tree. A virtual column is a metadata-only change; only building the index reads the table.
 */
export async function ensureIndexedFields(db: Db, paths: string[]): Promise<void> {
  for (const path of paths) if (!FIELD_PATH.test(path)) throw new Error(`Cannot index "${path}": not a plain field path`)
  if (!paths.length) return
  const { rows } = await db.execute(`SELECT name FROM pragma_table_xinfo('documents')`)
  const existing = new Set(rows.map((r) => r.name))
  for (const path of paths) {
    for (const perspective of ['draft', 'published'] as const) {
      const column = indexColumn(path, perspective)
      if (!existing.has(column)) {
        try {
          await db.execute(`ALTER TABLE documents ADD COLUMN ${column} GENERATED ALWAYS AS (json_extract(${perspective}_json, '$.${path}')) VIRTUAL`)
          log.info('db.index_added', { path, perspective })
        } catch (error) {
          // Another instance starting at the same time may have added it first.
          if (!/duplicate column/i.test(String(error))) throw error
        }
      }
      await db.execute(`CREATE INDEX IF NOT EXISTS idx_${column} ON documents(doc_type, ${column})`)
    }
  }
}

export async function migrate(db: Db, indexedFields: string[] = []): Promise<void> {
  await db.batch(DDL.map((sql) => ({ sql })))
  await ensureIndexedFields(db, indexedFields)
}
