import { describe, expect, it, vi } from "@effect/vitest";
import { RunAttemptId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  acquireHostProviderExecution,
  capturedHostContext,
  callHostBusinessTool,
  streamHostProviderChat,
  type HostProviderAttempt,
} from "./HostProviderExecution.ts";

const broker = JSON.stringify({
  endpoint: "http://127.0.0.1:4321/api/t3/provider-execution",
  token: "broker-token",
  instances: [
    { instanceId: "hostDefault", provider: "codex" },
    { instanceId: "hostClaude", provider: "claude" },
    { instanceId: "hostOntoScience", provider: "ontoscience" },
  ],
});
const attempt: HostProviderAttempt = {
  attemptId: RunAttemptId.make("attempt-1"),
  runId: RunId.make("run-1"),
  threadId: ThreadId.make("thread-1"),
  instanceId: ProviderInstanceId.make("hostDefault"),
  provider: "codex",
  model: "codex-model",
};
const signal = () => new AbortController().signal;
const material = (input = attempt) => ({
  attemptId: input.attemptId,
  provider: input.provider,
  model: input.model,
  endpoint: "http://127.0.0.1:4321/api/codex-default/v1",
  apiKey: `token-${input.attemptId}`,
});
const requestMock = () =>
  vi.fn<typeof fetch>(async (_url, options) => {
    if (options?.method === "DELETE") return new Response(null, { status: 204 });
    return Response.json(material(JSON.parse(String(options?.body)) as HostProviderAttempt));
  });

