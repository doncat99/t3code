import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const gateScript = yield* sql<{ readonly name: string }>`
    SELECT name FROM pragma_table_info('scheduled_tasks') WHERE name = 'gate_script'
  `;
  if (gateScript.length === 0) {
    yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN gate_script TEXT`;
  }
});
