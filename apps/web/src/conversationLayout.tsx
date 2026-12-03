import { createContext, useContext } from "react";

export type ConversationLayout = "workbench" | "conversation" | "compact";

// Presentation belongs to the frame, not shared storage or the thread's tool permissions.
export function readConversationLayout(search: string): ConversationLayout {
  const value = new URLSearchParams(search).get("layout");
  return value === "conversation" || value === "compact" ? value : "workbench";
}

export const ConversationLayoutContext = createContext<ConversationLayout>("workbench");

export function useConversationLayout() {
  return useContext(ConversationLayoutContext);
}