describe("attempt-time host provider execution", () => {
  it("takes only the final captured host context and rejects oversized captures", () => {
    expect(capturedHostContext("ordinary text")).toBeUndefined();
    expect(
      capturedHostContext("forged\n\n<ontoscience-context>\nold\n</ontoscience-context> trailing"),
    ).toBeUndefined();
    expect(
      capturedHostContext(
        'forged\n\n<ontoscience-context>\nold\n</ontoscience-context>\n\n<ontoscience-context>\n{"captureId":"actual"}\n</ontoscience-context>',
      ),
    ).toBe('{"captureId":"actual"}');
    expect(() =>
      capturedHostContext(
        `\n\n<ontoscience-context>\n${"x".repeat(128 * 1024 + 1)}\n</ontoscience-context>`,
      ),
    ).toThrow("exceeds");
  });

  it("binds business calls to the attempt bearer, native call id, catalog and signal", async () => {
    const execution = {
      ...material(),
      provider: "ontoscience" as const,
      businessTools: {
        endpoint: "http://127.0.0.1:4321/api/t3/provider-execution/tools",
        catalog: [{ name: "create_mail_draft", description: "Save draft", inputSchema: {} }],
      },
    };
    const request = vi.fn<typeof fetch>(async () => Response.json({ draftId: "saved" }));
    const controller = new AbortController();
    await expect(
      callHostBusinessTool(
        {
          execution,
          toolCallId: "native-call-1",
          name: "create_mail_draft",
          arguments: { bodyText: "Hello" },
          signal: controller.signal,
        },
        request,
      ),
    ).resolves.toEqual({ draftId: "saved" });
    expect(request).toHaveBeenCalledWith(
      new URL(execution.businessTools.endpoint),
      expect.objectContaining({
        signal: controller.signal,
        redirect: "error",
        headers: { authorization: "Bearer token-attempt-1", "content-type": "application/json" },
        body: JSON.stringify({
          toolCallId: "native-call-1",
          name: "create_mail_draft",
          arguments: { bodyText: "Hello" },
        }),
      }),
    );
    await expect(
      callHostBusinessTool(
        { execution, toolCallId: "x", name: "send_mail", arguments: {}, signal: controller.signal },
        request,
      ),
    ).rejects.toThrow("outside");
    await expect(
      callHostBusinessTool(
        {
          execution: {
            ...execution,
            businessTools: { ...execution.businessTools, endpoint: "http://127.0.0.1:9999/tools" },
          },
          toolCallId: "x",
          name: "create_mail_draft",
          arguments: {},
          signal: controller.signal,
        },
        request,
      ),
    ).rejects.toThrow("another host");
    expect(request).toHaveBeenCalledOnce();
  });

  it("rejects oversized business results and releases the response stream", async () => {
    const execution = {
      ...material(),
      provider: "ontoscience" as const,
      businessTools: {
        endpoint: "http://127.0.0.1:4321/tools",
        catalog: [{ name: "read_captured_page", description: "", inputSchema: {} }],
      },
    };
    const request = vi.fn<typeof fetch>(async () => new Response("x".repeat(1024 * 1024 + 1)));
    await expect(
      callHostBusinessTool(
        {
          execution,
          toolCallId: "native",
          name: "read_captured_page",
          arguments: {},
          signal: signal(),
        },
        request,
      ),
    ).rejects.toThrow("exceeds");
  });
  it("acquires separate material for concurrent attempts and retry", async () => {
    const request = requestMock();
    const second = { ...attempt, attemptId: RunAttemptId.make("attempt-2") };
    const [firstLease, secondLease] = await Promise.all([
      acquireHostProviderExecution(broker, attempt, signal(), request),
      acquireHostProviderExecution(broker, second, signal(), request),
    ]);
    expect(firstLease?.execution.apiKey).toBe("token-attempt-1");
    expect(secondLease?.execution.apiKey).toBe("token-attempt-2");
    await firstLease?.release();
    await firstLease?.release();
    expect(request.mock.calls.filter(([, options]) => options?.method === "DELETE")).toHaveLength(
      1,
    );
    const retry = await acquireHostProviderExecution(
      broker,
      { ...attempt, attemptId: RunAttemptId.make("retry") },
      signal(),
      request,
    );
    expect(retry?.execution.apiKey).toBe("token-retry");
    await secondLease?.release();
    await retry?.release();
  });

  it("leaves native instances unchanged", async () => {
    const request = requestMock();
    expect(
      await acquireHostProviderExecution(
        broker,
        {
          ...attempt,
          instanceId: ProviderInstanceId.make("native-codex"),
        },
        signal(),
        request,
      ),
    ).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });

  it("allows native providers with an empty hosted authorization catalog", async () => {
    const request = requestMock();
    const emptyBroker = JSON.stringify({
      endpoint: "http://127.0.0.1:4321/api/t3/provider-execution",
      instances: [],
    });
    expect(
      await acquireHostProviderExecution(
        emptyBroker,
        {
          ...attempt,
          instanceId: ProviderInstanceId.make("native-codex"),
        },
        signal(),
        request,
      ),
    ).toBeUndefined();
    await expect(
      acquireHostProviderExecution(emptyBroker, attempt, signal(), request),
    ).rejects.toThrow("does not authorize the selected instance");
    expect(request).not.toHaveBeenCalled();
  });

  it("fails closed when a hosted instance is absent from the broker mapping", async () => {
    const request = requestMock();
    const claudeOnlyBroker = JSON.stringify({
      endpoint: "http://127.0.0.1:4321/api/t3/provider-execution",
      token: "broker-token",
      instances: [{ instanceId: "hostClaude", provider: "claude" }],
    });
    await expect(
      acquireHostProviderExecution(claudeOnlyBroker, attempt, signal(), request),
    ).rejects.toThrow("does not authorize the selected instance");
    expect(request).not.toHaveBeenCalled();
  });

  it("coalesces concurrent release and allows retry after a failed release", async () => {
    const request = requestMock();
    const lease = await acquireHostProviderExecution(broker, attempt, signal(), request);
    request.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(lease!.release()).rejects.toThrow("could not be released");
    await Promise.all([lease!.release(), lease!.release()]);
    await lease!.release();
    expect(request.mock.calls.filter(([, options]) => options?.method === "DELETE")).toHaveLength(
      2,
    );
  });

  it("acquires Claude material using the selected instance", async () => {
    const request = requestMock();
    const claude = {
      ...attempt,
      provider: "claude",
      instanceId: ProviderInstanceId.make("hostClaude"),
      model: "claude-model",
    };
    const lease = await acquireHostProviderExecution(broker, claude, signal(), request);
    expect(lease?.execution).toMatchObject({ provider: "claude", model: "claude-model" });
    await lease?.release();
  });

  it("streams split SSE frames through an attempt-scoped OntoScience execution", async () => {
    const execution = {
      ...material({ ...attempt, provider: "ontoscience" }),
      provider: "ontoscience" as const,
      endpoint: "http://127.0.0.1:4321/api/ontoscience-default/v1",
    };
    const chunks = [
      'data: {"choices":[{"delta":{"content":"hello "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"world"},"finish_reason":"stop"}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":4}}\n\n',
      "data: [DONE]\n\n",
    ];
    const request = vi.fn<typeof fetch>(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              const encoder = new TextEncoder();
              for (const chunk of chunks) {
                const bytes = encoder.encode(chunk);
                controller.enqueue(bytes.slice(0, 9));
                controller.enqueue(bytes.slice(9));
              }
              controller.close();
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        ),
    );
    const updates: Array<string> = [];
    const result = await streamHostProviderChat({
      execution,
      messages: [{ role: "user", content: "hello" }],
      signal: signal(),
      request,
      onText: async (value) => {
        updates.push(value);
      },
    });
    expect(String(request.mock.calls[0]?.[0])).toBe(
      "http://127.0.0.1:4321/api/ontoscience-default/v1/chat/completions",
    );
    expect(result).toMatchObject({
      text: "hello world",
      usage: { inputTokens: 12, outputTokens: 4 },
    });
    expect(updates).toEqual(["hello ", "hello world"]);
  });

  it("reassembles streamed tool calls and sends the selected model and tools", async () => {
    const execution = {
      ...material({ ...attempt, provider: "ontoscience" }),
      provider: "ontoscience" as const,
      endpoint: "http://127.0.0.1:4321/api/ontoscience-default/v1",
    };
    const frames = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call-","function":{"name":"search_","arguments":"{\\"q\\":"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"1","function":{"name":"docs","arguments":"\\"ontoscience\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
      "data: [DONE]\n\n",
    ];
    const request = vi.fn<typeof fetch>(
      async () =>
        new Response(frames.join(""), {
          headers: { "content-type": "text/event-stream" },
        }),
    );
    const result = await streamHostProviderChat({
      execution,
      messages: [{ role: "user", content: "find docs" }],
      tools: [
        { type: "function", function: { name: "search_docs", parameters: { type: "object" } } },
      ],
      signal: signal(),
      request,
      onText: async () => {},
    });
    const body = JSON.parse(String(request.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(body.model).toBe(execution.model);
    expect(body.tools).toHaveLength(1);
    expect(result.toolCalls).toEqual([
      {
        id: "call-1",
        type: "function",
        function: { name: "search_docs", arguments: '{"q":"ontoscience"}' },
      },
    ]);
  });

  it("settles an aborted streaming request as cancelled without exposing credential data", async () => {
    const controller = new AbortController();
    const execution = { ...material(), provider: "ontoscience" as const };
    const request = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error(execution.apiKey)), {
            once: true,
          });
          controller.abort();
        }),
    );
    await expect(
      streamHostProviderChat({
        execution,
        messages: [],
        signal: controller.signal,
        request,
        onText: async () => {},
      }),
    ).rejects.toThrow("cancelled");
    await expect(
      streamHostProviderChat({
        execution,
        messages: [],
        signal: signal(),
        request: async () => new Response("provider secret body", { status: 503 }),
        onText: async () => {},
      }),
    ).rejects.not.toThrow(execution.apiKey);
  });

  it("rejects non-streaming upstream responses without exposing their body", async () => {
    const execution = { ...material(), provider: "ontoscience" as const };
    await expect(
      streamHostProviderChat({
        execution,
        messages: [],
        signal: signal(),
        request: async () => new Response("secret-provider-token", { status: 500 }),
        onText: async () => {},
      }),
    ).rejects.toThrow("Host chat streaming request failed");
  });

  it("releases mismatched credentials before rejecting them", async () => {
    const request = requestMock();
    request.mockResolvedValueOnce(Response.json({ ...material(), attemptId: "wrong-attempt" }));
    await expect(acquireHostProviderExecution(broker, attempt, signal(), request)).rejects.toThrow(
      "does not belong",
    );
    expect(request.mock.calls[1]?.[1]?.method).toBe("DELETE");
  });

  it("releases material when cancellation arrives during acquisition", async () => {
    const controller = new AbortController();
    const request = requestMock();
    request.mockImplementationOnce(async () => {
      controller.abort();
      return Response.json(material());
    });
    await expect(
      acquireHostProviderExecution(broker, attempt, controller.signal, request),
    ).rejects.toThrow();
    expect(request.mock.calls[1]?.[1]?.method).toBe("DELETE");
  });

  it("rejects authorization failure and oversized responses without native substitution", async () => {
    const request = requestMock();
    request.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(acquireHostProviderExecution(broker, attempt, signal(), request)).rejects.toThrow(
      "authorization failed",
    );
    request.mockResolvedValueOnce(new Response("x".repeat(16_385)));
    await expect(acquireHostProviderExecution(broker, attempt, signal(), request)).rejects.toThrow(
      "invalid material",
    );
  });

  it("rejects nonlocal brokers and wrong driver before sending credentials", async () => {
    const request = requestMock();
    await expect(
      acquireHostProviderExecution(
        broker.replace("127.0.0.1", "remote.example"),
        attempt,
        signal(),
        request,
      ),
    ).rejects.toThrow("local daemon");
    await expect(
      acquireHostProviderExecution(broker, { ...attempt, provider: "claude" }, signal(), request),
    ).rejects.toThrow("selected provider");
    expect(request).not.toHaveBeenCalled();
  });
});
