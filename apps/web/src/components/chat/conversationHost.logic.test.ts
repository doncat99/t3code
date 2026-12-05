import { describe, expect, it } from "vite-plus/test";
import { conversationHostThreadId } from "./conversationHost.logic";

describe("native conversation host identity", () => {
  it("binds conversation and compact layouts to their native thread", () => {
    expect(conversationHostThreadId("conversation", "thread-a")).toBe("thread-a");
    expect(conversationHostThreadId("compact", "thread-a")).toBe("thread-a");
    expect(conversationHostThreadId("workbench", "thread-a")).toBeUndefined();
  });
});
