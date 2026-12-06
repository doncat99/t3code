import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  MessageId,
  ProjectId,
  ThreadId,
  TurnItemId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";

export const OrchestrationThreadSearchSource = Schema.Literals(["user", "assistant"]);
export type OrchestrationThreadSearchSource = typeof OrchestrationThreadSearchSource.Type;

/** Longer queries are cut to this before they are sent. */
export const THREAD_SEARCH_QUERY_MAX_LENGTH = 200;

// The server's SQLite client is synchronous and single-connection. Bound both
// scan input and response size so a search cannot monopolize that connection.
export const OrchestrationSearchThreadsInput = Schema.Struct({
  query: TrimmedString.check(
    Schema.isMinLength(2),
    Schema.isMaxLength(THREAD_SEARCH_QUERY_MAX_LENGTH),
  ),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
});
export type OrchestrationSearchThreadsInput = typeof OrchestrationSearchThreadsInput.Type;

export const OrchestrationThreadSearchMatch = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  source: OrchestrationThreadSearchSource,
  snippet: Schema.String.check(Schema.isMaxLength(240)),
  messageCreatedAt: Schema.NullOr(IsoDateTime),
  /**
   * How well the message matches: 1 for whole words, 0.8 when a word only
   * starts one, 0.3 when one only appears inside words, 0.25 more when the
   * words are written together as typed, else 0.1 more when they are near.
   * Older servers omit it.
   */
  quality: Schema.optionalKey(Schema.Finite),
  /** How many of the thread's newest messages match. Older servers omit it. */
  hits: Schema.optionalKey(Schema.Int),
  /** The message the snippet is from. Older servers omit it. */
  messageId: Schema.optionalKey(MessageId),
  itemId: Schema.optionalKey(TurnItemId),
});
export type OrchestrationThreadSearchMatch = typeof OrchestrationThreadSearchMatch.Type;

export const OrchestrationSearchThreadsResult = Schema.Struct({
  matches: Schema.Array(OrchestrationThreadSearchMatch),
});
export type OrchestrationSearchThreadsResult = typeof OrchestrationSearchThreadsResult.Type;

export const OrchestrationMessageMaterialCursor = Schema.Struct({
  updatedAt: IsoDateTime,
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(2048)),
});
export const OrchestrationPageMessageMaterialsInput = Schema.Struct({
  projectIds: Schema.Array(ProjectId).check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 101 })),
  after: Schema.optionalKey(OrchestrationMessageMaterialCursor),
  materialId: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(2048))),
  query: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
});
export type OrchestrationPageMessageMaterialsInput =
  typeof OrchestrationPageMessageMaterialsInput.Type;
export const OrchestrationMessageMaterial = Schema.Struct({
  id: TrimmedNonEmptyString,
  projectId: ProjectId,
  threadId: ThreadId,
  messageId: MessageId,
  itemId: TurnItemId,
  role: OrchestrationThreadSearchSource,
  title: Schema.String.check(Schema.isMaxLength(1024)),
  excerpt: Schema.String.check(Schema.isMaxLength(1600)),
  updatedAt: IsoDateTime,
});
export const OrchestrationPageMessageMaterialsResult = Schema.Struct({
  materials: Schema.Array(OrchestrationMessageMaterial).check(Schema.isMaxLength(101)),
  hasMore: Schema.Boolean,
});
export type OrchestrationPageMessageMaterialsResult =
  typeof OrchestrationPageMessageMaterialsResult.Type;

export class OrchestrationSearchThreadsError extends Schema.TaggedError<OrchestrationSearchThreadsError>()(
  "OrchestrationSearchThreadsError",
  {
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {}
