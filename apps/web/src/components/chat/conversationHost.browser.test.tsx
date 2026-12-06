import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import type { ConversationHost, ConversationHostCommand } from "../../workbenchHost";

const state = vi.hoisted(() => ({ host: undefined as ConversationHost | undefined }));
vi.mock("../../workbenchHost", () => ({ readWorkbenchHost: () => ({ conversation: state.host }) }));
import { submitConversationHostTurn, useConversationHost } from "./conversationHost";

it("stages files-only drafts without replacing existing text and reports failures", async () => {
  let receive: ((command: ConversationHostCommand) => void) | undefined;
  const onState = vi.fn();
  state.host = {
    readContext: async () => null,
    subscribe: (_id, listener) => {
      receive = listener;
      return () => {};
    },
    onState,
  };
  const draft = vi.fn(async (_text: string | undefined, _files?: File[]) => {});
  function Harness() {
    useConversationHost({
      threadId: "thread",
      draft,
      send: async () => {},
      stop: () => {},
      assistant: undefined,
      working: false,
      error: null,
      messages: [],
      runs: [],
    });
    return null;
  }
  await render(<Harness />);
  const file = new File(["evidence"], "evidence.txt", { type: "text/plain" });
  await act(async () => {
    receive?.({ type: "draft", threadId: "thread", files: [file] });
  });
  expect(draft).toHaveBeenCalledWith(undefined, [file]);
  await act(async () => {
    receive?.({ type: "draft", threadId: "other", files: [file] });
  });
  expect(draft).toHaveBeenCalledTimes(1);
  draft.mockRejectedValueOnce(new Error("Attachment upload failed."));
  await act(async () => {
    receive?.({ type: "draft", threadId: "thread", requestId: "attach-1", files: [file] });
  });
  expect(onState).toHaveBeenCalledWith({
    threadId: "thread",
    requestId: "attach-1",
    runId: null,
    content: "",
    streaming: false,
    error: "Attachment upload failed.",
  });
});

it("delegates only explicitly selected business turns with the actual model and attachment boundary", async () => {
  const event = {
    threadId: "thread",
    text: "Analyze evidence",
    attachmentCount: 1,
    modelSelection: {
      instanceId: "hostDefault",
      model: "selected-model",
      options: [{ id: "verbosity", value: "high" }],
    },
  };
  state.host = { readContext: async () => null, subscribe: () => () => {}, onState: () => {} };
  expect(await submitConversationHostTurn(event)).toBe(false);
  const submitTurn = vi.fn(async () => true);
  state.host.submitTurn = submitTurn;
  expect(await submitConversationHostTurn(event)).toBe(true);
  expect(submitTurn).toHaveBeenCalledWith(event);
  submitTurn.mockRejectedValueOnce(new Error("Business capability is not ready."));
  await expect(submitConversationHostTurn(event)).rejects.toThrow(
    "Business capability is not ready.",
  );
});
