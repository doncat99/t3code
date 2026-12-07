import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

class InvalidImportedTranscript extends Schema.TaggedError<InvalidImportedTranscript>()(
  "InvalidImportedTranscript",
  { threadId: Schema.String },
) {}

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const invalid = yield* sql<{ threadId: string }>`
    SELECT thread_id AS "threadId" FROM provider_session_runtime
    WHERE CASE WHEN json_valid(runtime_payload_json) THEN
      CASE WHEN json_type(runtime_payload_json, '$.importedTranscripts') IS NULL THEN 0
      WHEN json_type(runtime_payload_json, '$.importedTranscripts') <> 'array' THEN 1
      ELSE EXISTS (
        SELECT 1 FROM json_each(runtime_payload_json, '$.importedTranscripts')
        WHERE CASE WHEN type <> 'object' THEN 1 ELSE
          COALESCE(json_extract(value, '$.provider') NOT IN ('codex', 'claudeAgent', 'pi'), 1)
          OR COALESCE(json_type(value, '$.providerInstanceId') <> 'text' OR length(trim(json_extract(value, '$.providerInstanceId'))) = 0, 1)
          OR COALESCE(json_type(value, '$.providerSessionId') <> 'text' OR length(trim(json_extract(value, '$.providerSessionId'))) = 0, 1)
          OR COALESCE(json_type(value, '$.filePath') <> 'text' OR length(trim(json_extract(value, '$.filePath'))) = 0, 1)
          OR COALESCE(json_type(value, '$.contentDigest') NOT IN ('null', 'text'), 0)
          OR CASE WHEN json_type(value, '$.contentDigest') = 'text' THEN
            length(json_extract(value, '$.contentDigest')) <> 64
            OR json_extract(value, '$.contentDigest') GLOB '*[^a-f0-9]*' ELSE 0 END
        END
      ) END ELSE runtime_payload_json IS NOT NULL END
    LIMIT 1
  `;
  if (invalid[0]) return yield* new InvalidImportedTranscript({ threadId: invalid[0].threadId });
  yield* sql`
    UPDATE provider_session_runtime
    SET runtime_payload_json = json_set(runtime_payload_json, '$.importedTranscripts', json((
      SELECT json_group_array(json(json_set(
        json_remove(value, '$.size', '$.mtimeMs', '$.device', '$.inode', '$.birthtimeMs'),
        '$.contentDigest', json_extract(value, '$.contentDigest')
      ))) FROM json_each(runtime_payload_json, '$.importedTranscripts')
    )))
    WHERE CASE WHEN json_valid(runtime_payload_json)
      THEN json_type(runtime_payload_json, '$.importedTranscripts') = 'array' ELSE 0 END
  `;
});
