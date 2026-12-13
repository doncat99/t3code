import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import {
  configureWorkbenchHost,
  type ConversationHost,
  type ConversationHostCommand,
} from "../../workbenchHost";
import { submitConversationHostTurn, useConversationHost } from "./conversationHost";

const host: ConversationHost = {
  readContext: async () => null,
  subscribe: () => () => {},
  onState: () => {},
};
configureWorkbenchHost({
  httpBaseUrl: "http://localhost",
  wsBaseUrl: "ws://localhost",
  readBearerToken: async () => "",
  conversation: host,
});

it("stages files-only drafts without replacing existing text and reports failures", async () => {
  let receive: ((command: ConversationHostCommand) => void) | undefined;
  const onState = vi.fn();
  Object.assign(host, {
    readContext: async () => null,
    subscribe: (_id: string, listener: (command: ConversationHostCommand) => void) => {
      receive = listener;
      return () => {};
    },
    onState,
  });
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
  await using _screen = await render(<Harness />);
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
  delete host.submitTurn;
  expect(await submitConversationHostTurn(event)).toBe(false);
  const submitTurn = vi.fn(async () => true);
  host.submitTurn = submitTurn;
  expect(await submitConversationHostTurn(event)).toBe(true);
  expect(submitTurn).toHaveBeenCalledWith(event);
  submitTurn.mockRejectedValueOnce(new Error("Business capability is not ready."));
  await expect(submitConversationHostTurn(event)).rejects.toThrow(
    "Business capability is not ready.",
  );
});
