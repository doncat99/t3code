import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE session_memory (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX session_memory_project_created_idx
    ON session_memory(project_id, created_at DESC, id)`;
  yield* sql`CREATE VIRTUAL TABLE session_memory_fts USING fts5(
    title, summary, content='session_memory', content_rowid='rowid'
  )`;
  yield* sql`CREATE TRIGGER session_memory_fts_insert AFTER INSERT ON session_memory BEGIN
    INSERT INTO session_memory_fts(rowid, title, summary) VALUES (new.rowid, new.title, new.summary);
  END`;
  yield* sql`CREATE TRIGGER session_memory_fts_delete AFTER DELETE ON session_memory BEGIN
    INSERT INTO session_memory_fts(session_memory_fts, rowid, title, summary)
    VALUES ('delete', old.rowid, old.title, old.summary);
  END`;
});
