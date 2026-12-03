import { describe, expect, it } from "vitest";
import {
  conversationHostOrigin,
  conversationHostThreadId,
  isConversationHostMessage,
  validateConversationRouteSearch,
} from "./conversationHost.logic";

describe("embedded conversation host contract", () => {
  it("keeps native thread identity for full and compact hosted conversations", () => {
    expect(conversationHostThreadId("conversation", "thread-a")).toBe("thread-a");
    expect(conversationHostThreadId("compact", "thread-a")).toBe("thread-a");
    expect(conversationHostThreadId("workbench", "thread-a")).toBeUndefined();
  });

  it("accepts only explicit HTTP(S) host origins inside conversation layouts", () => {
    expect(
      conversationHostOrigin("?layout=conversation&parentOrigin=https%3A%2F%2Fonto.example", false),
    ).toBe("https://onto.example");
    expect(
      conversationHostOrigin("?layout=compact&parentOrigin=http%3A%2F%2Flocalhost%3A3000", false),
    ).toBe("http://localhost:3000");
    expect(
      conversationHostOrigin("?layout=workbench&parentOrigin=https%3A%2F%2Fonto.example", false),
    ).toBeNull();
    expect(
      conversationHostOrigin("?layout=compact&parentOrigin=javascript%3Aalert(1)", false),
    ).toBeNull();
    expect(
      conversationHostOrigin(
        "?layout=compact&parentOrigin=https%3A%2F%2Fonto.example%2Fpath",
        false,
      ),
    ).toBeNull();
    expect(
      conversationHostOrigin("?layout=compact&parentOrigin=https%3A%2F%2Fonto.example", true),
    ).toBeNull();
  });

  it("retains host identity through route validation", () => {
    expect(
      validateConversationRouteSearch({
        layout: "conversation",
        parentOrigin: "https://onto.example",
        unrelated: "drop",
      }),
    ).toEqual({
      layout: "conversation",
      parentOrigin: "https://onto.example",
    });
    expect(validateConversationRouteSearch({ layout: "compact" })).toEqual({});
    expect(
      validateConversationRouteSearch({
        layout: "workbench",
        parentOrigin: "https://onto.example",
      }),
    ).toEqual({});
  });

  it("accepts only messages for the active native thread and channel", () => {
    expect(
      isConversationHostMessage(
        { channel: "t3-conversation", threadId: "thread-a", type: "ready" },
        "thread-a",
        "ready",
      ),
    ).toBe(true);
    expect(
      isConversationHostMessage(
        { channel: "other", threadId: "thread-a", type: "ready" },
        "thread-a",
        "ready",
      ),
    ).toBe(false);
    expect(
      isConversationHostMessage(
        { channel: "t3-conversation", threadId: "thread-b", type: "ready" },
        "thread-a",
        "ready",
      ),
    ).toBe(false);
    expect(
      isConversationHostMessage(
        { channel: "t3-conversation", threadId: "thread-a", type: "state" },
        "thread-a",
        "ready",
      ),
    ).toBe(false);
  });
});
