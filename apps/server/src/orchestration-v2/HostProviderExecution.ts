import type { ProviderInstanceId, RunAttemptId, RunId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";

export interface HostProviderExecution {
  readonly attemptId: RunAttemptId;
  readonly provider: "claude" | "codex";
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
}

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const Broker = Schema.Struct({
  endpoint: NonEmpty,
  token: Schema.optional(NonEmpty),
  instances: Schema.Array(
    Schema.Struct({
      instanceId: NonEmpty,
      provider: Schema.Literals(["claude", "codex"]),
    }),
  ),
});
const Material = Schema.Struct({
  attemptId: NonEmpty,
  provider: Schema.Literals(["claude", "codex"]),
  endpoint: NonEmpty,
  apiKey: NonEmpty,
  model: NonEmpty,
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
    if (attempt.instanceId === "hostDefault" || attempt.instanceId === "hostClaude") {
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
      localEndpoint(material.endpoint).origin !== endpoint.origin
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
