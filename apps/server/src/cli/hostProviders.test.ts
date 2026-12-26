import { expect, it } from "@effect/vitest";
import * as NodeWS from "@effect/platform-node/NodeWS";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ServerConfig, type ServerProvider } from "@t3tools/contracts/server";
import { projectHostProviders, readHostProviderSnapshot } from "./hostProviders.ts";

const encodeServerConfig = Schema.encodeEffect(ServerConfig);

const provider = (id: string): ServerProvider => ({
  instanceId: ProviderInstanceId.make(id),
  driver: ProviderDriverKind.make("codex"),
  displayName: id,
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated", email: "private@example.test", workspaceId: "private" },
  checkedAt: "2026-12-02T00:00:00.000Z",
  version: "1.0.0",
  models: [{ slug: "native", name: "Native", isCustom: false, capabilities: null }],
  skills: [],
  slashCommands: [],
});

it("retains native identities, order, models and readiness without exposing account details", () => {
  const providers = [provider("codexWork"), provider("hostDefault"), provider("codexPersonal")];
  const result = projectHostProviders(providers);
  expect(result.map((value) => value.instanceId)).toEqual(
    providers.map((value) => value.instanceId),
  );
  expect(result[0]?.models).toEqual(providers[0]?.models);
  expect(result[0]?.auth).toEqual({ status: "authenticated" });
  expect(JSON.stringify(result)).not.toMatch(
    /private|email|workspaceId|checkedAt|slashCommands|skills/,
  );
  expect(
    projectHostProviders([
      {
        ...provider("disabled"),
        enabled: false,
        status: "disabled",
        auth: { status: "unauthenticated" },
      },
    ])[0],
  ).toMatchObject({
    enabled: false,
    status: "disabled",
    auth: { status: "unauthenticated" },
  });
});

it.live("keeps the RPC socket alive until the native provider snapshot is read", () =>
  Effect.gen(function* () {
    const server = yield* Effect.acquireRelease(
      Effect.sync(() => new NodeWS.WebSocketServer({ host: "127.0.0.1", port: 0 })),
      (server) =>
        Effect.promise(
          () =>
            new Promise<void>((resolve) => {
              for (const socket of server.clients) socket.terminate();
              server.close(() => resolve());
            }),
        ),
    );
    if (!server.address())
      yield* Effect.promise(
        () => new Promise<void>((resolve) => server.once("listening", resolve)),
      );
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture address");
    const snapshot = yield* encodeServerConfig({
      environment: {
        environmentId: EnvironmentId.make("isolated-host"),
        label: "Fixture",
        platform: { os: "darwin", arch: "arm64" },
        serverVersion: "0.0.0-test",
        capabilities: { repositoryIdentity: true },
      },
      auth: {
        policy: "loopback-browser",
        bootstrapMethods: ["one-time-token"],
        sessionMethods: ["bearer-access-token"],
        sessionCookieName: "test",
      },
      cwd: "/fixture",
      keybindingsConfigPath: "/fixture/keys.json",
      keybindings: [],
      issues: [],
      providers: [provider("hostDefault"), provider("hostClaude")],
      availableEditors: [],
      observability: {
        logsDirectoryPath: "/fixture/logs",
        localTracingEnabled: false,
        otlpTracesEnabled: false,
        otlpMetricsEnabled: false,
        otlpLogsEnabled: false,
      },
      settings: DEFAULT_SERVER_SETTINGS,
    });
    const methods: string[] = [];
    server.on("connection", (socket) =>
      socket.on("message", (data) => {
        const request = JSON.parse(String(data));
        if (request._tag === "Ping") socket.send(JSON.stringify({ _tag: "Pong" }));
        if (request._tag !== "Request") return;
        methods.push(request.tag);
        socket.send(
          JSON.stringify({
            _tag: "Exit",
            requestId: request.id,
            exit: {
              _tag: "Success",
              value: request.tag === WS_METHODS.serverGetConfig ? snapshot : { providers: [] },
            },
          }),
        );
      }),
    );
    const actual = yield* readHostProviderSnapshot(`ws://127.0.0.1:${address.port}`);
    expect(actual.providers.map((item) => item.instanceId)).toEqual(["hostDefault", "hostClaude"]);
    expect(methods).toEqual([WS_METHODS.serverRefreshProviders, WS_METHODS.serverGetConfig]);
  }).pipe(Effect.scoped),
);
