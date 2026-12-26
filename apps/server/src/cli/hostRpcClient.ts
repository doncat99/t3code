import { WsRpcGroup } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

/** Scoped native RPC transport shared by trusted local host commands. */
export const makeHostRpcClient = Effect.fn("cli.hostRpc.client")(function* (socketUrl: string) {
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
  return client;
});
