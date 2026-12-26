import type { RunAttemptId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";

export interface HostProviderExecution {
  readonly attemptId: RunAttemptId;
  readonly provider: "claude" | "codex" | "ontoscience";
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
  readonly businessTools?:
    | {
        readonly endpoint: string;
        readonly catalog: ReadonlyArray<{
          readonly name: string;
          readonly description: string;
          readonly inputSchema: Readonly<Record<string, unknown>>;
        }>;
      }
    | undefined;
}

export function capturedHostContext(text: string): string | undefined {
  const opening = "\n\n<ontoscience-context>\n";
  const closing = "\n</ontoscience-context>";
  const start = text.lastIndexOf(opening);
  if (start < 0 || !text.endsWith(closing)) return undefined;
  const context = text.slice(start + opening.length, -closing.length);
  if (Buffer.byteLength(context) > 128 * 1024) throw new Error("Host context exceeds its limit.");
  return context;
}

export async function callHostBusinessTool(
  input: {
    execution: HostProviderExecution;
    toolCallId: string;
    name: string;
    arguments: Record<string, unknown>;
    signal: AbortSignal;
  },
  request: typeof fetch = fetch,
): Promise<unknown> {
  const tools = input.execution.businessTools;
  if (!tools || !tools.catalog.some((tool) => tool.name === input.name))
    throw new Error("Host tool is outside this attempt's catalog.");
  const endpoint = localEndpoint(tools.endpoint);
  if (endpoint.origin !== localEndpoint(input.execution.endpoint).origin)
    throw new Error("Host tool endpoint belongs to another host.");
  const response = await request(endpoint, {
    method: "POST",
    redirect: "error",
    signal: input.signal,
    headers: {
      authorization: `Bearer ${input.execution.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      toolCallId: input.toolCallId,
      name: input.name,
      arguments: input.arguments,
    }),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("Host business tool failed.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 1024 * 1024) throw new Error("Host business result exceeds its limit.");
      text += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export interface HostProviderChatMessage {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly content:
    | string
    | null
    | ReadonlyArray<
        | { readonly type: "text"; readonly text: string }
        | { readonly type: "image_url"; readonly image_url: { readonly url: string } }
      >;
  readonly tool_call_id?: string;
  readonly tool_calls?: ReadonlyArray<{
    readonly id: string;
    readonly type: "function";
    readonly function: { readonly name: string; readonly arguments: string };
  }>;
}

export interface HostProviderChatTool {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description?: string;
    readonly parameters: unknown;
  };
}

export interface HostProviderChatResult {
  readonly text: string;
  readonly reasoning: string;
  readonly toolCalls: ReadonlyArray<{
    readonly id: string;
    readonly type: "function";
    readonly function: { readonly name: string; readonly arguments: string };
  }>;
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number };
}

const MAX_CHAT_REQUEST_BYTES = 8 * 1024 * 1024;
const MAX_CHAT_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_CHAT_FRAME_BYTES = 1024 * 1024;
const MAX_CHAT_TOOL_CALLS = 64;
const HOST_CHAT_TIMEOUT_MS = 10 * 60_000;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Streams one authenticated OpenAI-compatible turn through the local attempt relay. */
export async function streamHostProviderChat(input: {
  readonly execution: HostProviderExecution;
  readonly messages: ReadonlyArray<HostProviderChatMessage>;
  readonly tools?: ReadonlyArray<HostProviderChatTool>;
  readonly signal: AbortSignal;
  readonly onText: (text: string, reasoning: string) => Promise<void>;
  readonly request?: typeof fetch;
}): Promise<HostProviderChatResult> {
  const endpoint = localEndpoint(input.execution.endpoint);
  const url = new URL(`${endpoint.pathname.replace(/\/$/, "")}/chat/completions`, endpoint.origin);
  const body = JSON.stringify({
    model: input.execution.model,
    messages: input.messages,
    stream: true,
    stream_options: { include_usage: true },
    ...(input.tools?.length ? { tools: input.tools } : {}),
  });
  if (Buffer.byteLength(body) > MAX_CHAT_REQUEST_BYTES) {
    throw new Error("Host chat request exceeds the application limit.");
  }

  const timeoutSignal = AbortSignal.timeout(HOST_CHAT_TIMEOUT_MS);
  const signal = AbortSignal.any([input.signal, timeoutSignal]);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let buffer = "";
  let eventData: Array<string> = [];
  let eventBytes = 0;
  let responseBytes = 0;
  let done = false;
  let finishReason: string | undefined;
  let text = "";
  let reasoning = "";
  let usage: HostProviderChatResult["usage"];
  const toolCalls = new Map<number, { id: string; name: string; arguments: string }>();

  const dispatch = async () => {
    const data = eventData.join("\n");
    eventData = [];
    eventBytes = 0;
    if (!data) return;
    if (data === "[DONE]") {
      done = true;
      return;
    }
    let frame: unknown;
    try {
      frame = JSON.parse(data);
    } catch {
      throw new Error("Host chat stream returned malformed JSON.");
    }
    if (!isRecord(frame) || frame.error) throw new Error("Host chat stream returned an error.");
    if (
      isRecord(frame.usage) &&
      Number.isSafeInteger(frame.usage.prompt_tokens) &&
      Number.isSafeInteger(frame.usage.completion_tokens) &&
      (frame.usage.prompt_tokens as number) >= 0 &&
      (frame.usage.completion_tokens as number) >= 0
    ) {
      usage = {
        inputTokens: frame.usage.prompt_tokens as number,
        outputTokens: frame.usage.completion_tokens as number,
      };
    }
    if (!Array.isArray(frame.choices))
      throw new Error("Host chat stream returned invalid choices.");
    const choice: unknown = frame.choices[0];
    if (choice === undefined) return;
    if (!isRecord(choice) || !isRecord(choice.delta)) {
      throw new Error("Host chat stream returned an invalid delta.");
    }
    if (typeof choice.finish_reason === "string") finishReason = choice.finish_reason;
    if (typeof choice.delta.content === "string") text += choice.delta.content;
    if (typeof choice.delta.reasoning_content === "string")
      reasoning += choice.delta.reasoning_content;
    if (Array.isArray(choice.delta.tool_calls)) {
      for (const part of choice.delta.tool_calls) {
        if (
          !isRecord(part) ||
          !Number.isSafeInteger(part.index) ||
          (part.index as number) < 0 ||
          (part.index as number) >= MAX_CHAT_TOOL_CALLS
        ) {
          throw new Error("Host chat stream returned an invalid tool call.");
        }
        const index = part.index as number;
        const call = toolCalls.get(index) ?? { id: "", name: "", arguments: "" };
        if (typeof part.id === "string") call.id += part.id;
        if (isRecord(part.function)) {
          if (typeof part.function.name === "string") call.name += part.function.name;
          if (typeof part.function.arguments === "string")
            call.arguments += part.function.arguments;
        }
        toolCalls.set(index, call);
      }
    }
    if (
      typeof choice.delta.content === "string" ||
      typeof choice.delta.reasoning_content === "string"
    ) {
      await input.onText(text, reasoning);
    }
  };

  try {
    const response = await (input.request ?? fetch)(url, {
      method: "POST",
      redirect: "error",
      headers: {
        authorization: `Bearer ${input.execution.apiKey}`,
        accept: "text/event-stream",
        "content-type": "application/json",
      },
      body,
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Host chat failed with HTTP ${response.status}.`);
    }
    if (
      !response.body ||
      !response.headers.get("content-type")?.toLowerCase().includes("text/event-stream")
    ) {
      await response.body?.cancel();
      throw new Error("Host chat did not return an event stream.");
    }
    reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    while (!done) {
      const next = await reader.read();
      if (next.done) break;
      responseBytes += next.value.byteLength;
      if (responseBytes > MAX_CHAT_RESPONSE_BYTES)
        throw new Error("Host chat response exceeds the application limit.");
      buffer += decoder.decode(next.value, { stream: true });
      let newline: number;
      while (!done && (newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line === "") {
          await dispatch();
        } else if (line.startsWith("data:")) {
          const data = line.slice(5).replace(/^ /, "");
          eventBytes += Buffer.byteLength(data);
          if (eventBytes > MAX_CHAT_FRAME_BYTES)
            throw new Error("Host chat frame exceeds the application limit.");
          eventData.push(data);
        }
      }
      if (Buffer.byteLength(buffer) > MAX_CHAT_FRAME_BYTES)
        throw new Error("Host chat stream line exceeds the application limit.");
    }
    if (!done) {
      buffer += decoder.decode();
      if (buffer.startsWith("data:")) eventData.push(buffer.slice(5).replace(/^ /, ""));
      await dispatch();
    }
    if (!done || !finishReason || !["stop", "tool_calls"].includes(finishReason)) {
      throw new Error("Host chat stream ended before a complete turn.");
    }
    const completedCalls = [...toolCalls.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, call]) => {
        if (!call.id || !call.name)
          throw new Error("Host chat stream returned an incomplete tool call.");
        return {
          id: call.id,
          type: "function" as const,
          function: { name: call.name, arguments: call.arguments },
        };
      });
    if ((finishReason === "tool_calls") !== completedCalls.length > 0) {
      throw new Error("Host chat stream returned inconsistent tool completion state.");
    }
    return { text, reasoning, toolCalls: completedCalls, ...(usage ? { usage } : {}) };
  } catch {
    if (input.signal.aborted) throw new Error("Host chat request was cancelled.");
    if (timeoutSignal.aborted) throw new Error("Host chat request timed out.");
    throw new Error("Host chat streaming request failed.");
  } finally {
    await reader?.cancel().catch(() => undefined);
    reader?.releaseLock();
  }
}

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const Broker = Schema.Struct({
  endpoint: NonEmpty,
  token: Schema.optional(NonEmpty),
  instances: Schema.Array(
    Schema.Struct({
      instanceId: NonEmpty,
      provider: Schema.Literals(["claude", "codex", "ontoscience"]),
    }),
  ),
});
const Material = Schema.Struct({
  attemptId: NonEmpty,
  provider: Schema.Literals(["claude", "codex", "ontoscience"]),
  endpoint: NonEmpty,
  apiKey: NonEmpty,
  model: NonEmpty,
  businessTools: Schema.optional(
    Schema.Struct({
      endpoint: NonEmpty,
      catalog: Schema.Array(
        Schema.Struct({
          name: NonEmpty,
          description: Schema.String,
          inputSchema: Schema.Record(Schema.String, Schema.Unknown),
        }),
      ),
    }),
  ),
});
const BrokerJson = Schema.fromJsonString(Broker);
const MaterialJson = Schema.fromJsonString(Material);
const UnknownJson = Schema.fromJsonString(Schema.Unknown);
const decodeBroker = Schema.decodeSync(BrokerJson);
const decodeMaterial = Schema.decodeSync(MaterialJson);
const encodeJson = Schema.encodeSync(UnknownJson);
const HOST_EXECUTION_GRANT_TTL_MS = 15 * 60_000;

