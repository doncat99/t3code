import type { ConversationLayout } from "../../conversationLayout";

export function conversationHostThreadId(layout: ConversationLayout, threadId: string | undefined) {
  return layout === "workbench" ? undefined : threadId;
}
