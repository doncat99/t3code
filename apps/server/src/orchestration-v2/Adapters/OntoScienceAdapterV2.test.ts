import { describe, expect, it, vi } from "@effect/vitest";
import {
  EnvironmentId,
  ThreadId,
  ProviderSessionId,
  RuntimeRequestId,
} from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as McpSchema from "effect/ai/McpSchema";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FileSystem from "effect/FileSystem";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

import { makeTurnInput } from "./AcpAdapter.testkit.ts";
import { makeOntoScienceAdapterV2 } from "./OntoScienceAdapterV2.ts";
import { ontoScienceMcpFormQuestions, ontoScienceMcpFormResponse } from "./OntoScienceAdapterV2.ts";
import { ServerConfig } from "../../config.ts";
import { resolveAttachmentPath } from "../../attachmentStore.ts";

const testLayer = Layer.mergeAll(
  IdAllocator.layer,
  McpProviderSessions.layer,
  ServerConfig.layerTest(process.cwd(), { prefix: "onto-attachment-" }),
).pipe(
  Layer.provideMerge(
    Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NodeCrypto.layerSecureRandom),
  ),
);

const form = Schema.decodeSync(McpSchema.ElicitRequestFormParams)({
  message: "Provide the search details.",
  requestedSchema: {
    type: "object",
    properties: {
      query: { type: "string", title: "Search query", minLength: 2 },
      limit: { type: "integer", title: "Result limit", minimum: 1, maximum: 10 },
      sources: {
        type: "array",
        title: "Sources",
        items: { type: "string", enum: ["papers", "books"] },
        minItems: 1,
      },
    },
    required: ["query", "limit", "sources"],
  },
});
const emptyForm = Schema.decodeSync(McpSchema.ElicitRequestFormParams)({
  message: "Approve the request.",
  requestedSchema: { type: "object", properties: {} },
});

