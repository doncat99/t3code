import { useEffect, useRef } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { readWorkbenchHost, type ConversationHostCommand } from "../../workbenchHost";

/** Read live business context directly from the native React host at submission. */
export async function readConversationHostContext(threadId: string): Promise<string | null> {
  const context = (await readWorkbenchHost()?.conversation?.readContext(threadId)) ?? null;
  if (context !== null && (typeof context !== "string" || context.length > 131072))
    throw new Error("Business context is unavailable or exceeds its limit.");
  return context;
}

export function useConversationHost(input: {
  threadId: string | undefined;
  draft: (text: string) => void;
  send: (text: string, files?: File[]) => Promise<void>;
  stop: () => void;
  assistant: { id: string; text: string; runId: string | null } | undefined;
  working: boolean;
  error: string | null;
}) {
  const host = readWorkbenchHost()?.conversation;
  const request = useRef<{
    id: string;
    threadId: string;
    previousAssistantId: string | undefined;
  } | null>(null);
  const receive = useStableCallback((command: ConversationHostCommand) => {
    if (!input.threadId || command.threadId !== input.threadId) return;
    if (
      command.type === "draft" &&
      typeof command.text === "string" &&
      command.text.length <= 120000
    )
      input.draft(command.text);
    if (
      command.type === "send" &&
      typeof command.text === "string" &&
      command.text.length <= 120000 &&
      command.requestId
    ) {
      request.current = {
        id: command.requestId,
        threadId: command.threadId,
        previousAssistantId: input.assistant?.id,
      };
      void input.send(command.text, command.files).catch((error: unknown) => {
        host?.onState({
          threadId: command.threadId,
          requestId: command.requestId!,
          runId: null,
          content: "",
          streaming: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
    if (command.type === "stop") input.stop();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to the native host's business actions while this thread is mounted
  useEffect(
    () => (input.threadId ? host?.subscribe(input.threadId, receive) : undefined),
    [host, input.threadId, receive],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- return native assistant state to the host's preview/apply owner
  useEffect(() => {
    const current = request.current;
    if (!host || !input.threadId || !current || current.threadId !== input.threadId) return;
    host.onState({
      threadId: input.threadId,
      requestId: current.id,
      runId:
        input.assistant?.id !== current.previousAssistantId
          ? (input.assistant?.runId ?? null)
          : null,
      content:
        input.assistant?.id !== current.previousAssistantId ? (input.assistant?.text ?? "") : "",
      streaming: input.working,
      error: input.error,
    });
  }, [
    host,
    input.threadId,
    input.assistant?.id,
    input.assistant?.text,
    input.assistant?.runId,
    input.working,
    input.error,
  ]);
}
