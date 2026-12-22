import { describe, expect, it } from "vite-plus/test";
import { completedHostAssistantMessages } from "./conversationHost.logic";
import type { ChatMessage } from "../../types";

describe("native conversation host identity", () => {
  it("returns only non-streaming assistant text from successfully completed native runs", () => {
    const message = {
      id: "a",
      role: "assistant",
      text: "complete",
      streaming: false,
      runId: "done",
      updatedAt: "2026-12-06T00:00:00Z",
    } as ChatMessage;
    const messages = [
      message,
      { ...message, id: "stream", streaming: true },
      { ...message, id: "failed", runId: "failed" },
      { ...message, id: "active", runId: "active" },
      { ...message, id: "empty", text: " " },
      { ...message, id: "user", role: "user" },
      { ...message, id: "orphan", runId: null },
    ] as ChatMessage[];
    expect(
      completedHostAssistantMessages(messages, [
        { id: "done", status: "completed" },
        { id: "failed", status: "failed" },
        { id: "active", status: "running" },
      ]),
    ).toEqual([message]);
  });
});
