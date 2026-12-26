import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts/environment";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Command from "effect/cli/Command";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { serverClient } from "./runningServer.ts";
import { makeHostRpcClient } from "./hostRpcClient.ts";
import { printJson, reportThreadErrors, ThreadServerNotRunningError } from "./thread.ts";

export const projectHostProviders = (providers: ReadonlyArray<ServerProvider>) =>
  providers.map((provider) => ({
    instanceId: provider.instanceId,
    driver: provider.driver,
    displayName: provider.displayName,
    enabled: provider.enabled,
    installed: provider.installed,
    version: provider.version,
    status: provider.status,
    auth: { status: provider.auth.status },
    availability: provider.availability,
    unavailableReason: provider.unavailableReason,
    message: provider.message,
    setup: provider.setup,
    models: provider.models,
  }));

export const readHostProviderSnapshot = Effect.fn("cli.hostProviders.read")(function* (
  socketUrl: string,
) {
  const client = yield* makeHostRpcClient(socketUrl);
  yield* client[WS_METHODS.serverRefreshProviders]({ hostedProvidersOnly: true });
  const snapshot = yield* client[WS_METHODS.serverGetConfig]({});
  return snapshot;
});

export const hostProvidersCommand = Command.make("host-providers", projectLocationFlags).pipe(
  Command.unlisted,
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const logLevel = yield* GlobalFlag.LogLevel;
      const config = yield* resolveCliAuthConfig(flags, logLevel, { quietLogs: true });
      yield* Effect.gen(function* () {
        const running = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
        if (Option.isNone(running)) {
          return yield* new ThreadServerNotRunningError({ baseDir: config.baseDir });
        }
        const http = yield* serverClient(running.value.origin, [AuthOrchestrationReadScope]);
        const ticket = yield* http.auth.webSocketTicketFor({ params: { use: "rpc" }, headers: {} });
        const url = new URL("/ws", running.value.origin);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        url.searchParams.set("wsTicket", Redacted.value(ticket.ticket));
        url.searchParams.set(
          ORCHESTRATION_PROTOCOL_QUERY_PARAM,
          String(ORCHESTRATION_PROTOCOL_VERSION),
        );
        const snapshot = yield* readHostProviderSnapshot(url.href);
        yield* printJson({ providers: projectHostProviders(snapshot.providers) });
      }).pipe(
        Effect.timeout(Duration.seconds(25)),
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