export interface HostProviderAttempt {
  readonly attemptId: RunAttemptId;
  readonly runId: RunId;
  readonly threadId: ThreadId;
  readonly instanceId: ProviderInstanceId;
  readonly provider: string;
  readonly model: string;
  readonly hostContext?: string | undefined;
}

function localEndpoint(value: string): URL {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("Host execution broker must use the local daemon.");
  }
  return url;
}

async function readMaterial(response: Response): Promise<typeof Material.Type> {
  if (!response.ok || response.body === null) {
    await response.body?.cancel();
    throw new Error("Host execution authorization failed.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > 16_384)
        throw new Error("Host execution authorization response exceeds its limit.");
      text += decoder.decode(next.value, { stream: true });
    }
    text += decoder.decode();
    return decodeMaterial(text);
  } catch {
    throw new Error("Host execution authorization returned invalid material.");
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Acquire immediately before opening an attempt, including retries and restored Runs. */
export async function acquireHostProviderExecution(
  brokerJson: string,
  attempt: HostProviderAttempt,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<
  { readonly execution: HostProviderExecution; readonly release: () => Promise<void> } | undefined
> {
  if (brokerJson.length > 16_384)
    throw new Error("Host execution broker configuration exceeds its limit.");
  let broker: typeof Broker.Type;
  try {
    broker = decodeBroker(brokerJson);
  } catch {
    throw new Error("Host execution broker configuration is invalid.");
  }
  if (broker.instances.length > 0 !== (broker.token !== undefined)) {
    throw new Error("Host execution broker authorization is invalid.");
  }
  const instances = broker.instances.filter(
    (instance) => instance.instanceId === attempt.instanceId,
  );
  if (instances.length === 0) {
    if (
      attempt.instanceId === "hostDefault" ||
      attempt.instanceId === "hostClaude" ||
      attempt.instanceId === "hostOntoScience"
    ) {
      throw new Error("Host execution broker does not authorize the selected instance.");
    }
    return undefined;
  }
  if (instances.length !== 1 || instances[0]!.provider !== attempt.provider) {
    throw new Error("Host execution broker does not match the selected provider.");
  }
  if (broker.token === undefined)
    throw new Error("Host execution broker does not authorize the selected instance.");
  const endpoint = localEndpoint(broker.endpoint);
  const response = await request(endpoint, {
    method: "POST",
    redirect: "error",
    headers: { authorization: `Bearer ${broker.token}`, "content-type": "application/json" },
    body: encodeJson(attempt),
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  });
  const material = await readMaterial(response);
  let released = false;
  let releasing: Promise<void> | undefined;
  const expiry = Effect.runFork(
    Effect.sleep(`${HOST_EXECUTION_GRANT_TTL_MS} millis`).pipe(
      Effect.andThen(Effect.promise(() => release().catch(() => undefined))),
    ),
  );
  const release = async () => {
    if (released) return;
    if (releasing !== undefined) return releasing;
    releasing = (async () => {
      const result = await request(endpoint, {
        method: "DELETE",
        redirect: "error",
        headers: { authorization: `Bearer ${material.apiKey}` },
        signal: AbortSignal.timeout(10_000),
      });
      await result.body?.cancel();
      if (!result.ok) throw new Error("Host execution credential could not be released.");
      released = true;
      Effect.runFork(Fiber.interrupt(expiry));
    })();
    try {
      await releasing;
    } finally {
      releasing = undefined;
    }
  };
  try {
    if (
      material.attemptId !== attempt.attemptId ||
      material.provider !== attempt.provider ||
      material.model !== attempt.model ||
      localEndpoint(material.endpoint).origin !== endpoint.origin ||
      (material.businessTools !== undefined &&
        (material.provider !== "ontoscience" ||
          material.businessTools.catalog.length > 16 ||
          localEndpoint(material.businessTools.endpoint).origin !== endpoint.origin))
    ) {
      throw new Error("Host execution authorization does not belong to this attempt.");
    }
    signal.throwIfAborted();
    return { execution: { ...material, attemptId: attempt.attemptId }, release };
  } catch (cause) {
    await release();
    throw cause;
  }
}