describe("OntoScience MCP input", () => {
  it("projects form fields into T3 questions with choices and required state", () => {
    expect(ontoScienceMcpFormQuestions(form)).toMatchObject([
      { id: "query", header: "Search query", allowCustomAnswer: true, required: true },
      { id: "limit", header: "Result limit", allowCustomAnswer: true, required: true },
      {
        id: "sources",
        header: "Sources",
        multiSelect: true,
        required: true,
        options: [
          { value: "papers", label: "papers" },
          { value: "books", label: "books" },
        ],
      },
    ]);
  });

  it("returns typed form answers to MCP after validating the requested schema", () => {
    expect(
      ontoScienceMcpFormResponse(form, {
        requestId: RuntimeRequestId.make("runtime-request"),
        answers: { query: "model bank", limit: "4", sources: ["papers", "books"] },
      }),
    ).toEqual({
      action: "accept",
      content: { query: "model bank", limit: 4, sources: ["papers", "books"] },
    });
    expect(() =>
      ontoScienceMcpFormResponse(form, {
        requestId: RuntimeRequestId.make("runtime-request"),
        answers: { query: "x", limit: "0", sources: [] },
      }),
    ).toThrow();
  });

  it("passes an explicit decline through without accepting form data", () => {
    expect(
      ontoScienceMcpFormResponse(form, {
        requestId: RuntimeRequestId.make("runtime-request"),
        decision: "decline",
      }),
    ).toEqual({ action: "decline" });
  });

  it("preserves one-time and persistent approval decisions for empty MCP forms", () => {
    expect(
      ontoScienceMcpFormResponse(emptyForm, {
        requestId: RuntimeRequestId.make("runtime-request"),
        decision: "accept",
      }),
    ).toEqual({ action: "accept", content: {} });
    expect(
      ontoScienceMcpFormResponse(emptyForm, {
        requestId: RuntimeRequestId.make("runtime-request"),
        decision: "acceptForSession",
      }),
    ).toEqual({ action: "accept", _meta: { persist: "session" }, content: {} });
    expect(
      ontoScienceMcpFormResponse(emptyForm, {
        requestId: RuntimeRequestId.make("runtime-request"),
        decision: "acceptAlways",
      }),
    ).toEqual({ action: "accept", _meta: { persist: "always" }, content: {} });
  });

  it.live("keeps consecutive streamed turns and image history on the OntoScience provider", () =>
    Effect.gen(function* () {
      const instanceId = ProviderInstanceId.make("hostOntoScience");
      const threadId = ThreadId.make("thread-ontoscience-stream");
      const providerSessionId = ProviderSessionId.make("provider-session-ontoscience-stream");
      const selection = { instanceId, model: "hosted-chat-model" };
      const runtimePolicy = ProviderAdapter.ProviderAdapterRuntimePolicy.make({
        runtimeMode: "approval-required",
        interactionMode: "default",
        cwd: "/workspace",
      });
      const calls: Array<Record<string, unknown>> = [];
      const fs = yield* FileSystem.FileSystem;
      const config = yield* ServerConfig;
      const bytes = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC",
        "base64",
      );
      const image = {
        type: "image" as const,
        id: ChatAttachmentId.make("onto-image"),
        name: "evidence.png",
        mimeType: "image/png",
        sizeBytes: bytes.length,
      };
      const imagePath = resolveAttachmentPath({
        attachmentsDir: config.attachmentsDir,
        attachment: image,
      });
      if (!imagePath) throw new Error("Expected native image storage path");
      yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
      yield* fs.writeFile(imagePath, bytes);
      const originalFetch = globalThis.fetch;
      vi.stubGlobal("fetch", async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(
          'data: {"choices":[{"delta":{"content":"answer"},"finish_reason":"stop"}]}\n\n' +
            'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n' +
            "data: [DONE]\n\n",
          { headers: { "content-type": "text/event-stream" } },
        );
      });
      try {
        const adapter = yield* makeOntoScienceAdapterV2({ instanceId });
        const session = yield* adapter.openSession({
          threadId,
          providerSessionId,
          modelSelection: selection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection: selection,
          runtimePolicy,
        });
        const now = yield* DateTime.now;
        for (const ordinal of [1, 2]) {
          const turn = makeTurnInput({
            threadId,
            providerThread,
            instanceId,
            runtimePolicy,
            now,
            ordinal,
            modelSelection: selection,
          });
          yield* session.startTurn({
            ...turn,
            message: { ...turn.message, attachments: ordinal === 1 ? [image] : [] },
            hostProviderExecution: {
              attemptId: turn.attemptId,
              provider: "ontoscience",
              endpoint: "http://127.0.0.1:4321/api/ontoscience-default/v1",
              apiKey: "ephemeral-test-grant",
              model: selection.model,
            },
            conversationHistory:
              ordinal === 1
                ? []
                : [
                    {
                      createdBy: "agent",
                      creationSource: "provider",
                      id: turn.message.messageId,
                      threadId,
                      runId: turn.runId,
                      nodeId: turn.rootNodeId,
                      role: "assistant",
                      text: "prior OntoScience answer",
                      attachments: [image],
                      streaming: false,
                      createdAt: now,
                      updatedAt: now,
                    },
                  ],
          });
          const events = yield* session.events.pipe(
            Stream.takeUntil((event) => event.type === "turn.terminal"),
            Stream.runCollect,
          );
          expect(Array.from(events).every((event) => event.driver === "ontoscience")).toBe(true);
          expect(
            Array.from(events).some(
              (event) => event.type === "turn.terminal" && event.status === "completed",
            ),
          ).toBe(true);
        }
      } finally {
        vi.stubGlobal("fetch", originalFetch);
      }
      expect(calls).toHaveLength(2);
      expect(calls[0]?.messages).toHaveLength(1);
      expect(calls[1]?.messages).toMatchObject([
        {
          role: "assistant",
          content: [
            { type: "text", text: "prior OntoScience answer" },
            {
              type: "image_url",
              image_url: { url: `data:image/png;base64,${bytes.toString("base64")}` },
            },
          ],
        },
        { role: "user", content: "test prompt" },
      ]);
      expect(calls[0]?.messages).toMatchObject([
        {
          role: "user",
          content: [
            { type: "text", text: "test prompt" },
            {
              type: "image_url",
              image_url: { url: `data:image/png;base64,${bytes.toString("base64")}` },
            },
          ],
        },
      ]);
      expect(calls.every((call) => call.model === selection.model)).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("reuses the emitted error item for the failed terminal event", () =>
    Effect.gen(function* () {
      const instanceId = ProviderInstanceId.make("hostOntoScience");
      const threadId = ThreadId.make("thread-ontoscience-error");
      const providerSessionId = ProviderSessionId.make("provider-session-ontoscience-error");
      const selection = { instanceId, model: "hosted-chat-model" };
      const runtimePolicy = ProviderAdapter.ProviderAdapterRuntimePolicy.make({
        runtimeMode: "approval-required",
        interactionMode: "default",
        cwd: "/workspace",
      });
      const originalFetch = globalThis.fetch;
      vi.stubGlobal(
        "fetch",
        async () =>
          new Response(JSON.stringify({ error: { message: "upstream unavailable" } }), {
            status: 503,
            headers: { "content-type": "application/json" },
          }),
      );
      try {
        const adapter = yield* makeOntoScienceAdapterV2({ instanceId });
        const session = yield* adapter.openSession({
          threadId,
          providerSessionId,
          modelSelection: selection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection: selection,
          runtimePolicy,
        });
        const turn = makeTurnInput({
          threadId,
          providerThread,
          instanceId,
          runtimePolicy,
          now: yield* DateTime.now,
          ordinal: 1,
          modelSelection: selection,
        });
        yield* session.startTurn({
          ...turn,
          hostProviderExecution: {
            attemptId: turn.attemptId,
            provider: "ontoscience",
            endpoint: "http://127.0.0.1:4321/api/ontoscience-default/v1",
            apiKey: "ephemeral-test-grant",
            model: selection.model,
          },
        });
        const events = Array.from(
          yield* session.events.pipe(
            Stream.takeUntil((event) => event.type === "turn.terminal"),
            Stream.runCollect,
            Effect.timeout("10 seconds"),
          ),
        );
        const errorItem = events.find(
          (event) => event.type === "turn_item.updated" && event.turnItem.type === "error",
        );
        const terminal = events.find(
          (event) => event.type === "turn.terminal" && event.status === "failed",
        );
        expect(errorItem?.type).toBe("turn_item.updated");
        expect(terminal?.type).toBe("turn.terminal");
        if (errorItem?.type !== "turn_item.updated" || terminal?.type !== "turn.terminal") {
          throw new Error("OntoScience failure did not emit both failure events");
        }
        expect(terminal.failureItemId).toBe(errorItem.turnItem.id);
        expect(terminal.failureItemOrdinal).toBe(errorItem.turnItem.ordinal);
      } finally {
        vi.stubGlobal("fetch", originalFetch);
      }
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live.each([false, true])(
    "maps streamed tools through native events (business=%s)",
    (business) =>
      Effect.gen(function* () {
        const instanceId = ProviderInstanceId.make("hostOntoScience");
        const threadId = ThreadId.make("thread-ontoscience-tool");
        const providerSessionId = ProviderSessionId.make("provider-session-ontoscience-tool");
        const selection = { instanceId, model: "hosted-chat-model" };
        const runtimePolicy = ProviderAdapter.ProviderAdapterRuntimePolicy.make({
          runtimeMode: "approval-required",
          interactionMode: "default",
          cwd: "/workspace",
        });
        const modelRequests: Array<Record<string, unknown>> = [];
        const mcpMethods: string[] = [];
        const hostCalls: Array<Record<string, unknown>> = [];
        const originalFetch = globalThis.fetch;
        vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          const request = input instanceof Request ? input : new Request(input, init);
          if (request.url.endsWith("/chat/completions")) {
            const body = JSON.parse(await request.text()) as Record<string, unknown>;
            modelRequests.push(body);
            const isToolRound = modelRequests.length === 1;
            const delta = isToolRound
              ? {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call-1",
                      type: "function",
                      function: {
                        name: business ? "host_0" : "tool_0",
                        arguments: JSON.stringify({ query: "model bank" }),
                      },
                    },
                  ],
                }
              : { content: "Found doc-1." };
            const frame = JSON.stringify({
              choices: [{ delta, finish_reason: isToolRound ? "tool_calls" : "stop" }],
            });
            return new Response("data: " + frame + "\n\ndata: [DONE]\n\n", {
              headers: { "content-type": "text/event-stream" },
            });
          }
          if (request.url.endsWith("/business-tools")) {
            expect(request.headers.get("authorization")).toBe("Bearer ephemeral-test-grant");
            hostCalls.push((await request.json()) as Record<string, unknown>);
            return Response.json({ matches: ["doc-1"] });
          }
          if (!request.url.endsWith("/mcp")) throw new Error("Unexpected test request");
          const rpc = (await request.json()) as { id?: string | number; method: string };
          mcpMethods.push(rpc.method);
          if (rpc.method.startsWith("notifications/")) return new Response(null, { status: 202 });
          const result =
            rpc.method === "server/discover"
              ? {
                  supportedVersions: ["2026-07-28"],
                  capabilities: { tools: {} },
                  ttlMs: 1_000,
                  cacheScope: "private",
                }
              : rpc.method === "tools/list"
                ? {
                    ttlMs: 1_000,
                    cacheScope: "private",
                    tools: [
                      {
                        name: "search_docs",
                        description: "Search documents",
                        inputSchema: {
                          type: "object",
                          properties: { query: { type: "string" } },
                          required: ["query"],
                        },
                      },
                    ],
                  }
                : rpc.method === "tools/call"
                  ? {
                      ttlMs: 1_000,
                      cacheScope: "private",
                      content: [{ type: "text", text: JSON.stringify({ matches: ["doc-1"] }) }],
                      isError: false,
                    }
                  : undefined;
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }), {
            headers: { "content-type": "application/json" },
          });
        });
        try {
          const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
          yield* mcpSessions.set({
            environmentId: EnvironmentId.make("env-ontoscience-tool"),
            threadId,
            providerSessionId,
            providerInstanceId: instanceId,
            endpoint: "http://127.0.0.1:4321/mcp",
            authorizationHeader: "Bearer test-grant",
            browserToolsAvailable: false,
            tools: { servers: [], disabledSkills: [], fingerprint: "fixture" },
          });
          const adapter = yield* makeOntoScienceAdapterV2({ instanceId });
          const session = yield* adapter.openSession({
            threadId,
            providerSessionId,
            modelSelection: selection,
            runtimePolicy,
          });
          const providerThread = yield* session.ensureThread({
            threadId,
            modelSelection: selection,
            runtimePolicy,
          });
          const turn = makeTurnInput({
            threadId,
            providerThread,
            instanceId,
            runtimePolicy,
            now: yield* DateTime.now,
            ordinal: 1,
            modelSelection: selection,
          });
          yield* session.startTurn({
            ...turn,
            hostProviderExecution: {
              attemptId: turn.attemptId,
              provider: "ontoscience",
              endpoint: "http://127.0.0.1:4321/api/ontoscience-default/v1",
              apiKey: "ephemeral-test-grant",
              model: selection.model,
              ...(business
                ? {
                    businessTools: {
                      endpoint: "http://127.0.0.1:4321/business-tools",
                      catalog: [
                        {
                          name: "search_docs",
                          description: "Scoped search",
                          inputSchema: {
                            type: "object",
                            properties: { query: { type: "string" } },
                          },
                        },
                      ],
                    },
                  }
                : {}),
            },
          });
          const events = yield* session.events.pipe(
            Stream.takeUntil((event) => event.type === "turn.terminal"),
            Stream.runCollect,
            Effect.timeout("10 seconds"),
          );
          expect(
            Array.from(events).some(
              (event) =>
                event.type === "turn_item.updated" &&
                event.turnItem.type === "dynamic_tool" &&
                event.turnItem.status === "completed" &&
                event.turnItem.toolName === "search_docs" &&
                typeof event.turnItem.input === "object" &&
                event.turnItem.input !== null &&
                "query" in event.turnItem.input &&
                event.turnItem.input.query === "model bank" &&
                JSON.stringify(event.turnItem.output).includes("doc-1"),
            ),
          ).toBe(true);
          expect(Array.from(events)).toContainEqual(
            expect.objectContaining({ type: "turn.terminal", status: "completed" }),
          );
          if (business) {
            expect(mcpMethods).toEqual([]);
            expect(hostCalls).toEqual([
              { toolCallId: "call-1", name: "search_docs", arguments: { query: "model bank" } },
            ]);
          } else {
            expect(mcpMethods).toContain("tools/list");
            expect(mcpMethods).toContain("tools/call");
            expect(hostCalls).toEqual([]);
          }
          expect(modelRequests).toHaveLength(2);
          expect(modelRequests[0]?.tools).toHaveLength(1);
          expect(modelRequests[0]?.tools).toMatchObject([
            { function: { name: business ? "host_0" : "tool_0" } },
          ]);
          expect(modelRequests[1]?.messages).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ role: "tool", tool_call_id: "call-1" }),
            ]),
          );
        } finally {
          vi.stubGlobal("fetch", originalFetch);
        }
      }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("cancels an active OntoScience stream and emits an interrupted terminal event", () =>
    Effect.gen(function* () {
      const instanceId = ProviderInstanceId.make("hostOntoScience");
      const threadId = ThreadId.make("thread-ontoscience-cancel");
      const providerSessionId = ProviderSessionId.make("provider-session-ontoscience-cancel");
      const selection = { instanceId, model: "hosted-chat-model" };
      const runtimePolicy = ProviderAdapter.ProviderAdapterRuntimePolicy.make({
        runtimeMode: "approval-required",
        interactionMode: "default",
        cwd: "/workspace",
      });
      const originalFetch = globalThis.fetch;
      let markRequestStarted!: () => void;
      const requestStarted = new Promise<void>((resolve) => {
        markRequestStarted = resolve;
      });
      vi.stubGlobal("fetch", async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        markRequestStarted();
        return await new Promise<Response>((_resolve, reject) => {
          const abort = () => reject(new DOMException("Request cancelled", "AbortError"));
          if (init?.signal?.aborted) {
            abort();
            return;
          }
          init?.signal?.addEventListener("abort", abort, { once: true });
        });
      });
      try {
        const adapter = yield* makeOntoScienceAdapterV2({ instanceId });
        const session = yield* adapter.openSession({
          threadId,
          providerSessionId,
          modelSelection: selection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection: selection,
          runtimePolicy,
        });
        const turn = makeTurnInput({
          threadId,
          providerThread,
          instanceId,
          runtimePolicy,
          now: yield* DateTime.now,
          ordinal: 1,
          modelSelection: selection,
        });
        yield* session
          .startTurn({
            ...turn,
            hostProviderExecution: {
              attemptId: turn.attemptId,
              provider: "ontoscience",
              endpoint: "http://127.0.0.1:4321/api/ontoscience-default/v1",
              apiKey: "ephemeral-test-grant",
              model: selection.model,
            },
          })
          .pipe(Effect.timeout("5 seconds"));
        const startedEvents = Array.from(
          yield* session.events.pipe(
            Stream.takeUntil(
              (event) =>
                event.type === "provider_turn.updated" && event.providerTurn.status === "running",
            ),
            Stream.runCollect,
          ),
        );
        const started = startedEvents.find(
          (event) =>
            event.type === "provider_turn.updated" && event.providerTurn.status === "running",
        );
        expect(started?.type).toBe("provider_turn.updated");
        if (started?.type !== "provider_turn.updated") throw new Error("Turn did not start");
        yield* Effect.promise(() => requestStarted).pipe(Effect.timeout("5 seconds"));
        yield* session
          .interruptTurn({
            providerThread,
            providerTurnId: started.providerTurn.id,
          })
          .pipe(Effect.timeout("5 seconds"));
        const terminalEvents = Array.from(
          yield* session.events.pipe(
            Stream.takeUntil((event) => event.type === "turn.terminal"),
            Stream.runCollect,
            Effect.timeout("5 seconds"),
          ),
        );
        expect(terminalEvents).toContainEqual(
          expect.objectContaining({ type: "turn.terminal", status: "interrupted" }),
        );
      } finally {
        vi.stubGlobal("fetch", originalFetch);
      }
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );
});
