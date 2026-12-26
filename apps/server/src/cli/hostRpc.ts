import {
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts/environment";
import {
  type AuthEnvironmentScope,
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  AuthFilesystemReadScope,
} from "@t3tools/contracts/auth";
import { SpeechTranscriptionOptions } from "@t3tools/contracts/speech";
import { encodeSpeechPcmRequest } from "@t3tools/shared/speech";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as Command from "effect/cli/Command";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { makeHostRpcClient } from "./hostRpcClient.ts";
import { serverClient } from "./runningServer.ts";
import {
  printJson,
  reportThreadErrors,
  ThreadServerNotRunningError,
  ThreadUsageError,
} from "./thread.ts";

// The embedding host still authorizes account, thread and workspace identity.
// This command is local-only and grants only the selected operation's native scopes.
const HOST_RPC_METHODS = [
  "preview.open",
  "preview.list",
  "preview.close",
  "preview.reportStatus",
  "voice.status",
  "voice.models",
  "voice.prepareModel",
  "voice.downloadModel",
  "voice.selectModel",
  "voice.cancelModelDownload",
  "voice.removeModel",
  "voice.linkModels",
  "voice.updateAcceleration",
  "voice.updateModelUnloadTimeout",
  "voice.transcribe",
  "voice.postProcess",
  "device.list",
  "device.configure",
  "device.open",
  "device.close",
  "device.shutdown",
  "device.detail",
  "device.action",
  "server.upsertKeybinding",
  "server.removeKeybinding",
  "server.listTextGeneratorModels",
  "server.refreshProviders",
  "server.getConfig",
  "server.updateSettings",
  "server.getUsageSummary",
  "server.refreshUsageRates",
  "workflows.getDefinition",
  "workflows.saveDefinition",
  "workflows.deleteDefinition",
  "workflows.answer",
  "provider.auth.start",
  "provider.auth.respond",
  "provider.auth.complete",
  "provider.auth.cancel",
  "provider.auth.logout",
  "provider.auth.subscribe",
  "provider.install.start",
  "provider.install.cancel",
  "provider.install.remove",
  "provider.install.subscribe",
  "projects.listEntries",
  "projects.readFile",
  "projects.writeFile",
  "projects.searchEntries",
  "projects.searchContents",
  "vcs.refreshStatus",
  "vcs.listRefs",
  "vcs.createWorktree",
  "vcs.removeWorktree",
  "vcs.createRef",
  "vcs.switchRef",
  "vcs.pull",
  "git.runStackedAction",
  "review.getBranchCommits",
  "review.getDiffPreview",
  "review.getDiffFileContents",
  "terminal.open",
  "terminal.attach",
  "terminal.observe",
  "terminal.write",
  "terminal.resize",
  "terminal.clear",
  "terminal.close",
  "shell.openInEditor",
  "workspace.listFolders",
  "workspace.taskFolder",
  "agentSessions.scan",
  "agentSessions.import",
  "secrets.answerRequest",
  "peerLinks.answerRequest",
  "threadHandoff.cancel",
  "worktree.handoff",
  "orchestration.getThreadProjection",
  "orchestration.searchThreads",
  "orchestration.pageMessageMaterials",
  "orchestration.dispatchCommand",
  "orchestration.hostSendToThread",
] as const;

const HOST_RPC_SCOPES: Readonly<Record<string, readonly AuthEnvironmentScope[]>> =
  Object.fromEntries(
    HOST_RPC_METHODS.map((method) => [
      method,
      method.startsWith("voice.")
        ? [AuthOrchestrationOperateScope, AuthSettingsWriteScope, AuthFilesystemReadScope]
        : [requiredScopeForRpcMethod(method)],
    ]),
  );

export const HostRpcRequest = Schema.Struct({
  method: Schema.String.check(
    Schema.makeFilter((method) => Object.hasOwn(HOST_RPC_SCOPES, method)),
  ),
  params: Schema.Record(Schema.String, Schema.Unknown),
});

const decodeSpeechOptions = Schema.decodeUnknownEffect(SpeechTranscriptionOptions);
const encodeUnknownJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export const readHostRpc = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  let bytes = 0;
  return yield* stdio.stdin.pipe(
    Stream.mapEffect((chunk) => {
      bytes += chunk.byteLength;
      return bytes > 32 * 1024 * 1024
        ? Effect.fail(new ThreadUsageError({ detail: "Host RPC request exceeds 32 MiB." }))
        : Effect.succeed(chunk);
    }),
    Stream.decodeText(),
    Stream.mkString,
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(HostRpcRequest))),
    Effect.filterOrFail(
      (request) =>
        bytes <= 1024 * 1024 ||
        request.method === "voice.transcribe" ||
        (request.method === "orchestration.hostSendToThread" && bytes <= 8 * 1024 * 1024),
      () => new ThreadUsageError({ detail: "Non-audio host RPC input exceeds 1 MiB." }),
    ),
    Effect.filterOrFail(
      (request) =>
        request.method !== "orchestration.dispatchCommand" ||
        [
          "checkpoint.rollback",
          "thread.runtime-mode.set",
          "thread.interaction-mode.set",
          "thread.tool-overrides.set",
        ].includes(String(request.params.type)),
      () =>
        new ThreadUsageError({
          detail:
            "Host orchestration dispatch only admits checkpoint rollback and native permission/interaction commands.",
        }),
    ),
  );
});

