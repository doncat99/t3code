import {
  AuthOrchestrationReadScope,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
  WsRpcGroup,
  WS_METHODS,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schedule from "effect/Schedule";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";
import { Command, GlobalFlag } from "effect/cli";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { serverClient } from "./runningServer.ts";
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
  const protocolContext = yield* Layer.build(
    Layer.effect(
      RpcClient.Protocol,
      RpcClient.makeProtocolSocket({
        retryTransientErrors: false,
        retryPolicy: Schedule.recurs(0),
        pingTimeout: "15 seconds",
      }),
    ).pipe(
      Layer.provide(
        Layer.mergeAll(
          Socket.layerWebSocket(socketUrl, { openTimeout: "10 seconds" }).pipe(
            Layer.provide(
              Layer.succeed(Socket.WebSocketConstructor, (url) => new globalThis.WebSocket(url)),
            ),
          ),
          RpcSerialization.layerJson,
        ),
      ),
    ),
  );
  const client = yield* RpcClient.make(WsRpcGroup).pipe(Effect.provide(protocolContext));
  yield* client[WS_METHODS.serverRefreshProviders]({ hostedDefaultOnly: true });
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
