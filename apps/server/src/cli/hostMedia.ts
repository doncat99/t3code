import { AuthOrchestrationReadScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as Command from "effect/cli/Command";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { serverClient } from "./runningServer.ts";
import { printJson, reportThreadErrors, ThreadServerNotRunningError } from "./thread.ts";

/** Trusted host transport. Closing stdin revokes this stream's native session. */
export const hostMediaCommand = Command.make("host-media", projectLocationFlags).pipe(
  Command.unlisted,
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const logLevel = yield* GlobalFlag.LogLevel;
      const config = yield* resolveCliAuthConfig(flags, logLevel, { quietLogs: true });
      yield* Effect.gen(function* () {
        const running = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
        if (Option.isNone(running))
          return yield* new ThreadServerNotRunningError({ baseDir: config.baseDir });
        const http = yield* serverClient(running.value.origin, [
          AuthOrchestrationReadScope,
          AuthOrchestrationOperateScope,
        ]);
        const ticket = yield* http.auth.webSocketTicketFor({
          params: { use: "media" },
          headers: {},
        });
        yield* printJson({ origin: running.value.origin, ticket: Redacted.value(ticket.ticket) });
        const stdio = yield* Stdio.Stdio;
        yield* stdio.stdin.pipe(Stream.runDrain);
      }).pipe(
        // The native short-lived session also expires independently of the host.
        Effect.timeout(Duration.minutes(2)),
        Effect.scoped,
        Effect.provide(
          EnvironmentAuth.layerRuntime.pipe(
            Layer.provide(ServerConfig.layer(config)),
            Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
          ),
        ),
        Effect.provideService(References.MinimumLogLevel, "Error"),
      );
    }).pipe(reportThreadErrors),
  ),
);
