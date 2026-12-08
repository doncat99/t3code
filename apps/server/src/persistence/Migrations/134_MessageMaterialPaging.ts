import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const materialProjectId = yield* sql`
    SELECT name FROM pragma_table_info('orchestration_v2_projection_messages')
    WHERE name = 'material_project_id'
  `;
  if (materialProjectId.length === 0) {
    yield* sql`ALTER TABLE orchestration_v2_projection_messages ADD COLUMN material_project_id TEXT`;
  }
  yield* sql`UPDATE orchestration_v2_projection_messages SET material_project_id = (
    SELECT project_id FROM orchestration_v2_projection_threads threads
    WHERE threads.thread_id = orchestration_v2_projection_messages.thread_id
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS orchestration_v2_message_material_page_idx
    ON orchestration_v2_projection_messages(material_project_id, (-julianday(updated_at)),
      ('chat:' || thread_id || ':' || message_id))`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS orchestration_v2_message_material_insert
    AFTER INSERT ON orchestration_v2_projection_messages BEGIN
      UPDATE orchestration_v2_projection_messages SET material_project_id = (
        SELECT project_id FROM orchestration_v2_projection_threads WHERE thread_id = NEW.thread_id
      ) WHERE message_id = NEW.message_id;
    END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS orchestration_v2_message_material_thread_update
    AFTER UPDATE OF project_id ON orchestration_v2_projection_threads BEGIN
      UPDATE orchestration_v2_projection_messages SET material_project_id = NEW.project_id
      WHERE thread_id = NEW.thread_id;
    END`;
});
