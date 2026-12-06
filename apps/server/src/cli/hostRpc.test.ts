import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { readHostRpc } from "./hostRpc.ts";

const read = (chunks: Uint8Array[]) =>
  readHostRpc.pipe(
    Effect.provideService(
      Stdio.Stdio,
      Stdio.make({
        args: Effect.succeed([]),
        stdin: Stream.fromIterable(chunks),
        stdout: () => Sink.drain,
        stderr: () => Sink.drain,
      }),
    ),
  );

it.effect.each(["secrets.answerRequest", "peerLinks.answerRequest", "threadHandoff.cancel"])(
  "admits the native request card owner %s through stdin",
  (method) =>
    Effect.gen(function* () {
      const request = {
        method,
        params: { threadId: "thread", turnItemId: "card", answer: { type: "decline" } },
      };
      expect(yield* read([new TextEncoder().encode(JSON.stringify(request))])).toEqual(request);
    }),
);

it.effect("reads UTF-8 requests split across chunks", () =>
  Effect.gen(function* () {
    const request = { method: "projects.readFile", params: { relativePath: "继续执行" } };
    const bytes = new TextEncoder().encode(JSON.stringify(request));
    expect(yield* read([bytes.slice(0, 59), bytes.slice(59, 60), bytes.slice(60)])).toEqual(
      request,
    );
  }),
);

it.effect("admits scoped native message search", () =>
  Effect.gen(function* () {
    const request = {
      method: "orchestration.searchThreads",
      params: {
        query: "battery",
        projectIds: ["project"],
        excludedThreadIds: ["current"],
        includeItemIds: true,
        limit: 8,
      },
    };
    expect(yield* read([new TextEncoder().encode(JSON.stringify(request))])).toEqual(request);
  }),
);

it.effect("rejects oversized input before reading the remainder", () =>
  Effect.gen(function* () {
    let consumed = false;
    const stdio = Stdio.make({
      args: Effect.succeed([]),
      stdout: () => Sink.drain,
      stderr: () => Sink.drain,
      stdin: Stream.make(new Uint8Array(32 * 1024 * 1024 + 1)).pipe(
        Stream.concat(
          Stream.suspend(() => {
            consumed = true;
            return Stream.empty;
          }),
        ),
      ),
    });
    const result = yield* readHostRpc.pipe(
      Effect.provideService(Stdio.Stdio, stdio),
      Effect.result,
    );
    expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "ThreadUsageError" } });
    expect(consumed).toBe(false);
  }),
);

it.effect.each([
  "{}",
  '{"method":"shell","params":{}}',
  '{"method":"projects.readFile","params":[]}',
])("rejects malformed requests %s", (value) =>
  Effect.gen(function* () {
    const result = yield* read([new TextEncoder().encode(value)]).pipe(Effect.result);
    expect(result._tag).toBe("Failure");
  }),
);

it.effect("rejects prototype names outside the RPC allowlist", () =>
  Effect.gen(function* () {
    const result = yield* read([
      new TextEncoder().encode('{"method":"toString","params":{}}'),
    ]).pipe(Effect.result);
    expect(result._tag).toBe("Failure");
  }),
);

it.effect("admits native checkpoint rollback but rejects arbitrary dispatch", () =>
  Effect.gen(function* () {
    const request = {
      method: "orchestration.dispatchCommand",
      params: {
        type: "checkpoint.rollback",
        threadId: "thread",
        checkpointId: "checkpoint",
        scopeId: "scope",
        commandId: "command",
      },
    };
    expect(yield* read([new TextEncoder().encode(JSON.stringify(request))])).toEqual(request);
    const result = yield* read([
      new TextEncoder().encode(
        JSON.stringify({ ...request, params: { type: "thread.delete", threadId: "thread" } }),
      ),
    ]).pipe(Effect.result);
    expect(result._tag).toBe("Failure");
  }),
);

it.effect.each([
  "thread.runtime-mode.set",
  "thread.interaction-mode.set",
  "thread.tool-overrides.set",
])("admits native thread mode command %s", (type) =>
  Effect.gen(function* () {
    const request = {
      method: "orchestration.dispatchCommand",
      params: { type, threadId: "thread", commandId: "command" },
    };
    expect(yield* read([new TextEncoder().encode(JSON.stringify(request))])).toEqual(request);
  }),
);
