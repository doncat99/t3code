import { randomUUID } from "../../lib/utils";
import { useEffect, useRef } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { conversationHostOrigin, isConversationHostMessage } from "./conversationHost.logic";

const channel = "t3-conversation";

function hostOrigin() {
  return conversationHostOrigin(window.location.search, window.parent === window);
}

/** Ask at submission time so an unsaved editor revision cannot lag behind the turn. */
export async function readConversationHostContext(threadId: string): Promise<string | null> {
  const origin = hostOrigin();
  if (!origin) return null;
  const requestId = randomUUID();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
    };
    const receive = (event: MessageEvent) => {
      if (
        event.source !== window.parent ||
        event.origin !== origin ||
        !isConversationHostMessage(event.data, threadId, "context") ||
        event.data.type !== "context" ||
        event.data.requestId !== requestId
      )
        return;
      cleanup();
      if (typeof event.data.context !== "string" || event.data.context.length > 131072) {
        reject(new Error("Business context is unavailable or exceeds its limit."));
      } else resolve(event.data.context);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Business context host did not respond. Reopen this conversation."));
    }, 10000);
    window.addEventListener("message", receive);
    window.parent.postMessage({ channel, type: "context-request", requestId, threadId }, origin);
  });
}

export function useConversationHost(input: {
  threadId: string | undefined;
  draft: (text: string) => void;
  send: (text: string) => void;
  stop: () => void;
  assistant: { id: string; text: string } | undefined;
  working: boolean;
  error: string | null;
}) {
  const request = useRef<{ id: string; previousAssistantId: string | undefined } | null>(null);
  const receive = useStableCallback((event: MessageEvent) => {
    const origin = hostOrigin();
    const data = event.data;
    if (
      !origin ||
      event.source !== window.parent ||
      event.origin !== origin ||
      !input.threadId ||
      !isConversationHostMessage(data, input.threadId, ["draft", "send", "stop"])
    )
      return;
    if (data.type === "draft" && typeof data.text === "string" && data.text.length <= 120000)
      input.draft(data.text);
    if (
      data.type === "send" &&
      typeof data.text === "string" &&
      data.text.length <= 120000 &&
      typeof data.requestId === "string"
    ) {
      request.current = { id: data.requestId, previousAssistantId: input.assistant?.id };
      input.send(data.text);
    }
    if (data.type === "stop") input.stop();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- authenticate the parent window before accepting host commands
  useEffect(() => {
    const origin = hostOrigin();
    if (!origin || !input.threadId) return;
    window.addEventListener("message", receive);
    window.parent.postMessage({ channel, type: "ready", threadId: input.threadId }, origin);
    return () => window.removeEventListener("message", receive);
  }, [input.threadId, receive]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publish native execution state to the business owner's preview/apply surface
  useEffect(() => {
    const origin = hostOrigin();
    const current = request.current;
    if (!origin || !input.threadId || !current) return;
    window.parent.postMessage(
      {
        channel,
        type: "state",
        threadId: input.threadId,
        requestId: current.id,
        content:
          input.assistant?.id !== current.previousAssistantId ? (input.assistant?.text ?? "") : "",
        streaming: input.working,
        error: input.error,
      },
      origin,
    );
  }, [input.threadId, input.assistant?.id, input.assistant?.text, input.working, input.error]);
}
