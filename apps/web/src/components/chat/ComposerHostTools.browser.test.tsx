import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { configureWorkbenchHost } from "../../workbenchHost";
import { ComposerHostTools } from "./ComposerHostTools";

const host = {
  onComposerToolsChange: vi.fn(),
  onComposerToolsUnmount: vi.fn(),
};
configureWorkbenchHost({
  httpBaseUrl: "http://localhost",
  wsBaseUrl: "ws://localhost",
  readBearerToken: async () => "",
  ...host,
});

it("updates the embedding slot with the active thread and releases it on unmount", async () => {
  const first = {
    threadId: "thread-a",
    prompt: "Draft",
    modelSelection: { instanceId: "provider", model: "model" },
    contextWindow: { usedTokens: 120, maxTokens: 1000 },
  };
  let update = (_state: typeof first) => {};
  const { useState } = await import("react");
  function Harness() {
    const [state, setState] = useState(first);
    update = setState;
    return <ComposerHostTools state={state} />;
  }
  const screen = await render(<Harness />);
  const node = screen.container.querySelector("[data-chat-composer-host-tools]");
  expect(node).not.toBeNull();
  expect(host.onComposerToolsChange).toHaveBeenLastCalledWith(node, first);
  const next = { ...first, threadId: "thread-b", prompt: "Other draft" };
  await act(async () => update(next));
  expect(host.onComposerToolsChange).toHaveBeenLastCalledWith(node, next);
  await screen[Symbol.asyncDispose]();
  expect(host.onComposerToolsUnmount).toHaveBeenCalledWith(node);
});
