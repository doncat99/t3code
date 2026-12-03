import type { ConversationLayout } from "../../conversationLayout";

export function conversationHostThreadId(layout: ConversationLayout, threadId: string | undefined) {
  return layout === "workbench" ? undefined : threadId;
}

export function conversationHostOrigin(search: string, isTopLevel: boolean): string | null {
  if (isTopLevel) return null;
  const params = new URLSearchParams(search);
  if (params.get("layout") !== "conversation" && params.get("layout") !== "compact") return null;
  const value = params.get("parentOrigin");
  if (!value) return null;
  try {
    const origin = new URL(value);
    return origin.origin === value && ["http:", "https:"].includes(origin.protocol) ? value : null;
  } catch {
    return null;
  }
}

export function validateConversationRouteSearch(search: Record<string, unknown>) {
  return (search.layout === "conversation" || search.layout === "compact") &&
    typeof search.parentOrigin === "string"
    ? { layout: search.layout, parentOrigin: search.parentOrigin }
    : {};
}

export function isConversationHostMessage(
  data: unknown,
  expectedThreadId: string,
  expectedType: string | readonly string[],
) {
  if (!data || typeof data !== "object") return false;
  const value = data as Record<string, unknown>;
  return (
    value.channel === "t3-conversation" &&
    value.threadId === expectedThreadId &&
    (Array.isArray(expectedType)
      ? expectedType.includes(String(value.type))
      : value.type === expectedType)
  );
}
