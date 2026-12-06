import type { ConversationLayout } from "../../conversationLayout";
import type { ChatMessage } from "../../types";
import * as DateTime from "effect/DateTime";
export type HostAssistantMessage = Pick<
  ChatMessage,
  "id" | "role" | "text" | "streaming" | "runId"
> & { updatedAt: string | DateTime.Utc };

export function completedHostAssistantMessages(
  messages: ReadonlyArray<HostAssistantMessage>,
  runs: ReadonlyArray<{ id: string; status: string }>,
) {
  const completed = new Set(runs.filter((run) => run.status === "completed").map((run) => run.id));
  return messages
    .filter(
      (message) =>
        message.role === "assistant" &&
        !message.streaming &&
        message.text.trim() !== "" &&
        message.runId !== null &&
        completed.has(message.runId),
    )
    .map((message) => ({
      ...message,
      updatedAt:
        typeof message.updatedAt === "string"
          ? message.updatedAt
          : DateTime.formatIso(message.updatedAt),
    }));
}

export function conversationHostThreadId(layout: ConversationLayout, threadId: string | undefined) {
  return layout === "workbench" ? undefined : threadId;
}
