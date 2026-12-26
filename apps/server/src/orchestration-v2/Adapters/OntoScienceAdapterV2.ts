import {
  OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, type ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as McpClient from "effect/ai/McpClient";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as McpSchema from "effect/ai/McpSchema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Deferred from "effect/Deferred";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as DateTime from "effect/DateTime";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as JsonSchema from "effect/JsonSchema";
import * as SchemaRepresentation from "effect/SchemaRepresentation";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { turnScopedSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import { ServerConfig } from "../../config.ts";
import { resolveAttachmentPath } from "../../attachmentStore.ts";

import {
  callHostBusinessTool,
  streamHostProviderChat,
  type HostProviderChatMessage,
} from "../HostProviderExecution.ts";

const DRIVER = ProviderDriverKind.make("ontoscience");
const CAPABILITIES = {
  runtimePolicy: { enforcement: "client-boundary" },
  sessions: {
    supportsMultipleProviderThreadsPerSession: false,
    supportsModelSwitchInSession: true,
    supportsProviderSwitchingViaHandoff: true,
    supportsRuntimeModeSwitchInSession: false,
    pendingRequestsSurviveRestart: false,
  },
  threads: {
    canCreateEmptyThread: true,
    canReadThreadSnapshot: false,
    canRollbackThread: false,
    canForkThread: false,
    canForkFromTurn: false,
    canForkFromSubagentThread: false,
    exposesNativeThreadId: true,
  },
  turns: {
    exposesNativeTurnId: true,
    emitsTurnStarted: true,
    emitsTurnCompleted: true,
    supportsInterrupt: true,
    supportsNativeResume: false,
    supportsActiveSteering: false,
    supportsSteeringByInterruptRestart: false,
    supportsQueuedMessages: false,
    terminalStatusQuality: "strong",
  },
  streaming: {
    streamsAssistantText: true,
    streamsReasoning: true,
    streamsToolOutput: false,
    streamsPlanText: false,
    emitsMessageCompleted: true,
  },
  tools: {
    exposesToolItemIds: true,
    emitsToolStarted: true,
    emitsToolCompleted: true,
    emitsToolOutput: true,
    supportsMcpTools: true,
    supportsDynamicToolCallbacks: true,
  },
  approvals: {
    supportsCommandApproval: false,
    supportsFileReadApproval: false,
    supportsFileChangeApproval: false,
    supportsApplyPatchApproval: false,
    approvalsHaveNativeRequestIds: true,
    approvalCallbacksAreLiveOnly: true,
    approvalsCanOriginateFromSubagents: false,
  },
  planning: {
    emitsPlanUpdated: false,
    emitsTodoList: false,
    emitsProposedPlan: false,
    supportsStructuredQuestions: true,
    planDeltasHaveItemIds: false,
  },
  subagents: {
    supportsSubagents: false,
    exposesSubagentThreadIds: false,
    emitsSubagentLifecycle: false,
    canWaitForSubagents: false,
    canCloseSubagents: false,
    canForkSubagentThread: false,
  },
  context: {
    acceptsSystemContext: true,
    acceptsDeveloperContext: true,
    acceptsSyntheticUserContext: true,
    canGenerateSummaries: false,
    canConsumeHandoffSummaries: true,
    supportsDeltaHandoff: true,
    supportsFullThreadHandoff: true,
    maxRecommendedHandoffChars: 64_000,
  },
  checkpointing: {
    appCanCheckpointFilesystem: true,
    supportsNestedCheckpointScopes: false,
    providerCanRollbackConversation: false,
    providerRollbackReturnsSnapshot: false,
    providerCanReadConversationSnapshot: false,
  },
  identity: {
    nativeThreadIds: "strong",
    nativeTurnIds: "strong",
    nativeItemIds: "strong",
    nativeRequestIds: "strong",
  },
} satisfies OrchestrationV2ProviderCapabilities;

const nativeRef = (nativeId: string) => ({ driver: DRIVER, nativeId, strength: "strong" as const });
const JsonString = Schema.fromJsonString(Schema.Unknown);
const decodeJson = Schema.decodeEffect(JsonString);
const decodeElicitRequest = Schema.decodeUnknownEffect(McpSchema.ElicitRequestFormParams);
const encodeJson = Schema.encodeSync(JsonString);
const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export function ontoScienceMcpFormQuestions(
  params: McpSchema.ElicitRequestFormParams,
): ReadonlyArray<OrchestrationV2UserInputQuestion> {
  return Object.entries(params.requestedSchema.properties).map(([id, field]) => {
    const choices = field.type === "array" ? field.items : field;
    const options =
      "oneOf" in choices
        ? choices.oneOf.map((option) => ({
            value: option.const,
            label: option.title,
            description: option.title,
          }))
        : "anyOf" in choices
          ? choices.anyOf.map((option) => ({
              value: option.const,
              label: option.title,
              description: option.title,
            }))
          : "enum" in choices
            ? choices.enum.map((value) => ({ value, label: value, description: value }))
            : field.type === "boolean"
              ? [
                  { value: "true", label: "Yes", description: "true" },
                  { value: "false", label: "No", description: "false" },
                ]
              : [];
    return {
      id,
      header: field.title?.trim() || id,
      question: [params.message, field.description?.trim() || field.title?.trim() || id].join("\n"),
      options,
      required: params.requestedSchema.required?.includes(id) === true,
      allowCustomAnswer: options.length === 0,
      ...(field.type === "array" ? { multiSelect: true } : {}),
      ...(field.default !== undefined && !Array.isArray(field.default)
        ? { initialAnswer: String(field.default) }
        : {}),
    };
  });
}

export function ontoScienceMcpFormResponse(
  params: McpSchema.ElicitRequestFormParams,
  response: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput,
): McpSchema.McpInputResponse {
  if (response.decision === "cancel" || response.decision === "decline")
    return { action: response.decision };
  if (Object.keys(params.requestedSchema.properties).length === 0) {
    if (response.decision === undefined) throw new Error("An approval decision is required");
    return {
      action: "accept",
      ...(response.decision === "acceptForSession"
        ? { _meta: { persist: "session" } }
        : response.decision === "acceptAlways"
          ? { _meta: { persist: "always" } }
          : {}),
      content: {},
    };
  }
  if (response.answers === undefined) throw new Error("Form answers are required");
  const content: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(params.requestedSchema.properties)) {
    let value = response.answers[key] ?? field.default;
    if (value === undefined || (value === "" && !params.requestedSchema.required?.includes(key)))
      continue;
    if (field.type !== "array" && Array.isArray(value) && value.length === 1) value = value[0];
    if (
      (field.type === "integer" || field.type === "number") &&
      typeof value === "string" &&
      value.trim()
    )
      value = Number(value);
    if (field.type === "boolean" && (value === "true" || value === "false"))
      value = value === "true";
    if (field.type === "array" && typeof value === "string") value = [value];
    content[key] = value;
  }
  // Imported JSON Schema has no runtime services; retain all of the MCP form's constraints.
  const codec = SchemaRepresentation.fromJsonSchemaDocument(
    JsonSchema.fromSchemaDraft2020_12({
      ...params.requestedSchema,
      additionalProperties: false,
    }),
  ) as Schema.Codec<unknown>;
  Schema.decodeSync(codec)(content);
  return { action: "accept", content };
}

export const makeOntoScienceAdapterV2 = Effect.fn("makeOntoScienceAdapterV2")(function* (input: {
  readonly instanceId: ProviderInstanceId;
}) {
  const ids = yield* IdAllocator.IdAllocatorV2;
  const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
  const fileSystem = yield* FileSystem.FileSystem;
  const serverConfig = yield* ServerConfig;
  yield* mcpSessions.showsApprovalRequests(input.instanceId);
  const protocolError = (detail: string, cause?: unknown) =>
    new ProviderAdapter.ProviderAdapterProtocolError({
      driver: DRIVER,
      detail,
      ...(cause === undefined ? {} : { cause }),
    });
  const unsupported = () => protocolError("OntoScience does not support this operation");
  return ProviderAdapter.ProviderAdapter.of({
    instanceId: input.instanceId,
    driver: DRIVER,
    getCapabilities: Effect.fn("OntoScienceAdapterV2.getCapabilities")(() =>
      Effect.succeed(CAPABILITIES),
    ),
    planSelectionTransition: Effect.fn("OntoScienceAdapterV2.planSelectionTransition")(() =>
      Effect.succeed(turnScopedSelectionTransition()),
    ),
    openSession: Effect.fn("OntoScienceAdapterV2.openSession")(function* (open) {
      const scope = yield* Effect.scope;
      const queue = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent, never>();
      const now = yield* DateTime.now;
      let session: OrchestrationV2ProviderSession = {
        id: open.providerSessionId,
        driver: DRIVER,
        providerInstanceId: input.instanceId,
        status: "ready",
        cwd: open.runtimePolicy.cwd ?? "",
        model: open.modelSelection.model,
        capabilities: CAPABILITIES,
        createdAt: now,
        updatedAt: now,
        lastError: null,
      };
      const pendingApprovals = new Map<
        string,
        {
          readonly answer: Deferred.Deferred<McpSchema.McpInputResponse>;
          readonly respond: (
            response: ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput,
          ) => Effect.Effect<
            McpSchema.McpInputResponse,
            ProviderAdapter.ProviderAdapterProtocolError
          >;
        }
      >();
      let active:
        | {
            readonly id: string;
            readonly providerTurnId: OrchestrationV2ProviderTurn["id"];
            readonly threadId: string;
            readonly runOrdinal: number;
            fiber: Fiber.Fiber<void, never> | undefined;
          }
        | undefined;
      const emit = (event: ProviderAdapter.ProviderAdapterEvent) =>
        Queue.offer(queue, event).pipe(Effect.asVoid);
      const updateSession = Effect.fn("OntoScienceAdapterV2.updateSession")(function* (
        status: OrchestrationV2ProviderSession["status"],
        lastError: string | null,
      ) {
        const updatedAt = yield* DateTime.now;
        session = { ...session, status, updatedAt, lastError };
        yield* emit({
          type: "provider_session.updated",
          driver: DRIVER,
          providerSession: session,
        });
      });
      const ensureThread = Effect.fn("OntoScienceAdapterV2.ensureThread")(function* (
        args: ProviderAdapter.ProviderAdapterEnsureThreadInput,
      ) {
        if (args.existingProviderThread) {
          if (
            args.existingProviderThread.driver !== DRIVER ||
            args.existingProviderThread.providerInstanceId !== input.instanceId
          )
            return yield* protocolError("Provider thread belongs to another instance");
          return args.existingProviderThread;
        }
        const nativeThreadId = args.threadId;
        const createdAt = yield* DateTime.now;
        const thread: OrchestrationV2ProviderThread = {
          id: ids.derive.providerThread({
            driver: DRIVER,
            providerInstanceId: input.instanceId,
            nativeThreadId,
          }),
          driver: DRIVER,
          providerInstanceId: input.instanceId,
          providerSessionId: open.providerSessionId,
          appThreadId: args.threadId,
          ownerNodeId: null,
          nativeThreadRef: nativeRef(nativeThreadId),
          nativeConversationHeadRef: null,
          status: "idle",
          firstRunOrdinal: null,
          lastRunOrdinal: null,
          handoffIds: [],
          forkedFrom: null,
          createdAt,
          updatedAt: createdAt,
        };
        yield* emit({ type: "provider_thread.updated", driver: DRIVER, providerThread: thread });
        return thread;
      });
      yield* Scope.addFinalizer(
        scope,
        Effect.gen(function* () {
          if (active?.fiber) yield* Fiber.interrupt(active.fiber);
          yield* Queue.shutdown(queue);
        }),
      );
      return {
        instanceId: input.instanceId,
        driver: DRIVER,
        providerSessionId: open.providerSessionId,
        providerSession: session,
        canResumeAfterRestart: false,
        events: Stream.fromQueue(queue),
        ensureThread,
        resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
        startTurn: Effect.fn("OntoScienceAdapterV2.startTurn")(function* (turn) {
          const execution = turn.hostProviderExecution;
          if (
            execution === undefined ||
            execution.provider !== "ontoscience" ||
            execution.attemptId !== turn.attemptId ||
            execution.model !== turn.modelSelection.model
          )
            return yield* protocolError(
              "OntoScience attempt authorization is missing or mismatched",
            );
          if (active) return yield* protocolError("An OntoScience turn is already running");
          const nativeTurnId = turn.attemptId;
          const providerTurnId = ids.derive.providerTurn({ driver: DRIVER, nativeTurnId });
          const startedAt = yield* DateTime.now;
          const providerTurn: OrchestrationV2ProviderTurn = {
            id: providerTurnId,
            providerThreadId: turn.providerThread.id,
            nodeId: turn.rootNodeId,
            runAttemptId: turn.attemptId,
            nativeTurnRef: nativeRef(nativeTurnId),
            nativeThreadRef:
              turn.providerThread.nativeThreadRef ?? nativeRef(turn.providerThread.id),
            ordinal: turn.providerTurnOrdinal,
            status: "running",
            startedAt,
            completedAt: null,
            model: execution.model,
          };
          const turnState = {
            id: nativeTurnId,
            providerTurnId,
            threadId: turn.threadId,
            runOrdinal: turn.runOrdinal,
            fiber: undefined as Fiber.Fiber<void, never> | undefined,
          };
          let imageBytes = 0;
          const toContent = Effect.fn("OntoScienceAdapterV2.toContent")(function* (message: {
            readonly text: string;
            readonly attachments: OrchestrationV2ConversationMessage["attachments"];
          }) {
            if (message.attachments.length === 0) return message.text;
            const content: Exclude<HostProviderChatMessage["content"], string | null>[number][] = [
              { type: "text", text: message.text },
            ];
            for (const attachment of message.attachments) {
              if (attachment.type !== "image") {
                return yield* protocolError("Attach document text through the host context.");
              }
              const attachmentPath = resolveAttachmentPath({
                attachmentsDir: serverConfig.attachmentsDir,
                attachment,
              });
              if (!attachmentPath) return yield* protocolError("Invalid image attachment.");
              const bytes = yield* Effect.gen(function* () {
                const file = yield* fileSystem.open(attachmentPath);
                const remaining = 4 * 1024 * 1024 - imageBytes;
                const size = Number((yield* file.stat).size);
                if (size > remaining)
                  return yield* protocolError("Images exceed the request size limit.");
                const buffer = new Uint8Array(size + 1);
                let length = 0;
                while (length < buffer.length) {
                  const read = yield* file.read(buffer.subarray(length));
                  if (read === 0) break;
                  length += read;
                }
                if (length > size) return yield* protocolError("Image changed while reading.");
                imageBytes += length;
                return buffer.subarray(0, length);
              }).pipe(
                Effect.scoped,
                Effect.mapError((cause) => protocolError("Image attachment is unreadable.", cause)),
              );
              const mimeType = imageMimeTypeFromBytes(bytes);
              if (!mimeType) return yield* protocolError("Unsupported image attachment.");
              content.push({
                type: "image_url",
                image_url: {
                  url: `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`,
                },
              });
            }
            return content;
          });
          const requestMessages: Array<HostProviderChatMessage> = [
            ...(turn.appContext ?? []).map((context) => ({
              role: "system" as const,
              content: context.text,
            })),
            ...(yield* Effect.forEach(turn.conversationHistory ?? [], (message) =>
              Effect.gen(function* () {
                return {
                  role: message.role === "assistant" ? ("assistant" as const) : ("user" as const),
                  content: yield* toContent(message),
                };
              }),
            )),
            { role: "user", content: yield* toContent(turn.message) },
          ];
          active = turnState;
          yield* emit({
            type: "provider_turn.updated",
            driver: DRIVER,
            threadId: turn.threadId,
            providerTurn,
          });
          yield* updateSession("running", null);
          const itemId = `assistant:${nativeTurnId}`;
          const messageId = ids.derive.messageFromProviderItem({
            driver: DRIVER,
            nativeItemId: itemId,
          });
          const rowId = ids.derive.turnItemFromProviderItem({
            driver: DRIVER,
            nativeItemId: itemId,
          });
          const nodeId = ids.derive.nodeFromProviderItem({ driver: DRIVER, nativeItemId: itemId });
          let itemOrdinal = turn.providerTurnOrdinal * 10_000;
          const itemBase = (nativeId: string, itemNodeId = turn.rootNodeId) => ({
            id: ids.derive.turnItemFromProviderItem({ driver: DRIVER, nativeItemId: nativeId }),
            threadId: turn.threadId,
            runId: turn.runId,
            nodeId: itemNodeId,
            providerThreadId: turn.providerThread.id,
            providerTurnId,
            nativeItemRef: nativeRef(nativeId),
            parentItemId: null,
            ordinal: ++itemOrdinal,
            title: null,
            startedAt: DateTime.nowUnsafe(),
            completedAt: null,
            updatedAt: DateTime.nowUnsafe(),
          });
          const askInput = Effect.fn("OntoScienceAdapterV2.askInput")(function* (
            params: McpSchema.ElicitRequestFormParams,
          ) {
            const nativeId = nativeTurnId + ":input:" + itemOrdinal;
            const requestId = yield* ids.allocate.runtimeRequest({
              driver: DRIVER,
              providerTurnId,
              nativeRequestId: nativeId,
            });
            const answer = yield* Deferred.make<McpSchema.McpInputResponse>();
            const questions = ontoScienceMcpFormQuestions(params);
            const isForm = questions.length > 0;
            const createdAt = yield* DateTime.now;
            const base = itemBase(
              nativeId,
              ids.derive.nodeFromProviderItem({ driver: DRIVER, nativeItemId: nativeId }),
            );
            const request = {
              id: requestId,
              nodeId: base.nodeId,
              providerTurnId,
              nativeRequestRef: nativeRef(nativeId),
              kind: isForm ? ("user_input" as const) : ("mcp-elicitation" as const),
              status: "pending" as const,
              responseCapability: {
                type: "live" as const,
                providerSessionId: open.providerSessionId,
              },
              createdAt,
              resolvedAt: null,
            };
            const requestNode: OrchestrationV2ExecutionNode = {
              id: base.nodeId,
              threadId: turn.threadId,
              runId: turn.runId,
              parentNodeId: turn.rootNodeId,
              rootNodeId: turn.rootNodeId,
              kind: isForm ? "user_input_request" : "approval_request",
              status: "waiting",
              countsForRun: false,
              providerThreadId: turn.providerThread.id,
              providerTurnId,
              nativeItemRef: nativeRef(nativeId),
              runtimeRequestId: requestId,
              checkpointScopeId: null,
              startedAt: createdAt,
              completedAt: null,
            };
            const requestItem: OrchestrationV2TurnItem = isForm
              ? { ...base, type: "user_input_request", status: "waiting", requestId, questions }
              : {
                  ...base,
                  type: "approval_request",
                  status: "waiting",
                  requestId,
                  requestKind: "mcp-elicitation",
                  prompt: params.message,
                };
            pendingApprovals.set(requestId, {
              answer,
              respond: (response) =>
                Effect.try({
                  try: () => ontoScienceMcpFormResponse(params, response),
                  catch: (cause) =>
                    protocolError("The answer does not match the requested form", cause),
                }),
            });
            yield* emit({ type: "node.updated", driver: DRIVER, node: requestNode });
            yield* emit({
              type: "runtime_request.updated",
              driver: DRIVER,
              threadId: turn.threadId,
              runtimeRequest: request,
            });
            yield* emit({ type: "turn_item.updated", driver: DRIVER, turnItem: requestItem });
            yield* updateSession("waiting", null);
            return yield* Deferred.await(answer).pipe(
              Effect.tap((response) =>
                mcpSessions.answerApprovalRequests(
                  turn.threadId,
                  params.message,
                  response.action === "accept",
                ),
              ),
              Effect.onExit((exit) =>
                Effect.gen(function* () {
                  pendingApprovals.delete(requestId);
                  const resolvedAt = yield* DateTime.now;
                  const response = exit._tag === "Success" ? exit.value : undefined;
                  yield* emit({
                    type: "runtime_request.updated",
                    driver: DRIVER,
                    threadId: turn.threadId,
                    runtimeRequest: {
                      ...request,
                      status: response ? "resolved" : "cancelled",
                      resolvedAt,
                      ...(response?.action === "accept" ||
                      response?.action === "decline" ||
                      response?.action === "cancel"
                        ? { decision: response.action }
                        : {}),
                    },
                  });
                  yield* emit({
                    type: "turn_item.updated",
                    driver: DRIVER,
                    turnItem: {
                      ...requestItem,
                      status: response ? "completed" : "cancelled",
                      completedAt: resolvedAt,
                      updatedAt: resolvedAt,
                    },
                  });
                  yield* emit({
                    type: "node.updated",
                    driver: DRIVER,
                    node: {
                      ...requestNode,
                      status: response ? "completed" : "cancelled",
                      completedAt: resolvedAt,
                    },
                  });
                  yield* updateSession("running", null);
                }),
              ),
            );
          });
          let partialText = "";
          let partialReasoning = "";
          const reasoningBase = itemBase("reasoning:" + nativeTurnId);
          const effect = Effect.gen(function* () {
            const config = yield* mcpSessions.read(turn.threadId);
            const client =
              config && execution.businessTools === undefined
                ? yield* McpClient.make({
                    name: "ontoscience-chat",
                    version: "1",
                    capabilities: { elicitation: { form: {} } },
                    discoveryLimits: { maxItems: 256, maxPages: 16 },
                  }).pipe(
                    Effect.provideServiceEffect(
                      McpClient.Transport,
                      McpClient.http({
                        url: config.endpoint,
                        protocol: McpProtocol.v2026_07_28,
                        headers: { Authorization: config.authorizationHeader },
                        maxMessageBytes: 4 * 1024 * 1024,
                      }),
                    ),
                    Effect.catch(() =>
                      Effect.logWarning("OntoScience MCP connection is unavailable", {
                        attemptId: turn.attemptId,
                      }).pipe(Effect.as(undefined)),
                    ),
                  )
                : undefined;
            const tools = client
              ? yield* client.listTools().pipe(
                  Effect.catch(() =>
                    Effect.logWarning("OntoScience MCP tools are unavailable", {
                      attemptId: turn.attemptId,
                    }).pipe(Effect.as([])),
                  ),
                )
              : [];
            const toolMap = new Map(tools.map((tool, index) => ["tool_" + index, tool]));
            const hostToolMap = new Map(
              execution.businessTools?.catalog.map((tool, index) => ["host_" + index, tool]) ?? [],
            );
            let totalInputTokens = 0;
            let totalOutputTokens = 0;
            let priorText = "";
            let priorReasoning = "";
            for (let round = 0; round < 32; round++) {
              const result = yield* Effect.tryPromise({
                try: (signal) =>
                  streamHostProviderChat({
                    execution,
                    messages: requestMessages,
                    tools: [...toolMap, ...hostToolMap].map(([name, tool]) => ({
                      type: "function",
                      function: {
                        name,
                        ...(tool.description ? { description: tool.description } : {}),
                        parameters: tool.inputSchema,
                      },
                    })),
                    signal,
                    onText: async (text, reasoning) => {
                      partialText = priorText + text;
                      partialReasoning = priorReasoning + reasoning;
                      const time = DateTime.nowUnsafe();
                      Queue.offerUnsafe(queue, {
                        type: "message.updated",
                        driver: DRIVER,
                        message: {
                          id: messageId,
                          threadId: turn.threadId,
                          runId: turn.runId,
                          nodeId,
                          role: "assistant",
                          text: partialText,
                          attachments: [],
                          streaming: true,
                          createdBy: "agent",
                          creationSource: "provider",
                          createdAt: startedAt,
                          updatedAt: time,
                        },
                      });
                      if (reasoning)
                        Queue.offerUnsafe(queue, {
                          type: "turn_item.updated",
                          driver: DRIVER,
                          turnItem: {
                            ...reasoningBase,
                            type: "reasoning",
                            status: "running",
                            text: partialReasoning,
                            streaming: true,
                          },
                        });
                    },
                  }),
                catch: (cause) => protocolError("OntoScience HTTP request failed", cause),
              });
              totalInputTokens += result.usage?.inputTokens ?? 0;
              totalOutputTokens += result.usage?.outputTokens ?? 0;
              priorText += result.text;
              priorReasoning += result.reasoning;
              if (result.toolCalls.length === 0)
                return {
                  ...result,
                  text: priorText,
                  reasoning: priorReasoning,
                  usage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
                };
              requestMessages.push({
                role: "assistant",
                content: result.text || null,
                tool_calls: result.toolCalls,
              });
              for (const call of result.toolCalls) {
                const mcpTool = toolMap.get(call.function.name);
                const hostTool = hostToolMap.get(call.function.name);
                const tool = hostTool ?? mcpTool;
                if (!tool || (!hostTool && !client))
                  return yield* protocolError(
                    "Model requested a tool outside this thread's catalog",
                  );
                const args = yield* decodeJson(call.function.arguments).pipe(
                  Effect.mapError((cause) =>
                    protocolError("Model returned invalid tool arguments", cause),
                  ),
                );
                const toolArguments = asRecord(args);
                if (toolArguments === undefined)
                  return yield* protocolError("Tool arguments must be an object");
                const toolNodeId = ids.derive.nodeFromProviderItem({
                  driver: DRIVER,
                  nativeItemId: nativeTurnId + ":tool:" + call.id,
                });
                const toolItemBase = itemBase(nativeTurnId + ":tool:" + call.id, toolNodeId);
                const toolItem = {
                  ...toolItemBase,
                  type: "dynamic_tool" as const,
                  toolName: tool.name,
                  input: toolArguments,
                };
                const toolNodeBase: OrchestrationV2ExecutionNode = {
                  id: toolNodeId,
                  threadId: turn.threadId,
                  runId: turn.runId,
                  parentNodeId: turn.rootNodeId,
                  rootNodeId: turn.rootNodeId,
                  kind: "tool_call",
                  status: "running",
                  countsForRun: false,
                  providerThreadId: turn.providerThread.id,
                  providerTurnId,
                  nativeItemRef: nativeRef(nativeTurnId + ":tool:" + call.id),
                  runtimeRequestId: null,
                  checkpointScopeId: null,
                  startedAt: toolItemBase.startedAt,
                  completedAt: null,
                };
                yield* emit({ type: "node.updated", driver: DRIVER, node: toolNodeBase });
                yield* emit({
                  type: "turn_item.updated",
                  driver: DRIVER,
                  turnItem: { ...toolItem, status: "running" },
                });
                const output = yield* Effect.gen(function* () {
                  if (hostTool)
                    return yield* Effect.tryPromise({
                      try: (signal) =>
                        callHostBusinessTool({
                          execution,
                          toolCallId: call.id,
                          name: hostTool.name,
                          arguments: toolArguments,
                          signal,
                        }),
                      catch: (cause) => protocolError("Host business operation failed", cause),
                    });
                  if (!client || !mcpTool) return yield* protocolError("MCP tool is unavailable");
                  let inputResponses: Record<string, McpSchema.McpInputResponse> | undefined;
                  let requestState: string | undefined;
                  for (let question = 0; question < 8; question++) {
                    const called = yield* client
                      .callTool({
                        tool: mcpTool,
                        arguments: toolArguments,
                        inputResponses,
                        requestState,
                      })
                      .pipe(Effect.result);
                    if (called._tag === "Success") return called.success;
                    const reason = called.failure.reason;
                    if (reason._tag !== "InputRequiredError") return yield* called.failure;
                    inputResponses = {};
                    requestState = reason.result.requestState;
                    for (const [key, request] of Object.entries(
                      reason.result.inputRequests ?? {},
                    )) {
                      if (request.method !== "elicitation/create")
                        return yield* protocolError("Unsupported MCP input method");
                      const params = yield* decodeElicitRequest(request.params).pipe(
                        Effect.mapError((cause) =>
                          protocolError("Unsupported MCP input form", cause),
                        ),
                      );
                      inputResponses[key] = yield* askInput(params);
                    }
                  }
                  return yield* protocolError("Tool exceeded the approval continuation budget");
                }).pipe(
                  Effect.onExit((exit) =>
                    Effect.gen(function* () {
                      const completedAt = yield* DateTime.now;
                      yield* emit({
                        type: "turn_item.updated",
                        driver: DRIVER,
                        turnItem: {
                          ...toolItem,
                          status:
                            exit._tag === "Success"
                              ? "completed"
                              : Cause.hasInterruptsOnly(exit.cause)
                                ? "cancelled"
                                : "failed",
                          ...(exit._tag === "Success" ? { output: exit.value } : {}),
                          completedAt,
                          updatedAt: completedAt,
                        },
                      });
                      yield* emit({
                        type: "node.updated",
                        driver: DRIVER,
                        node: {
                          ...toolNodeBase,
                          status:
                            exit._tag === "Success"
                              ? "completed"
                              : Cause.hasInterruptsOnly(exit.cause)
                                ? "cancelled"
                                : "failed",
                          completedAt,
                        },
                      });
                    }),
                  ),
                );
                const toolOutput = encodeJson(output);
                requestMessages.push({
                  role: "tool",
                  tool_call_id: call.id,
                  content: toolOutput,
                });
              }
            }
            return yield* protocolError("OntoScience exceeded the tool round budget");
          }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer));
          const run = effect.pipe(
            Effect.flatMap((result) =>
              Effect.gen(function* () {
                const completedAt = yield* DateTime.now;
                if (result.reasoning)
                  yield* emit({
                    type: "turn_item.updated",
                    driver: DRIVER,
                    turnItem: {
                      ...reasoningBase,
                      type: "reasoning",
                      status: "completed",
                      text: result.reasoning,
                      streaming: false,
                      completedAt,
                      updatedAt: completedAt,
                    },
                  });
                const message: OrchestrationV2ConversationMessage = {
                  id: messageId,
                  threadId: turn.threadId,
                  runId: turn.runId,
                  nodeId,
                  role: "assistant",
                  text: result.text,
                  attachments: [],
                  streaming: false,
                  createdBy: "agent",
                  creationSource: "provider",
                  createdAt: startedAt,
                  updatedAt: completedAt,
                };
                const base = {
                  id: rowId,
                  threadId: turn.threadId,
                  runId: turn.runId,
                  nodeId,
                  providerThreadId: turn.providerThread.id,
                  providerTurnId,
                  nativeItemRef: nativeRef(itemId),
                  parentItemId: null,
                  ordinal: ++itemOrdinal,
                  status: "completed" as const,
                  title: null,
                  startedAt,
                  completedAt,
                  updatedAt: completedAt,
                };
                const item: OrchestrationV2TurnItem = {
                  ...base,
                  type: "assistant_message",
                  messageId,
                  text: result.text,
                  streaming: false,
                };
                const node: OrchestrationV2ExecutionNode = {
                  id: nodeId,
                  threadId: turn.threadId,
                  runId: turn.runId,
                  parentNodeId: turn.rootNodeId,
                  rootNodeId: turn.rootNodeId,
                  kind: "assistant_message",
                  status: "completed",
                  countsForRun: false,
                  providerThreadId: turn.providerThread.id,
                  providerTurnId,
                  nativeItemRef: nativeRef(itemId),
                  runtimeRequestId: null,
                  checkpointScopeId: null,
                  startedAt,
                  completedAt,
                };
                yield* emit({ type: "message.updated", driver: DRIVER, message });
                yield* emit({ type: "node.updated", driver: DRIVER, node });
                yield* emit({ type: "turn_item.updated", driver: DRIVER, turnItem: item });
                yield* emit({
                  type: "provider_turn.updated",
                  driver: DRIVER,
                  threadId: turn.threadId,
                  providerTurn: {
                    ...providerTurn,
                    status: "completed",
                    completedAt,
                    ...(result.usage
                      ? {
                          tokenUsage: {
                            usedTokens: result.usage.inputTokens + result.usage.outputTokens,
                            inputTokens: result.usage.inputTokens,
                            outputTokens: result.usage.outputTokens,
                            updatedAt: DateTime.formatIso(completedAt),
                          },
                        }
                      : {}),
                  },
                });
                yield* Effect.logInfo("OntoScience turn settled", {
                  attemptId: turn.attemptId,
                  providerInstanceId: input.instanceId,
                  logicalProvider: "ontoscience",
                  model: execution.model,
                  wireProtocol: "chat-completions",
                  credentialSource: "host-broker",
                  result: "completed",
                });
                yield* emit({
                  type: "turn.terminal",
                  driver: DRIVER,
                  providerThreadId: turn.providerThread.id,
                  providerTurnId,
                  runOrdinal: turn.runOrdinal,
                  status: "completed",
                  failure: null,
                  threadDisposition: "reusable",
                });
                yield* updateSession("ready", null);
              }),
            ),
            Effect.catchCause((cause) =>
              Effect.uninterruptible(
                Effect.gen(function* () {
                  const completedAt = yield* DateTime.now;
                  const interrupted = Cause.hasInterruptsOnly(cause);
                  const status = interrupted ? ("cancelled" as const) : ("failed" as const);
                  yield* emit({
                    type: "message.updated",
                    driver: DRIVER,
                    message: {
                      id: messageId,
                      threadId: turn.threadId,
                      runId: turn.runId,
                      nodeId,
                      role: "assistant",
                      text: partialText,
                      attachments: [],
                      streaming: false,
                      createdBy: "agent",
                      creationSource: "provider",
                      createdAt: startedAt,
                      updatedAt: completedAt,
                    },
                  });
                  yield* emit({
                    type: "turn_item.updated",
                    driver: DRIVER,
                    turnItem: {
                      ...itemBase(itemId, nodeId),
                      type: "assistant_message",
                      messageId,
                      status,
                      text: partialText,
                      streaming: false,
                      completedAt,
                      updatedAt: completedAt,
                    },
                  });
                  if (partialReasoning)
                    yield* emit({
                      type: "turn_item.updated",
                      driver: DRIVER,
                      turnItem: {
                        ...reasoningBase,
                        type: "reasoning",
                        status,
                        text: partialReasoning,
                        streaming: false,
                        completedAt,
                        updatedAt: completedAt,
                      },
                    });
                  yield* emit({
                    type: "provider_turn.updated",
                    driver: DRIVER,
                    threadId: turn.threadId,
                    providerTurn: {
                      ...providerTurn,
                      status: interrupted ? "interrupted" : "failed",
                      completedAt,
                    },
                  });
                  yield* Effect.logInfo("OntoScience turn settled", {
                    attemptId: turn.attemptId,
                    providerInstanceId: input.instanceId,
                    logicalProvider: "ontoscience",
                    model: execution.model,
                    wireProtocol: "chat-completions",
                    credentialSource: "host-broker",
                    result: status,
                  });
                  if (interrupted) {
                    yield* emit({
                      type: "turn.terminal",
                      driver: DRIVER,
                      providerThreadId: turn.providerThread.id,
                      providerTurnId,
                      runOrdinal: turn.runOrdinal,
                      status: "interrupted",
                      failure: null,
                      threadDisposition: "reusable",
                    });
                  } else {
                    const failure = makeProviderFailure({
                      message: "OntoScience chat execution failed",
                      class: "provider_error",
                    });
                    const base = {
                      id: ids.derive.turnItemFromProviderItem({
                        driver: DRIVER,
                        nativeItemId: `failure:${nativeTurnId}`,
                      }),
                      threadId: turn.threadId,
                      runId: turn.runId,
                      nodeId: turn.rootNodeId,
                      providerThreadId: turn.providerThread.id,
                      providerTurnId,
                      nativeItemRef: nativeRef(`failure:${nativeTurnId}`),
                      parentItemId: null,
                      ordinal: ++itemOrdinal,
                      status: "failed" as const,
                      title: null,
                      startedAt: completedAt,
                      completedAt,
                      updatedAt: completedAt,
                    };
                    yield* emit({
                      type: "turn_item.updated",
                      driver: DRIVER,
                      turnItem: { ...base, type: "error", failure },
                    });
                    yield* emit({
                      type: "turn.terminal",
                      driver: DRIVER,
                      providerThreadId: turn.providerThread.id,
                      providerTurnId,
                      runOrdinal: turn.runOrdinal,
                      status: "failed",
                      failure,
                      failureItemOrdinal: base.ordinal,
                      failureItemId: base.id,
                      threadDisposition: "reusable",
                    });
                  }
                  yield* updateSession("ready", null);
                }),
              ),
            ),
            Effect.onExit((exit) =>
              Effect.uninterruptible(
                Effect.gen(function* () {
                  if (exit._tag === "Failure" && Cause.hasInterruptsOnly(exit.cause)) {
                    const completedAt = yield* DateTime.now;
                    yield* emit({
                      type: "message.updated",
                      driver: DRIVER,
                      message: {
                        id: messageId,
                        threadId: turn.threadId,
                        runId: turn.runId,
                        nodeId,
                        role: "assistant",
                        text: partialText,
                        attachments: [],
                        streaming: false,
                        createdBy: "agent",
                        creationSource: "provider",
                        createdAt: startedAt,
                        updatedAt: completedAt,
                      },
                    });
                    yield* emit({
                      type: "turn_item.updated",
                      driver: DRIVER,
                      turnItem: {
                        ...itemBase(itemId, nodeId),
                        type: "assistant_message",
                        messageId,
                        status: "cancelled",
                        text: partialText,
                        streaming: false,
                        completedAt,
                        updatedAt: completedAt,
                      },
                    });
                    if (partialReasoning)
                      yield* emit({
                        type: "turn_item.updated",
                        driver: DRIVER,
                        turnItem: {
                          ...reasoningBase,
                          type: "reasoning",
                          status: "cancelled",
                          text: partialReasoning,
                          streaming: false,
                          completedAt,
                          updatedAt: completedAt,
                        },
                      });
                    yield* emit({
                      type: "provider_turn.updated",
                      driver: DRIVER,
                      threadId: turn.threadId,
                      providerTurn: { ...providerTurn, status: "interrupted", completedAt },
                    });
                    yield* Effect.logInfo("OntoScience turn settled", {
                      attemptId: turn.attemptId,
                      providerInstanceId: input.instanceId,
                      logicalProvider: "ontoscience",
                      model: execution.model,
                      wireProtocol: "chat-completions",
                      credentialSource: "host-broker",
                      result: "interrupted",
                    });
                    yield* emit({
                      type: "turn.terminal",
                      driver: DRIVER,
                      providerThreadId: turn.providerThread.id,
                      providerTurnId,
                      runOrdinal: turn.runOrdinal,
                      status: "interrupted",
                      failure: null,
                      threadDisposition: "reusable",
                    });
                    yield* updateSession("ready", null);
                  }
                  if (active === turnState) active = undefined;
                }),
              ),
            ),
          );
          yield* Effect.logInfo("OntoScience turn started", {
            attemptId: turn.attemptId,
            providerInstanceId: input.instanceId,
            logicalProvider: "ontoscience",
            model: execution.model,
            wireProtocol: "chat-completions",
            credentialSource: "host-broker",
          });
          turnState.fiber = yield* Effect.forkIn(run, scope);
        }),
        steerTurn: () => Effect.fail(unsupported()),
        interruptTurn: Effect.fn("OntoScienceAdapterV2.interruptTurn")(function* ({
          providerTurnId,
        }) {
          if (active?.providerTurnId !== providerTurnId || !active.fiber) return;
          yield* Fiber.interrupt(active.fiber);
        }),
        respondToRuntimeRequest: Effect.fn("OntoScienceAdapterV2.respondToRuntimeRequest")(
          function* (response) {
            const pending = pendingApprovals.get(response.requestId);
            if (!pending) return yield* protocolError("Input request is no longer pending");
            const answer = yield* pending.respond(response);
            yield* Deferred.succeed(pending.answer, answer);
          },
        ),
        readThreadSnapshot: () => Effect.fail(unsupported()),
        rollbackThread: () => Effect.fail(unsupported()),
        forkThread: () => Effect.fail(unsupported()),
      };
    }),
  });
});
