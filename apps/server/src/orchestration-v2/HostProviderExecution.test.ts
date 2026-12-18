import { describe, expect, it, vi } from "@effect/vitest";
import { ProviderInstanceId, RunAttemptId, RunId, ThreadId } from "@t3tools/contracts";
import { acquireHostProviderExecution, type HostProviderAttempt } from "./HostProviderExecution.ts";

const broker = JSON.stringify({
  endpoint: "http://127.0.0.1:4321/api/t3/provider-execution",
  token: "broker-token",
  instances: [
    { instanceId: "hostDefault", provider: "codex" },
    { instanceId: "hostClaude", provider: "claude" },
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
