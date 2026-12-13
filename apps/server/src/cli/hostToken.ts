import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import { reportThreadErrors, ThreadUsageError } from "./thread.ts";

const Broker = Schema.Struct({
  endpoint: Schema.String.check(
    Schema.makeFilter((value) => {
      try {
        const url = new URL(value);
        return (
          url.protocol === "http:" &&
          ["127.0.0.1", "[::1]"].includes(url.hostname) &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash
        );
      } catch {
        return false;
      }
    }),
  ),
  token: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
});
const Credential = Schema.Struct({
  token: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
});
const decodeCredential = Schema.decodeSync(Schema.fromJsonString(Credential));

export async function fetchHostedCredential(broker: typeof Broker.Type, fetchImpl = fetch) {
  const response = await fetchImpl(broker.endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${broker.token}` },
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok || !response.body) throw new Error("Host credential unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > 4096) throw new Error("Host credential response exceeds limit");
      chunks.push(next.value);
    }
  } finally {
    await reader.cancel();
  }
  return decodeCredential(new TextDecoder().decode(Buffer.concat(chunks))).token;
}

export const hostTokenCommand = Command.make("host-token", {
  credentialFile: Flag.String("credential-file"),
}).pipe(
  Command.unlisted,
  Command.withHandler(({ credentialFile }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const broker = yield* fs
        .readFileString(credentialFile)
        .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Broker))));
      const token = yield* Effect.tryPromise({
        try: () => fetchHostedCredential(broker),
        catch: (cause) => new ThreadUsageError({ detail: "Host credential unavailable.", cause }),
      });
      yield* Console.log(token);
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ThreadUsageError({
            detail: "Host credential unavailable. Sign in to the host application.",
            cause,
          }),
      ),
      reportThreadErrors,
    ),
  ),
);