export const hostRpcCommand = Command.make("host-rpc", projectLocationFlags).pipe(
  Command.unlisted,
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const request = yield* readHostRpc;
      const logLevel = yield* GlobalFlag.LogLevel;
      const config = yield* resolveCliAuthConfig(flags, logLevel, { quietLogs: true });
      yield* Effect.gen(function* () {
        const running = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
        if (Option.isNone(running))
          return yield* new ThreadServerNotRunningError({ baseDir: config.baseDir });
        const http = yield* serverClient(
          running.value.origin,
          HOST_RPC_SCOPES[request.method]!,
          "ontoscience-host",
        );
        if (request.method.startsWith("voice.")) {
          const operation = request.method.slice(6) as keyof typeof http.voice;
          let payload: unknown = request.params;
          if (operation === "transcribe") {
            const options = yield* decodeSpeechOptions(request.params.options);
            const pcm = request.params.pcm;
            if (
              typeof pcm !== "string" ||
              pcm.length > 25600000 ||
              !/^[A-Za-z0-9+/]+={0,2}$/.test(pcm)
            )
              return yield* new ThreadUsageError({ detail: "Invalid bounded PCM speech request." });
            payload = encodeSpeechPcmRequest(Buffer.from(pcm, "base64"), options);
          } else if (operation === "postProcess") payload = request.params.payload;
          const method = http.voice[operation] as unknown as (
            args: never,
          ) => Effect.Effect<unknown, Error>;
          const result = yield* method({ headers: {}, query: {}, payload } as never);
          yield* printJson(result === undefined ? null : result);
          return;
        }
        const ticket = yield* http.auth.webSocketTicketFor({ params: { use: "rpc" }, headers: {} });
        const url = new URL("/ws", running.value.origin);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        url.searchParams.set("wsTicket", Redacted.value(ticket.ticket));
        url.searchParams.set(
          ORCHESTRATION_PROTOCOL_QUERY_PARAM,
          String(ORCHESTRATION_PROTOCOL_VERSION),
        );
        const client = yield* makeHostRpcClient(url.href);
        let result: unknown;
        if (
          request.method === "terminal.attach" ||
          request.method === "terminal.observe" ||
          request.method === "provider.auth.subscribe" ||
          request.method === "provider.install.subscribe"
        ) {
          // A bounded snapshot, not an alternate PTY. Native attach/observe retains
          // process ownership when the viewer closes; the UI can reattach after reload.
          const method = client[request.method] as (input: never) => Stream.Stream<unknown, Error>;
          const snapshot = yield* method(request.params as never).pipe(Stream.runHead);
          if (Option.isNone(snapshot))
            return yield* new ThreadUsageError({ detail: "Native owner returned no snapshot." });
          result = snapshot.value;
        } else if (request.method === "git.runStackedAction") {
          let bytes = 0;
          let count = 0;
          const events = yield* client["git.runStackedAction"](request.params as never).pipe(
            Stream.mapEffect((event) =>
              Effect.gen(function* () {
                const encoded = yield* encodeUnknownJson(event);
                bytes += new TextEncoder().encode(encoded).byteLength;
                count += 1;
                return yield* bytes > 4 * 1024 * 1024 || count > 4096
                  ? Effect.fail(
                      new ThreadUsageError({
                        detail:
                          "Git progress exceeded its bounded host response; inspect repository state before retrying.",
                      }),
                    )
                  : Effect.succeed(event);
              }),
            ),
            Stream.runCollect,
          );
          result = Array.from(events);
        } else {
          const method = client[request.method as keyof typeof client] as (
            input: never,
          ) => Effect.Effect<unknown, Error>;
          result = yield* method(request.params as never);
        }
        const output = result === undefined ? null : result;
        const encoded = yield* encodeUnknownJson(output);
        if (new TextEncoder().encode(encoded).byteLength > 8 * 1024 * 1024) {
          return yield* new ThreadUsageError({
            detail: "Host RPC result exceeds 8 MiB; request a smaller page or file range.",
          });
        }
        yield* printJson(output);
      }).pipe(
        Effect.timeout(
          Duration.seconds(
            request.method === "voice.downloadModel"
              ? 600
              : request.method === "voice.transcribe" || request.method === "voice.postProcess"
                ? 120
                : 25,
          ),
        ),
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
