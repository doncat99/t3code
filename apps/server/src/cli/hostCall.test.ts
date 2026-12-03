import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { readHostCall } from "./hostCall.ts";

const read = (chunks: Uint8Array[]) =>
  readHostCall.pipe(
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

it.effect("reads UTF-8 requests split across chunks", () =>
  Effect.gen(function* () {
    const request = { tool: "t3_thread_send", arguments: { message: "继续执行" } };
    const bytes = new TextEncoder().encode(JSON.stringify(request));
    expect(yield* read([bytes.slice(0, 59), bytes.slice(59, 60), bytes.slice(60)])).toEqual(
      request,
    );
  }),
);

it.effect("rejects oversized input before reading the remainder", () =>
  Effect.gen(function* () {
    let consumed = false;
    const stdio = Stdio.make({
      args: Effect.succeed([]),
      stdout: () => Sink.drain,
      stderr: () => Sink.drain,
      stdin: Stream.make(new Uint8Array(1024 * 1024 + 1)).pipe(
        Stream.concat(
          Stream.suspend(() => {
            consumed = true;
            return Stream.empty;
          }),
        ),
      ),
    });
    const result = yield* readHostCall.pipe(
      Effect.provideService(Stdio.Stdio, stdio),
      Effect.result,
    );
    expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "ThreadUsageError" } });
    expect(consumed).toBe(false);
  }),
);

it.effect.each([
  "{}",
  '{"tool":"shell","arguments":{}}',
  '{"tool":"t3_thread_send","arguments":[]}',
])("rejects malformed requests %s", (value) =>
  Effect.gen(function* () {
    const result = yield* read([new TextEncoder().encode(value)]).pipe(Effect.result);
    expect(result._tag).toBe("Failure");
  }),
);
