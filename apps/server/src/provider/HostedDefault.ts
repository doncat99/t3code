import { HostedDefault } from "@t3tools/contracts/hostedDefault";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
export { HostedDefault, HOSTED_DEFAULT_INSTANCE_ID } from "@t3tools/contracts/hostedDefault";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Settings from "../serverSettings.ts";
import * as CodexInstallation from "./CodexInstallation.ts";

export const hostedDefaultEnvironment = (environment: NodeJS.ProcessEnv) => {
  const next = { ...environment };
  for (const name of Object.keys(next)) {
    if (
      [
        "ACCESS_TOKEN",
        "OPENAI_API_KEY",
        "OPENAI_BASE_URL",
        "CODEX_HOME",
        "T3CODE_CODEX_LAUNCH_ARGS",
      ].includes(name.toUpperCase())
    ) {
      delete next[name];
    }
  }
  return next;
};

export const hostedDefaultInstance = (host: typeof HostedDefault.Type) => ({
  driver: ProviderDriverKind.make("codex"),
  displayName: "Default",
  enabled: host.models.length > 0,
  config: {
    setupMode: "existing" as const,
    binaryPath: host.binaryPath ?? "",
    homePath: host.homePath,
    shadowHomePath: "",
    customModels: host.models,
    launchArgs: [
      'model_provider="host_default"',
      // Hosted models use business search tools; provider-hosted search is not part of Chat Completions.
      'web_search="disabled"',
      // This provider ID is durable in Codex rollouts; keep it stable across host restarts.
      `model_providers.host_default={name="Default",base_url=${JSON.stringify(host.baseUrl)},wire_api="responses",requires_openai_auth=false,supports_websockets=false}`,
      // History operations reopen the CLI after the attempt credential has been revoked.
      // Keep its recorded provider name resolvable through the daemon boundary.
      `model_providers.ontoscience_attempt={name="OntoScience",base_url=${JSON.stringify(host.baseUrl)},wire_api="responses",requires_openai_auth=false,supports_websockets=false}`,
      ...(host.mcp
        ? [
            `mcp_servers.ontoscience={command=${JSON.stringify(host.mcp.command)},args=${JSON.stringify(host.mcp.args)},enabled=true}`,
          ]
        : []),
    ]
      .map((value) => `-c ${JSON.stringify(value)}`)
      .join(" "),
  },
});

export const hostedClaudeInstance = (host: typeof HostedDefault.Type) => ({
  driver: ProviderDriverKind.make("claudeAgent"),
  displayName: "OntoScience",
  enabled: host.claudeModels.length > 0,
  config: {
    enabled: host.claudeModels.length > 0,
    binaryPath: "claude",
    homePath: host.claudeHomePath,
    hostedExecution: true,
    customModels: host.claudeModels,
    launchArgs: "",
    autoCompactWindow: "",
    idleCompaction: "default" as const,
  },
});

const hostedOntoScienceInstance = (host: typeof HostedDefault.Type) => ({
  driver: ProviderDriverKind.make("ontoscience"),
  displayName: "OntoScience",
  enabled: host.ontoScienceModels.length > 0,
  config: { customModels: host.ontoScienceModels },
});

export const seedHostedDefault = Effect.fn("HostedDefault.seed")(function* () {
  const environment = yield* HostProcess.Environment;
  const manifestPath = environment.T3CODE_HOSTED_DEFAULT;
  if (manifestPath === undefined) return;
  const fs = yield* FileSystem.FileSystem;
  const host = yield* fs
    .readFileString(manifestPath)
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(HostedDefault))));
  const settings = yield* Settings.ServerSettingsService;
  yield* fs.makeDirectory(host.homePath, { recursive: true, mode: 0o700 });
  yield* fs.makeDirectory(host.claudeHomePath, { recursive: true, mode: 0o700 });
  const binaryPath =
    host.binaryPath ??
    (host.models.length === 0
      ? ""
      : (yield* (yield* CodexInstallation.CodexInstallation).ensureManaged).executablePath);
  yield* settings.setHostedDefault(hostedDefaultInstance({ ...host, binaryPath }));
  yield* settings.setHostedClaude(hostedClaudeInstance(host));
  return yield* settings.setHostedOntoScience(hostedOntoScienceInstance(host));
});
