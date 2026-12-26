import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as Command from "effect/cli/Command";
import { projectLocationFlags } from "./config.ts";
import { printJson, reportThreadErrors, ThreadUsageError, withThreadTools } from "./thread.ts";

export const HostCall = Schema.Struct({
  tool: Schema.String.check(Schema.isPattern(/^(?:create_threads|t3_[a-z][a-z0-9_]*)$/)),
  arguments: Schema.Record(Schema.String, Schema.Unknown),
});

export const readHostCall = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  let bytes = 0;
  return yield* stdio.stdin.pipe(
    Stream.mapEffect((chunk) => {
      bytes += chunk.byteLength;
      return bytes > 1024 * 1024
        ? Effect.fail(new ThreadUsageError({ detail: "Host request exceeds 1 MiB." }))
        : Effect.succeed(chunk);
    }),
    Stream.decodeText(),
    Stream.mkString,
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(HostCall))),
  );
});

export const hostCallCommand = Command.make("host-call", projectLocationFlags).pipe(
  Command.unlisted,
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const request = yield* readHostCall;
      yield* withThreadTools({ ...flags, json: true, clientLabel: "workbench host" }, (tools) =>
        tools.call(request.tool, request.arguments, Schema.Unknown).pipe(Effect.flatMap(printJson)),
      );
    }).pipe(reportThreadErrors),
  ),
);
