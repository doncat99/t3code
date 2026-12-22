import { useEffect, useRef } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  readWorkbenchHost,
  type ConversationHost,
  type ConversationHostCommand,
} from "../../workbenchHost";
import {
  completedHostAssistantMessages,
  type HostAssistantMessage,
} from "./conversationHost.logic";

/** Only an explicitly selected business capability takes ownership of a turn. */
export async function submitConversationHostTurn(
  event: Parameters<NonNullable<ConversationHost["submitTurn"]>>[0],
): Promise<boolean> {
  return (await readWorkbenchHost()?.conversation?.submitTurn?.(event)) ?? false;
}

/** Read live business context directly from the native React host at submission. */
export async function readConversationHostContext(
  threadId: string,
  prompt?: string,
  scope?: { projectId: string; draft: boolean },
): Promise<string | null> {
  const context =
    (await readWorkbenchHost()?.conversation?.readContext(threadId, prompt, scope)) ?? null;
  if (context !== null && (typeof context !== "string" || context.length > 131072))
    throw new Error("Business context is unavailable or exceeds its limit.");
  return context;
}

export function useConversationHost(input: {
  threadId: string | undefined;
  draft: (text: string | undefined, files?: File[]) => Promise<void>;
  send: (text: string, files?: File[]) => Promise<void>;
  stop: () => void;
  assistant: { id: string; text: string; runId: string | null } | undefined;
  working: boolean;
  error: string | null;
  messages: ReadonlyArray<HostAssistantMessage>;
  runs: ReadonlyArray<{ id: string; status: string }>;
}) {
  const host = readWorkbenchHost()?.conversation;
  const delivered = useRef<{ threadId: string; messageId: string; updatedAt: string } | null>(null);
  const request = useRef<{
    id: string;
    threadId: string;
    previousAssistantId: string | undefined;
  } | null>(null);
  const receive = useStableCallback((command: ConversationHostCommand) => {
    if (!input.threadId || command.threadId !== input.threadId) return;
    if (
      command.type === "draft" &&
      (command.text === undefined ||
        (typeof command.text === "string" && command.text.length <= 120000)) &&
      (command.text !== undefined || Boolean(command.files?.length))
    ) {
      void input.draft(command.text, command.files).catch((error: unknown) => {
        host?.onState({
          threadId: command.threadId,
          requestId: command.requestId ?? "draft",
          runId: null,
          content: "",
          streaming: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- replay only after subscription establishes the external business-result scope
  useEffect(() => {
    if (!host?.onAssistantMessage || !input.threadId) return;
    const messages = completedHostAssistantMessages(input.messages, input.runs);
    const previous = delivered.current;
    const index =
      previous?.threadId === input.threadId
        ? messages.findIndex((message) => message.id === previous.messageId)
        : -1;
    const pending =
      index < 0
        ? messages.slice(-1)
        : messages.slice(messages[index]?.updatedAt === previous?.updatedAt ? index + 1 : index);
    for (const message of pending) {
      delivered.current = {
        threadId: input.threadId,
        messageId: message.id,
        updatedAt: message.updatedAt,
      };
      host.onAssistantMessage({ ...delivered.current, text: message.text });
    }
  }, [host, input.threadId, input.messages, input.runs]);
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
